import { afterAll, expect, test } from "bun:test";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { clearPolicies, compilePolicy, callerForUser, policyOf, setUserFacts } from "../lib/rlp-eval";
import { registerExtraSeed } from "../lib/seed-extra";
import { schemaOf, txnsOf } from "../lib/store";
import { execute } from "../query/executor";
import { scan } from "../query/plan";
import restrictedViews from "../services/restricted-view";
import service from "../services/row-level-policy-service-api";

registerExtraSeed();

const customers = "ri.foundry.main.dataset.customers";
const base = "/row-level-policy-service/api";
const gps = `${base}/granular-permissions/resources`;
const suffix = crypto.randomUUID().slice(0, 8);
const userOf = (id: string): CurrentUser => ({ ...fallbackUser, id: `${id}-${suffix}`, username: id, displayName: id, isAdmin: false, roles: [], directRoles: [], inheritedRoles: [] });
const viewer = userOf("viewer");
const stranger = userOf("stranger");

const send = async (method: string, path: string, body?: unknown, user: CurrentUser = fallbackUser, target: { handle: (ctx: never) => Promise<Response | undefined> } = service) =>
	userContext.run(user, async () => {
		const url = new URL(path, "http://localhost");
		const response = await target.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => body } as never);
		if (!response) throw new Error(`unhandled ${method} ${path}`);
		return response;
	});
const rowsFor = (user: CurrentUser) => userContext.run(user, async () => {
	const { columns, rows } = await execute(scan(customers));
	return rows.map((row) => Object.fromEntries(columns.map((column, index) => [column.name, row[index]])));
});
const field = (fieldName: string) => ({ type: "field", field: { fieldName } });
const strings = (...values: string[]) => ({ type: "constant", constant: { type: "strings", strings: values } });
const countryIs = (country: string) => ({ type: "comparison", comparison: { left: field("country"), operator: "EQUAL", right: { type: "constant", constant: { type: "string", string: country } } } });
const policyPath = (rid: string, operation: string) => `${gps}/${rid}/operations/${encodeURIComponent(operation)}`;

afterAll(async () => {
	await clearPolicies(customers);
	await send("POST", `${base}/datasets/remove/${customers}`);
});

test("clearing the edit policy of a dataset keeps its read policy", async () => {
	await send("POST", policyPath(customers, "phonograph2:read"), { condition: countryIs("BR") });
	await send("POST", policyPath(customers, "phonograph2:edit"), { condition: { type: "false", false: {} } });
	const cleared = await send("POST", `${gps}/${customers}/clear`, { type: "clearOperationRequest", clearOperationRequest: { granularOperation: "phonograph2:edit" } });
	expect(cleared.status).toBe(204);
	expect(policyOf(customers, "phonograph2:edit")).toBeUndefined();
	expect(policyOf(customers, "phonograph2:read")).toEqual({ condition: countryIs("BR") });
	const rows = await rowsFor(viewer);
	expect(rows.length).toBeGreaterThan(0);
	expect(rows.every((row) => row.country === "BR")).toBe(true);
	expect((await rowsFor(fallbackUser)).length).toBeGreaterThan(rows.length);
	expect((await send("POST", `${gps}/${customers}/clear`, { type: "clearOperationRequest", clearOperationRequest: { granularOperation: "phonograph2:read" } }, stranger)).status).toBe(403);
	expect(policyOf(customers, "phonograph2:read")).toBeDefined();
	expect((await send("POST", `${gps}/${customers}/clear`, { type: "clearOperationRequest" })).status).toBe(400);
	await clearPolicies(customers);
});

test("an operation without a policy is read as none instead of an open policy", async () => {
	await send("POST", policyPath(customers, "phonograph2:read"), { condition: countryIs("BR") });
	const version = await (await send("GET", `${gps}/${customers}`)).json();
	expect(await (await send("GET", `${gps}/${customers}/versions/${version}/operations/phonograph2%3Aedit`)).json()).toBeNull();
	expect(await (await send("GET", `${gps}/${customers}/versions//operations/phonograph2%3Aread`)).json()).toBeNull();
	await clearPolicies(customers);
});

