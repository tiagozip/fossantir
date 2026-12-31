import { afterAll, expect, test } from "bun:test";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { countRecords, distinctValues, findRecord, findRecords, pageRecords, recordsOf } from "../lib/dataset-records";
import { columnStatsOf, rowCountOf } from "../lib/dataset-rows";
import { schemaOf } from "../lib/store";
import { clearPolicies, setUserFacts } from "../lib/rlp-eval";
import { registerExtraSeed } from "../lib/seed-extra";
import phonograph from "../services/phonograph2-objects";
import rowLevelPolicy from "../services/row-level-policy-service-api";

registerExtraSeed();

const customers = "ri.foundry.main.dataset.customers";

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

const call = async (service: { handle: (ctx: never) => Promise<Response | undefined> }, path: string, method: string, body?: unknown) => {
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

const brOnly = {
	condition: {
		type: "comparison",
		comparison: {
			left: { type: "property", property: "country" },
			operator: "EQUAL",
			right: { type: "userProperty", userProperty: { type: "userAttributes", userAttributes: { attributeKey: "region" } } },
		},
	},
	columnPolicies: {
		email: { type: "false" },
	},
};

setUserFacts("sec50-br", { attributes: { region: ["BR"] } });

afterAll(() => clearPolicies(customers));

test("row level policy is attached", async () => {
	const response = await call(rowLevelPolicy, `/row-level-policy-service/api/granular-permissions/resources/${encodeURIComponent(customers)}/operations/gps%3Aview`, "POST", brOnly);
	expect(response.status).toBe(200);
});

test("dataset record helpers apply the caller's row level policy", async () => {
	const br = userOf("sec50-br");
	const rows = await userContext.run(br, () => recordsOf(customers));
	expect(rows.map((row) => row.country)).toEqual(["BR"]);
	expect(rows[0].email).toBe("");
	expect(await userContext.run(br, () => countRecords(customers))).toBe(1);
	const page = await userContext.run(br, () => pageRecords(customers, { offset: 0, size: 50 }));
	expect(page.map((row) => row.country)).toEqual(["BR"]);
	expect(await userContext.run(br, () => findRecord(customers, "customer_id", "1"))).toBeUndefined();
	expect((await userContext.run(br, () => findRecords(customers, "country", ["NG", "BR"]))).map((row) => row.country)).toEqual(["BR"]);
	expect(await userContext.run(br, () => distinctValues(customers, "country", 50))).toEqual(["BR"]);
});

test("phonograph objects for a policy-protected dataset are filtered per user", async () => {
	const br = userOf("sec50-br");
	const response = await userContext.run(br, () => call(phonograph, "/phonograph2/api/objects/types/customers/objects", "GET"));
	const body = await response.json();
	expect(body.totalObjects).toBe(1);
	expect(body.objects).toHaveLength(1);
	const other = await userContext.run(br, () => call(phonograph, "/phonograph2/api/objects/types/customers/objects/1", "GET"));
	expect(other.status).toBe(404);
});

test("admins still read every record", async () => {
	expect((await recordsOf(customers)).length).toBe(15);
	expect(await countRecords(customers)).toBe(15);
});

test("cached row counts and column stats are not shared between viewers with different policies", async () => {
	const fields = schemaOf(customers)?.fields ?? [];
	const adminCount = await rowCountOf(customers);
	const adminStats = await columnStatsOf(customers, fields);
	expect(adminCount).toBe(15);
	expect(adminStats.rowCount).toBe(15);
	const br = userOf("sec50-br");
	expect(await userContext.run(br, () => rowCountOf(customers))).toBe(1);
	const stats = await userContext.run(br, () => columnStatsOf(customers, fields));
	expect(stats.rowCount).toBe(1);
});
