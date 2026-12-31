import { afterAll, beforeAll, expect, test } from "bun:test";
import { cookiesOf, login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let adminCookie = "";
let bobCookie = "";
let bobId = "";
let datasetRid = "";
let markingId = "";

const call = (cookie: string, method: string, path: string, body?: unknown, type = "application/json") =>
	fetch(`${origin}${path}`, {
		method,
		headers: { ...(body !== undefined ? { "content-type": type } : {}), origin, cookie },
		body: body !== undefined ? JSON.stringify(body) : undefined,
	});

beforeAll(async () => {
	server = await startServer("fossantir_r18_sec_markings_bodygate");
	origin = server.origin;
	const setup = await fetch(`${origin}/login/setup`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ username: "alice", displayName: "Alice", password: "alice password 1" }),
	});
	adminCookie = `FOSSANTIR_SESSION=${cookiesOf(setup).FOSSANTIR_SESSION}`;
	await call(adminCookie, "POST", "/fossantir/api/admin/users", { username: "bob", displayName: "Bob", password: "bob password 1" });
	bobCookie = (await login(origin, "bob", "bob password 1")).cookie;
	bobId = (await (await call(bobCookie, "GET", "/multipass/api/me")).json()).id;
	const category = await (await call(adminCookie, "POST", "/multipass/api/authz/markings/categories/v2", { displayName: "Sens" })).json();
	const marking = await (
		await call(adminCookie, "POST", `/multipass/api/authz/markings/categories/${category.category.id}/markings/v2`, {
			displayName: "Secret",
			principalIdsToGrant: [],
		})
	).json();
	markingId = marking.marking.id;
	const dataset = await (await call(adminCookie, "POST", "/fossantir/api/data/datasets", { name: "zq-bodygate" })).json();
	datasetRid = dataset.rid;
	await call(adminCookie, "POST", `/compass/api/markings/${datasetRid}`, { markingPatches: [{ markingId, patchOperation: "ADD" }] });
	const aliceId = (await (await call(adminCookie, "GET", "/multipass/api/me")).json()).id;
	await call(adminCookie, "POST", "/multipass/api/authz/markings/access/update", [{ markingId, principalIdsToGrant: [aliceId], principalIdsToRevoke: [] }]);
}, 180_000);

afterAll(async () => {
	await server?.stop();
});

const grants = async () => {
	const response = await call(adminCookie, "POST", "/compass/api/roles", { rids: [datasetRid] });
	return JSON.stringify(await response.json());
};

const grantedToBob = async () => (await grants()).includes(bobId);

const patch = { updates: [{ rid: "", grantPatches: [{ patchOperation: "ADD", roleGrant: { role: "compass:manage", principal: { type: "USER", id: "" } } }] }] };

test("a json body naming a marked dataset is refused", async () => {
	const body = structuredClone(patch);
	body.updates[0].rid = datasetRid;
	body.updates[0].grantPatches[0].roleGrant.principal.id = bobId;
	const response = await call(bobCookie, "POST", "/compass/api/roles/v2/bulk", body);
	expect(response.status).toBe(403);
});

test("the same body with another content type is refused too", async () => {
	const body = structuredClone(patch);
	body.updates[0].rid = datasetRid;
	body.updates[0].grantPatches[0].roleGrant.principal.id = bobId;
	for (const type of ["text/plain", "application/x-www-form-urlencoded", "application/octet-stream"]) {
		const response = await call(bobCookie, "POST", "/compass/api/roles/v2/bulk", body, type);
		expect(response.status).toBe(403);
	}
	expect(await grantedToBob()).toBe(false);
});

test("a body without a content type is refused too", async () => {
	const body = structuredClone(patch);
	body.updates[0].rid = datasetRid;
	body.updates[0].grantPatches[0].roleGrant.principal.id = bobId;
	const response = await fetch(`${origin}/compass/api/roles/v2/bulk`, {
		method: "POST",
		headers: { origin, cookie: bobCookie },
		body: new Blob([JSON.stringify(body)]),
	});
	expect(response.status).toBe(403);
	expect(await grantedToBob()).toBe(false);
});

test("a user holding the marking and write access is not blocked by the gate", async () => {
	const body = structuredClone(patch);
	body.updates[0].rid = datasetRid;
	body.updates[0].grantPatches[0].roleGrant.principal.id = bobId;
	const response = await call(adminCookie, "POST", "/compass/api/roles/v2/bulk", body, "text/plain");
	expect(response.status).toBe(204);
	expect(await grantedToBob()).toBe(true);
});
