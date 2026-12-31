import { afterAll, expect, test } from "bun:test";
import { tableFromIPC } from "apache-arrow";
import { AccessDeniedError } from "../lib/access";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { BYPASS_MARKING, callerContext, clearPolicies } from "../lib/rlp-eval";
import { registerExtraSeed } from "../lib/seed-extra";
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

const attacker = userOf("sec-lib-57-attacker");
const victim = userOf("sec-lib-57-victim");

const callService = async (
	service: { handle: (ctx: never) => Promise<Response | undefined> },
	path: string,
	method: string,
	body?: unknown,
) => {
	const url = new URL(path, "http://localhost");
	try {
		const response = await service.handle({
			url,
			path: url.pathname,
			method,
			req: new Request(url, { method }),
			body: async () => body ?? {},
		} as never);
		if (!response) throw new Error(`unhandled ${method} ${path}`);
		return response;
	} catch (error) {
		if (error instanceof AccessDeniedError) return new Response(null, { status: 403 });
		throw error;
	}
};

const sqlRows = async (query: string) => {
	const response = await callService(
		sqlServer,
		"/foundry-sql-server/api/sql-endpoint/v1/queries/query",
		"POST",
		{
			querySpec: { query },
			executionParams: { resultFormat: "ARROW", resultMode: "AUTO" },
		},
	);
	const data = await response.json();
	return tableFromIPC(Buffer.from(data.sync.result, "base64"))
		.toArray()
		.map((row) => row.toJSON());
};

const denyEveryone = {
	condition: { type: "false", false: {} },
	columnPolicies: {
		email: { type: "false", false: {} },
	},
};

const attach = (policy: unknown) =>
	callService(
		rowLevelPolicy,
		`${gps}/resources/${encodeURIComponent(customers)}/operations/gps%3Aview`,
		"POST",
		policy,
	);

afterAll(() => {
	clearPolicies(customers);
});

test("a non-admin cannot self-grant the row-level policy bypass marking", async () => {
	expect((await attach(denyEveryone)).status).toBe(200);
	const before = await userContext.run(attacker, () =>
		sqlRows("SELECT customer_id FROM customers"),
	);
	expect(before).toEqual([]);

	const self = await userContext.run(attacker, () =>
		callService(rowLevelPolicy, `${gps}/attributes/batch/set`, "PUT", {
			values: { [attacker.id]: { markings: [BYPASS_MARKING] } },
		}),
	);
	expect(self.status).toBe(403);

	const after = await userContext.run(attacker, () =>
		sqlRows("SELECT customer_id, email FROM customers"),
	);
	expect(after).toEqual([]);

	expect(userContext.run(attacker, callerContext).bypass).toBe(false);
});

test("a non-admin cannot grant the bypass marking to another user", async () => {
	await userContext.run(attacker, () =>
		callService(rowLevelPolicy, `${gps}/attributes/batch/set`, "PUT", {
			values: { [victim.id]: { markings: [BYPASS_MARKING] } },
		}),
	);
	const rows = await userContext.run(victim, () =>
		sqlRows("SELECT customer_id FROM customers"),
	);
	expect(rows).toEqual([]);
});

test("a non-admin cannot clear or replace the policy on a dataset they do not own", async () => {
	const cleared = await userContext.run(attacker, () =>
		callService(rowLevelPolicy, `${gps}/resources/${encodeURIComponent(customers)}/clear`, "POST"),
	);
	expect(cleared.status).toBe(403);
	const replaced = await userContext.run(attacker, () =>
		attach({ condition: { type: "true", true: {} } }),
	);
	expect(replaced.status).toBe(403);
	const rows = await userContext.run(attacker, () =>
		sqlRows("SELECT customer_id FROM customers"),
	);
	expect(rows).toEqual([]);
});

test("a data governance officer can set user facts", async () => {
	const officer = { ...userOf("sec-lib-57-officer"), roles: ["organization-data-governance-officer"] };
	const res = await userContext.run(officer, () =>
		callService(rowLevelPolicy, `${gps}/attributes/batch/set`, "PUT", {
			values: { [victim.id]: { attributes: { region: ["DE"] } } },
		}),
	);
	expect(res.status).toBe(200);
});

test("an admin still bypasses row-level policies", async () => {
	const rows = await sqlRows("SELECT customer_id FROM customers");
	expect(rows.length).toBeGreaterThan(0);
});