test("the policy chosen in the creation wizard is attached to the restricted view", async () => {
	for (const [target, path] of [[service, `${base}/restricted-view/create`], [restrictedViews, "/restricted-view/create"]] as const) {
		const created = await send("POST", path, { datasetRid: customers, branchId: "master", name: `wizard ${suffix}`, assumedMarkings: [], markings: [], initialPolicy: { "gps:view": { condition: countryIs("BR") } } }, viewer, target);
		expect(created.status).toBe(200);
		const { restrictedViewRid } = await created.json();
		expect(policyOf(restrictedViewRid)).toEqual({ condition: countryIs("BR") });
		const preview = await (await send("GET", `${base}/restricted-view/views/${restrictedViewRid}/preview`, undefined, stranger)).json();
		expect(preview.rowCount).toBeGreaterThan(0);
		expect(preview.rowCount).toBe((await rowsFor(fallbackUser)).filter((row) => row.country === "BR").length);
		await clearPolicies(restrictedViewRid);
	}
});

test("conditions that cannot be understood hide rows under not, deny and an empty policy", async () => {
	const fields = schemaOf(customers)?.fields ?? [];
	const caller = callerForUser(viewer.id);
	const bogus = { type: "bogus" };
	const hidden = [
		{},
		{ condition: { type: "not", not: { condition: bogus } } },
		{ condition: { type: "not", not: { condition: { type: "and", and: { conditions: [bogus, countryIs("BR")] } } } } },
		{ condition: { type: "not", not: { condition: { type: "comparison", comparison: { left: field("missing"), operator: "EQUAL", right: strings("x") } } } } },
		{ condition: { type: "not", not: { condition: { type: "comparison", comparison: { left: { type: "field", field: { fieldName: "country", nestedField: { fieldName: "x" } } }, operator: "EQUAL", right: strings("x") } } } } },
		{ rules: [{ condition: { type: "true", true: {} }, result: "ALLOW" }, { condition: bogus, result: "DENY" }] },
	];
	for (const policy of hidden.slice(0, 2).concat(hidden.slice(3))) expect(compilePolicy(policy, caller, fields)).toEqual({ op: "false" });
	expect((await rowsFor(viewer)).some((row) => row.country === "BR")).toBe(true);
	for (const policy of hidden) {
		await send("POST", policyPath(customers, "gps:view"), policy);
		const visible = await rowsFor(viewer);
		expect(visible.filter((row) => row.country === "BR")).toHaveLength(0);
	}
	await clearPolicies(customers);
});

test("client user properties and marking conditions are understood", () => {
	const caller = { ...callerForUser(viewer.id), markings: ["m1", "m2"], groupIds: ["g1"] };
	const compare = (type: string, ...values: string[]) => compilePolicy({ condition: { type: "comparison", comparison: { left: { type: "userProperty", userProperty: { type, [type]: {} } }, operator: "INTERSECTS", right: strings(...values) } } }, caller, []).op;
	expect(compare("markingIds", "m1")).toBe("true");
	expect(compare("markingIds", "m9")).toBe("false");
	expect(compare("authorizedGroupIds", "g1")).toBe("true");
	const marking = (value: unknown) => ({ condition: { type: "markings", markings: { value, filters: [{ type: "markingTypes", markingTypes: { markingTypes: ["MANDATORY"] } }] } } });
	expect(compilePolicy(marking(strings("m1", "m2")), caller, []).op).toBe("true");
	expect(compilePolicy(marking(strings("m1", "m9")), caller, []).op).toBe("false");
	expect(compilePolicy(marking(field("country")), caller, []).op).toBe("or");
});

test("testing a policy without every field value is refused instead of answered", async () => {
	const path = `${base}/granular-permissions/policy/has-operation`;
	const policy = { condition: countryIs("BR") };
	const value = (country: string) => [{ field: { fieldName: "country" }, constant: { type: "string", string: country } }];
	expect((await send("POST", path, { policy, userId: viewer.id, fieldMappings: [] })).status).toBe(400);
	expect(await (await send("POST", path, { policy, userId: viewer.id, fieldMappings: value("BR") })).json()).toBe(true);
	expect(await (await send("POST", path, { policy, userId: viewer.id, fieldMappings: value("DE") })).json()).toBe(false);
	expect((await send("POST", path, { policy, userId: viewer.id, fieldMappings: value("BR") }, stranger)).status).toBe(403);
});

