import { afterAll, expect, test } from "bun:test";
import { tableFromIPC } from "apache-arrow";
import { registerExtraSeed } from "../lib/seed-extra";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { clearPolicies } from "../lib/rlp-eval";
import rowLevelPolicy from "../services/row-level-policy-service-api";
import sqlServer from "../services/foundry-sql-server";

registerExtraSeed();

const customers = "ri.foundry.main.dataset.customers";
const gps = "/row-level-policy-service/api/granular-permissions";

const userOf = (id: string): CurrentUser => ({
	...fallbackUser,
	id,
	username: id,
	displayName: id,
	isAdmin: false,
	roles: [],
	directRoles: [],
	inheritedRoles: [],
});

const attribute = (key: string) => ({
	type: "userProperty",
	userProperty: { type: "userAttributes", userAttributes: { attributeKey: key } },
});

const regionPolicy = {
	condition: {
		type: "comparison",
		comparison: {
			left: { type: "property", property: "country" },
			operator: "EQUAL",
			right: attribute("region"),
		},
	},
};

const call = async (
	service: { handle: (ctx: never) => Promise<Response | undefined> },
	path: string,
	method: string,
	body?: unknown,
) => {
	const url = new URL(path, "http://localhost");
	const response = await service.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => body ?? {},
	} as never);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const callService = (path: string, method: string, body?: unknown) => call(rowLevelPolicy, path, method, body);

const sqlRows = async (query: string) => {
	const response = await call(sqlServer, "/foundry-sql-server/api/sql-endpoint/v1/queries/query", "POST", {
		querySpec: { query },
		executionParams: { resultFormat: "ARROW", resultMode: "AUTO" },
	});
	const data = await response.json();
	return tableFromIPC(Buffer.from(data.sync.result, "base64"))
		.toArray()
		.map((row) => row.toJSON());
};

const attach = (rid: string, policy: unknown) =>
	callService(`${gps}/resources/${encodeURIComponent(rid)}/operations/gps%3Aview`, "POST", policy);

afterAll(() => {
	clearPolicies(customers);
});

test("an ordinary user cannot grant themselves the row-level-policy bypass marking", async () => {
	expect((await attach(customers, regionPolicy)).status).toBe(200);
	const attacker = userOf(`attacker-${crypto.randomUUID()}`);
	const before = await userContext.run(attacker, () => sqlRows("SELECT customer_id FROM customers"));
	expect(before).toEqual([]);
	await userContext.run(attacker, () =>
		callService(`${gps}/attributes/batch/set`, "PUT", {
			values: { [attacker.id]: { markings: ["fossantir.row-level-policy.bypass"] } },
		}),
	);
	const after = await userContext.run(attacker, () => sqlRows("SELECT customer_id FROM customers"));
	expect(after).toEqual([]);
});

test("an ordinary user cannot set row-level-policy facts for another user", async () => {
	const attacker = userOf(`attacker2-${crypto.randomUUID()}`);
	const victim = `victim-${crypto.randomUUID()}`;
	await userContext.run(attacker, () =>
		callService(`${gps}/attributes/batch/set`, "PUT", {
			values: { [victim]: { attributes: { region: ["JP"] } } },
		}),
	);
	const leak = await userContext.run(attacker, () => callService(`${gps}/attributes/batch/get`, "PUT", [victim]));
	expect(leak.status).toBe(403);
	const read = await callService(`${gps}/attributes/batch/get`, "PUT", [victim]);
	expect((await read.json()).values[victim]?.attributes?.region ?? []).toEqual([]);
});

test("an ordinary user cannot clear or overwrite another dataset's row-level policy", async () => {
	const attacker = userOf(`attacker3-${crypto.randomUUID()}`);
	await userContext.run(attacker, () =>
		callService(`${gps}/resources/${encodeURIComponent(customers)}/clear`, "POST"),
	);
	const stillThere = await callService(
		`${gps}/resources/${encodeURIComponent(customers)}/versions/latest/operations/gps%3Aview`,
		"GET",
	);
	expect(stillThere.status).toBe(200);
	expect(await stillThere.json()).toMatchObject({ condition: { type: "comparison" } });
});

test("an ordinary user cannot read another user's exemption or allowed policies", async () => {
	const attacker = userOf(`attacker4-${crypto.randomUUID()}`);
	const { principals } = await import("../lib/store");
	const target = principals[0].id;
	const reads: [string, string, unknown?][] = [
		["GET", `/row-level-policy-service/api/users/${target}/exempt`],
		["POST", "/row-level-policy-service/api/batch/users/exempt", [target]],
		["GET", `/row-level-policy-service/api/views/users/${target}/allowed-policies`],
		["POST", `/row-level-policy-service/api/views/users/${target}`],
		["POST", "/row-level-policy-service/api/views/compare", { userIds: [target] }],
		["POST", "/row-level-policy-service/api/batch/views/users/allowed-policies", [target]],
	];
	for (const [method, path, body] of reads) {
		const response = await userContext.run(attacker, () => call(rowLevelPolicy, path, method, body));
		expect(response.status).toBe(403);
	}
	const own = await userContext.run(attacker, () =>
		call(rowLevelPolicy, `/row-level-policy-service/api/users/${attacker.id}/exempt`, "GET"),
	);
	expect(own.status).not.toBe(403);
});
