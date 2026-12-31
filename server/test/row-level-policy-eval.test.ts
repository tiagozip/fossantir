import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tableFromIPC } from "apache-arrow";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import {
	BYPASS_MARKING,
	callerContext,
	clearPolicies,
	compileCondition,
	setUserFacts,
} from "../lib/rlp-eval";
import { registerExtraSeed } from "../lib/seed-extra";
import { registerVirtualDataset } from "../lib/sources";
import { type Connection, connections } from "../lib/store";
import { execute } from "../query/executor";
import { col, filter, scan } from "../query/plan";
import sqlServer from "../services/foundry-sql-server";
import objects from "../services/object-set-service";
import rowLevelPolicy from "../services/row-level-policy-service-api";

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

const regionCondition = {
	type: "comparison",
	id: "region",
	comparison: {
		left: { type: "property", property: "country" },
		operator: "EQUAL",
		right: attribute("region"),
	},
};

const regionPolicy = {
	condition: regionCondition,
	columnPolicies: {
		email: {
			type: "comparison",
			id: "pii",
			comparison: {
				left: attribute("pii"),
				operator: "INTERSECTS",
				right: {
					type: "constant",
					constant: { type: "stringList", stringList: { value: ["yes"] } },
				},
			},
		},
	},
};

const callService = async (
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

const attach = (rid: string, policy: unknown) =>
	callService(
		rowLevelPolicy,
		`${gps}/resources/${encodeURIComponent(rid)}/operations/gps%3Aview`,
		"POST",
		policy,
	);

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

const objectRows = async () => {
	const response = await callService(
		objects,
		"/object-set-service/api/objectSets/objects/top/initial",
		"PUT",
		{
			objectSet: { type: "base", base: { objectTypeId: "customers" } },
			sort: [{ propertyId: "customer_id", sortOrder: "ASCENDING" }],
			pageSize: 100,
		},
	);
	const page = await response.json();
	return page.results.map((object: { properties: Record<string, { integer?: number; string?: string }> }) => ({
		id: object.properties["ri.ontology.main.property.customers.customer_id"].integer,
		email: object.properties["ri.ontology.main.property.customers.email"]?.string ?? "",
	}));
};

setUserFacts("user-eu", { attributes: { region: ["DE", "PT"], pii: ["yes"] } });
setUserFacts("user-br", { attributes: { region: ["BR"] } });
setUserFacts("user-bypass", { markings: [BYPASS_MARKING] });

afterAll(() => {
	clearPolicies(customers);
});

test("without a policy every user reads every row", async () => {
	const rows = await userContext.run(userOf("user-br"), () =>
		sqlRows("SELECT customer_id FROM customers"),
	);
	expect(rows).toHaveLength(15);
});

test("a policy stored through the route is returned by the route", async () => {
	expect((await attach(customers, regionPolicy)).status).toBe(200);
	const stored = await callService(
		rowLevelPolicy,
		`${gps}/resources/${encodeURIComponent(customers)}/versions/latest/operations/gps%3Aview`,
		"GET",
	);
	expect(await stored.json()).toMatchObject({ condition: { type: "comparison" } });
});

test("foundry-sql-server returns different rows per user and masks columns", async () => {
	const query = "SELECT customer_id, country, email FROM customers ORDER BY customer_id";
	const eu = await userContext.run(userOf("user-eu"), () => sqlRows(query));
	expect(eu.map((row) => row.country)).toEqual(["DE", "PT"]);
	expect(eu.every((row) => typeof row.email === "string")).toBe(true);
	const br = await userContext.run(userOf("user-br"), () => sqlRows(query));
	expect(br.map((row) => row.country)).toEqual(["BR"]);
	expect(br.every((row) => row.email === null)).toBe(true);
	const nobody = await userContext.run(userOf("user-none"), () => sqlRows(query));
	expect(nobody).toEqual([]);
});

test("the object set path returns different rows per user", async () => {
	const eu = await userContext.run(userOf("user-eu"), objectRows);
	expect(eu.map((object: { id: number }) => object.id)).toEqual([2, 7]);
	const br = await userContext.run(userOf("user-br"), objectRows);
	expect(br.map((object: { id: number }) => object.id)).toEqual([4]);
	expect(br[0].email).toBe("");
	expect(eu[0].email).toContain("@");
});

test("execute filters aggregate plans", async () => {
	const result = await userContext.run(userOf("user-eu"), () =>
		execute({
			kind: "aggregate",
			input: filter(scan(customers), {
				op: "ne",
				left: col("segment"),
				right: { op: "lit", value: "none" },
			}),
			groupBy: [],
			metrics: [{ name: "n", fn: "count" }],
		}),
	);
	expect(Number(result.rows[0][0])).toBe(2);
});

test("policy admins and the bypass marking see all rows", async () => {
	const admin = await sqlRows("SELECT customer_id FROM customers");
	expect(admin).toHaveLength(15);
	const bypass = await userContext.run(userOf("user-bypass"), () =>
		sqlRows("SELECT customer_id, email FROM customers"),
	);
	expect(bypass).toHaveLength(15);
	expect(bypass.every((row) => typeof row.email === "string")).toBe(true);
});

test("user attributes can be written through the granular attributes route", async () => {
	await callService(rowLevelPolicy, `${gps}/attributes/batch/set`, "PUT", {
		values: { "user-late": { attributes: { region: ["JP"] } } },
	});
	const rows = await userContext.run(userOf("user-late"), () =>
		sqlRows("SELECT country FROM customers"),
	);
	expect(rows).toEqual([{ country: "JP" }]);
	const read = await callService(rowLevelPolicy, `${gps}/attributes/batch/get`, "PUT", ["user-late"]);
	expect((await read.json()).values["user-late"].attributes.region).toEqual(["JP"]);
});

test("group references compile against the caller's groups and unknown nodes deny", () => {
	const caller = {
		...userContext.run(userOf("x"), callerContext),
		groupNames: ["analysts"],
		groupIds: ["g1"],
	};
	const condition = {
		type: "comparison",
		comparison: {
			left: { type: "userProperty", userProperty: { type: "groupNames" } },
			operator: "INTERSECTS",
			right: {
				type: "constant",
				constant: { type: "stringList", stringList: { value: ["analysts"] } },
			},
		},
	};
	expect(compileCondition(condition, caller, [])).toEqual({ op: "true" });
	expect(compileCondition(condition, { ...caller, groupNames: [] }, [])).toEqual({ op: "false" });
	expect(compileCondition({ type: "bogus" }, caller, [])).toEqual({ op: "false" });
});

test("a restricted view preview applies the view policy", async () => {
	const created = await callService(
		rowLevelPolicy,
		"/row-level-policy-service/api/restricted-view/create",
		"POST",
		{ datasetRid: customers, name: "customers rv" },
	);
	const { restrictedViewRid } = await created.json();
	await attach(restrictedViewRid, { condition: regionCondition });
	const path = `/row-level-policy-service/api/restricted-view/views/${restrictedViewRid}/preview`;
	const count = (user: CurrentUser) =>
		userContext.run(user, async () => (await (await callService(rowLevelPolicy, path, "GET")).json()).rowCount);
	expect(await count(userOf("user-eu"))).toBe(2);
	expect(await count(userOf("user-br"))).toBe(1);
	expect(await count(fallbackUser)).toBe(15);
	clearPolicies(restrictedViewRid);
});

test("connection backed datasets read through foundry-sql-server apply the policy", async () => {
	const dir = mkdtempSync(join(tmpdir(), "fossantir-rlp-remote-"));
	const path = join(dir, "remote.sqlite");
	const db = new Database(path);
	db.run("create table accounts (account_id integer, country text, email text)");
	db.run("insert into accounts values (1, 'DE', 'a@x'), (2, 'BR', 'b@x'), (3, 'PT', 'c@x'), (4, 'US', 'd@x')");
	db.close();
	const connection: Connection = {
		rid: "ri.magritte..source.rlp-remote-sqlite",
		name: "rlp remote sqlite",
		type: "sqlite",
		config: { path },
		secretRef: null,
	};
	connections.push(connection);
	const rid = "ri.foundry.main.dataset.rlp-remote-accounts";
	await registerVirtualDataset({
		connection,
		table: "main.accounts",
		datasetRid: rid,
		name: "rlp_remote_accounts",
		parent: "ri.compass.main.folder.home",
	});
	const query = "SELECT account_id, country, email FROM rlp_remote_accounts ORDER BY account_id";
	expect(await userContext.run(userOf("user-br"), () => sqlRows(query))).toHaveLength(4);
	await attach(rid, regionPolicy);
	const eu = await userContext.run(userOf("user-eu"), () => sqlRows(query));
	expect(eu.map((row) => row.country)).toEqual(["DE", "PT"]);
	expect(eu.every((row) => typeof row.email === "string")).toBe(true);
	const br = await userContext.run(userOf("user-br"), () => sqlRows(query));
	expect(br.map((row) => [row.account_id, row.country, row.email])).toEqual([[2, "BR", null]]);
	expect(await userContext.run(userOf("user-none"), () => sqlRows(query))).toEqual([]);
	const mixed = await userContext.run(userOf("user-br"), () =>
		sqlRows("SELECT a.country FROM rlp_remote_accounts a JOIN customers c ON a.country = c.country"),
	);
	expect(mixed.length).toBeGreaterThan(0);
	expect(mixed.every((row) => row.country === "BR")).toBe(true);
	expect(await sqlRows(query)).toHaveLength(4);
	clearPolicies(rid);
});