test("dataset row and column policies filter what a user reads until their group is disabled", async () => {
	const allowed = `br-${suffix}`;
	const denied = `de-${suffix}`;
	const group = `group-${suffix}`;
	setUserFacts(viewer.id, { attributes: { team: ["br"] } });
	await send("POST", `${base}/policies/${allowed}`, { condition: { type: "comparison", comparison: { left: { type: "userProperty", userProperty: { type: "userAttributes", userAttributes: { attributeKey: "team" } } }, operator: "INTERSECTS", right: strings("br") } } });
	await send("POST", `${base}/policies/${denied}`, { condition: { type: "false", false: {} } });
	const body = { columnToPolicyMap: { country: allowed, email: denied }, nonRestrictedColumns: [], showPolicyColumn: true };
	expect((await send("PUT", `${base}/datasets/${customers}`, body, stranger)).status).toBe(403);
	expect((await send("PUT", `${base}/datasets/${customers}`, body)).status).toBe(204);
	const total = (await rowsFor(fallbackUser)).length;
	const mine = await rowsFor(viewer);
	expect(mine).toHaveLength(total);
	expect(mine.some((row) => row.country !== null)).toBe(true);
	expect(mine.every((row) => row.email === null)).toBe(true);
	expect((await rowsFor(stranger)).every((row) => row.country === null && row.email === null)).toBe(true);
	const info = await (await send("GET", `${base}/datasets/${customers}`)).json();
	expect(info.datasetPolicyStatus).toBe("ROW_OR_COLUMN_POLICY_ENABLED");

	await send("PUT", `${base}/datasets/${customers}`, { ...body, columnToPolicyMap: null, policyColumn: "country" });
	expect(await rowsFor(viewer)).toHaveLength(0);
	expect(await rowsFor(fallbackUser)).toHaveLength(total);

	await send("PUT", `${base}/datasets/${customers}`, { ...body, aclGroup: group });
	expect((await rowsFor(viewer)).every((row) => row.email === null)).toBe(true);
	await send("PUT", `${base}/datasets/group/${group}`, false);
	expect((await rowsFor(viewer)).some((row) => row.email !== null)).toBe(true);
	expect((await (await send("GET", `${base}/datasets/${customers}`)).json()).datasetPolicyStatus).toBe("ROW_OR_COLUMN_POLICY_DISABLED");
	for (const name of [allowed, denied]) await send("DELETE", `${base}/policies/${name}`);
});

test("view metadata answers after the client removes a policy", async () => {
	await send("PUT", `${base}/datasets/${customers}`, { aclGroup: null, columnToPolicyMap: null, nonRestrictedColumns: [], policyColumn: null, showPolicyColumn: true });
	const metadata = await send("GET", `${base}/dataset/${customers}/transactions/${txnsOf(customers)[0].rid}/info`);
	expect(metadata.status).toBe(200);
	expect(await metadata.json()).toMatchObject({ viewType: "FULL", datasetPolicyInfo: { columnToPolicyMap: {}, datasetPolicyStatus: "NO_ROW_OR_COLUMN_POLICY" } });
});

test("groups and policies are paged by the client's page token and limit", async () => {
	const names = ["a", "b", "c"].map((name) => `page-${name}-${suffix}`);
	for (const name of names) await send("PUT", `${base}/datasets/groups/v1/${name}`, { name });
	const seen: string[] = [];
	let token: string | null = "0";
	while (token !== null) {
		const page = await (await send("GET", `${base}/groups?limit=2&pageToken=${token}`)).json();
		expect(Object.keys(page.groups).length).toBeLessThanOrEqual(2);
		seen.push(...Object.keys(page.groups));
		token = page.nextPageToken;
	}
	for (const name of names) expect(seen.filter((item) => item === name)).toHaveLength(1);
});
