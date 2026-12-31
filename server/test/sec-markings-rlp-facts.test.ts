import { afterAll, beforeAll, expect, test } from "bun:test";
import { cookiesOf, login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let adminCookie = "";
let bobCookie = "";
let bobId = "";
let aliceId = "";
let datasetRid = "";

const gps = "/row-level-policy-service/api/granular-permissions";

const call = (cookie: string, method: string, path: string, body?: unknown) =>
	fetch(`${origin}${path}`, {
		method,
		headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), origin, cookie },
		body: body !== undefined ? JSON.stringify(body) : undefined,
	});

const rowsFor = async (cookie: string) => {
	const response = await call(cookie, "POST", "/foundry-sql-server/api/queries", { query: "select * from zq_rlp_people" });
	const body = await response.json();
	return body.rowCount as number;
};

beforeAll(async () => {
	server = await startServer("fossantir_r18_sec_markings_rlp");
	origin = server.origin;
	const setup = await fetch(`${origin}/login/setup`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ username: "alice", displayName: "Alice", password: "alice password 1" }),
	});
	adminCookie = `FOSSANTIR_SESSION=${cookiesOf(setup).FOSSANTIR_SESSION}`;
	aliceId = (await (await call(adminCookie, "GET", "/multipass/api/me")).json()).id;
	await call(adminCookie, "POST", "/fossantir/api/admin/users", { username: "bob", displayName: "Bob", password: "bob password 1" });
	bobCookie = (await login(origin, "bob", "bob password 1")).cookie;
	bobId = (await (await call(bobCookie, "GET", "/multipass/api/me")).json()).id;
	const dataset = await (await call(adminCookie, "POST", "/fossantir/api/data/datasets", { name: "zq_rlp_people" })).json();
	datasetRid = dataset.rid;
	await call(adminCookie, "POST", `/fossantir/api/data/datasets/${datasetRid}/rows`, [
		{ id: "1", country: "DE" },
		{ id: "2", country: "BR" },
	]);
	const attribute = {
		type: "userProperty",
		userProperty: { type: "userAttributes", userAttributes: { attributeKey: "region" } },
	};
	const attached = await call(adminCookie, "POST", `${gps}/resources/${encodeURIComponent(datasetRid)}/operations/gps%3Aview`, {
		condition: {
			type: "comparison",
			id: "region",
			comparison: { left: { type: "property", property: "country" }, operator: "EQUAL", right: attribute },
		},
	});
	expect(attached.status).toBe(200);
}, 180_000);

afterAll(async () => {
	await server?.stop();
});

test("the policy hides every row from a user without the attribute", async () => {
	expect(await rowsFor(bobCookie)).toBe(0);
	expect(await rowsFor(adminCookie)).toBe(2);
});

test("an ordinary user cannot grant themselves the policy bypass marking", async () => {
	const response = await call(bobCookie, "PUT", `${gps}/attributes/batch/set`, {
		values: { [bobId]: { markings: ["fossantir.row-level-policy.bypass"], attributes: { region: ["DE", "BR"] } } },
	});
	expect(response.status).toBe(403);
	expect(await rowsFor(bobCookie)).toBe(0);
});

test("an ordinary user cannot set another user's facts", async () => {
	const response = await call(bobCookie, "PUT", `${gps}/attributes/batch/set`, {
		values: { [aliceId]: { attributes: { region: ["XX"] } } },
	});
	expect(response.status).toBe(403);
});

test("an ordinary user cannot read another user's attributes but can read their own", async () => {
	const other = await call(bobCookie, "PUT", `${gps}/attributes/batch/get`, [aliceId]);
	expect(other.status).toBe(403);
	const own = await call(bobCookie, "PUT", `${gps}/attributes/batch/get`, [bobId]);
	expect(own.status).toBe(200);
});

test("an admin can still set attributes and the policy follows them", async () => {
	const response = await call(adminCookie, "PUT", `${gps}/attributes/batch/set`, {
		values: { [bobId]: { attributes: { region: ["DE"] } } },
	});
	expect(response.status).toBe(200);
	expect(await rowsFor(bobCookie)).toBe(1);
});

test("an ordinary user cannot clear or replace the policy on someone else's dataset", async () => {
	const policyPath = `${gps}/resources/${encodeURIComponent(datasetRid)}`;
	const cleared = await call(bobCookie, "POST", `${policyPath}/clear`, {});
	expect(cleared.status).toBe(403);
	const replaced = await call(bobCookie, "POST", `${policyPath}/operations/gps%3Aview`, {
		condition: { type: "constant", constant: { type: "boolean", boolean: { value: true } } },
	});
	expect(replaced.status).toBe(403);
	expect(await rowsFor(bobCookie)).toBe(1);
});

test("an ordinary user cannot loosen a restricted view's policy through rebase", async () => {
	const created = await call(adminCookie, "POST", "/row-level-policy-service/api/restricted-view/create", {
		datasetRid,
		name: "zq rv",
	});
	const { restrictedViewRid } = await created.json();
	const strict = { condition: { type: "comparison", id: "none", comparison: { left: { type: "property", property: "country" }, operator: "EQUAL", right: { type: "constant", constant: { type: "string", string: { value: "nowhere" } } } } } };
	const attached = await call(adminCookie, "POST", `${gps}/resources/${encodeURIComponent(restrictedViewRid)}/operations/gps%3Aview`, strict);
	expect(attached.status).toBe(200);
	const preview = `/row-level-policy-service/api/restricted-view/views/${restrictedViewRid}/preview`;
	expect((await (await call(bobCookie, "GET", preview)).json()).rowCount).toBe(0);
	const rebase = await call(bobCookie, "POST", `/row-level-policy-service/api/restricted-view/views/${restrictedViewRid}/branch/rebase`, {
		sourceBranch: "master",
		policies: { "gps:view": { rules: [] } },
	});
	expect(rebase.status).toBe(403);
	const cleared = await call(bobCookie, "POST", `${gps}/resources/${encodeURIComponent(restrictedViewRid)}/clear`, {});
	expect(cleared.status).toBe(403);
	expect((await (await call(bobCookie, "GET", preview)).json()).rowCount).toBe(0);
});

test("the admin who owns the dataset can still replace its policy", async () => {
	const replaced = await call(adminCookie, "POST", `${gps}/resources/${encodeURIComponent(datasetRid)}/clear`, {});
	expect(replaced.status).toBe(204);
	expect(await rowsFor(bobCookie)).toBe(2);
});

test("a user's own restricted view cannot widen the backing dataset's policy", async () => {
	const restore = await call(adminCookie, "POST", `${gps}/resources/${encodeURIComponent(datasetRid)}/operations/gps%3Aview`, {
		condition: { type: "comparison", id: "none", comparison: { left: { type: "property", property: "country" }, operator: "EQUAL", right: { type: "constant", constant: { type: "string", string: { value: "nowhere" } } } } },
	});
	expect(restore.status).toBe(200);
	const created = await call(bobCookie, "POST", "/row-level-policy-service/api/restricted-view/create", { datasetRid, name: "bob rv" });
	const { restrictedViewRid } = await created.json();
	const own = await call(bobCookie, "POST", `${gps}/resources/${encodeURIComponent(restrictedViewRid)}/operations/gps%3Aview`, {
		rules: [{ result: "ALLOW", condition: { type: "and", and: { conditions: [] } } }],
	});
	expect(own.status).toBe(200);
	const preview = await call(bobCookie, "GET", `/row-level-policy-service/api/restricted-view/views/${restrictedViewRid}/preview`);
	expect((await preview.json()).rowCount).toBe(0);
});
