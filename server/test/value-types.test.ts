import { beforeEach, expect, test } from "bun:test";
import { clearValueTypes } from "../lib/value-types";
import { manifest } from "../lib/persisted-queries";
import { objectTypeDefs } from "../lib/store";
import { resolveQuery } from "../services/graphql-gateway";
import valueTypes from "../services/value-types";

const PREFIX = "/ontology-metadata/api/type-registry/value-types";
const home = "ri.compass.main.folder.home";

const call = async (method: string, rest: string, payload?: unknown) => {
	const url = new URL(`http://localhost${PREFIX}${rest}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: payload === undefined ? undefined : JSON.stringify(payload),
	});
	const res = await valueTypes.handle({
		path: url.pathname,
		method,
		url,
		req,
		body: async () => payload ?? {},
	});
	expect(res).toBeDefined();
	const text = (await res?.text()) ?? "";
	return { status: res?.status ?? 0, data: text ? JSON.parse(text) : null };
};

const stringType = { type: "string", string: {} };

const create = (apiName: string, displayName: string, extra = {}) =>
	call("POST", "", {
		apiName,
		displayMetadata: { displayName, description: "" },
		baseType: stringType,
		constraints: [],
		permissioningRid: { type: "compassNamespace", compassNamespace: home },
		exampleValues: [{ value: { type: "string", string: "alpha" } }],
		...extra,
	});

beforeEach(() => {
	clearValueTypes();
	const index = objectTypeDefs.findIndex((def) => def.id === "value_type_test");
	if (index >= 0) objectTypeDefs.splice(index, 1);
});

test("create, get, update, version and delete a value type", async () => {
	const created = await create("zipCode", "Zip code");
	expect(created.status).toBe(200);
	const rid = created.data.rid as string;
	expect(rid).toStartWith("ri.type-registry.main.value-type.");

	const got = await call("POST", `/get/${rid}`, {});
	expect(got.data.metadata).toMatchObject({
		rid,
		apiName: "zipCode",
		displayMetadata: { displayName: "Zip code" },
		baseType: stringType,
	});
	expect(got.data.valueType.exampleValues).toHaveLength(1);

	const renamed = await call("PUT", `/${rid}`, {
		apiName: "postalCode",
		displayMetadata: { displayName: "Postal code", description: "d" },
		status: { type: "active", active: {} },
	});
	expect(renamed.status).toBe(204);

	const v2 = await call("POST", `/version/v2/${rid}`, {
		baseType: { type: "integer", integer: {} },
		constraints: [],
		exampleValues: [],
	});
	expect(v2.status).toBe(200);
	expect(v2.data.versionId).not.toBe(created.data.versionId);

	const latest = await call("POST", `/get/${rid}`, {});
	expect(latest.data.metadata).toMatchObject({
		apiName: "postalCode",
		baseType: { type: "integer" },
	});
	const first = await call("POST", `/get/${rid}`, {
		versionId: created.data.versionId,
	});
	expect(first.data.metadata.baseType.type).toBe("string");

	const versions = await call("POST", `/get/${rid}/versions`, {});
	expect(versions.data.versions.map((v: { semanticVersion: string }) => v.semanticVersion)).toEqual(["0.2.0", "0.1.0"]);

	const batch = await call("POST", "/batch-get-value-types", {
		valueTypes: [{ rid }, { rid: "ri.type-registry.main.value-type.missing" }],
	});
	expect(batch.data.valueTypes).toHaveLength(1);
	expect(batch.data.valueTypes[0].valueType.rid).toBe(rid);

	const scope = await call("POST", "/get-value-types-in-scope", {
		permissioningRid: { type: "compassNamespace", compassNamespace: home },
	});
	expect(scope.data.valueTypes).toHaveLength(1);

	expect((await call("DELETE", `/${rid}`)).status).toBe(204);
	const gone = await call("POST", `/get/${rid}`, {});
	expect(gone.status).toBe(404);
	expect(gone.data.errorName).toBe("TypeRegistry:ValueTypeNotFound");
});

test("rejects invalid api names, duplicate api names and empty structs", async () => {
	expect((await create("bad name", "Bad")).status).toBe(400);
	expect((await create("", "Empty")).status).toBe(400);
	expect((await create("ok", "")).status).toBe(400);
	expect((await create("dup", "One")).status).toBe(200);
	expect((await create("dup", "Two")).status).toBe(409);
	const emptyStruct = await create("shape", "Shape", {
		baseType: { type: "structV2", structV2: { fields: [] } },
	});
	expect(emptyStruct.status).toBe(400);
	const duplicateFields = await create("shape", "Shape", {
		baseType: {
			type: "structV2",
			structV2: {
				fields: [
					{ identifier: "a", baseType: stringType },
					{ identifier: "a", baseType: stringType },
				],
			},
		},
	});
	expect(duplicateFields.status).toBe(400);
	const ok = await create("shape", "Shape", {
		baseType: {
			type: "structV2",
			structV2: { fields: [{ identifier: "a", baseType: stringType }] },
		},
	});
	expect(ok.status).toBe(200);
});

test("graphql lists value types filtered by namespace, base type and name", async () => {
	await create("zip", "Zip code");
	await create("count", "Count", {
		baseType: { type: "integer", integer: {} },
		exampleValues: [{ value: { type: "integer", integer: 7 } }],
	});
	const other = await create("elsewhere", "Elsewhere", {
		permissioningRid: {
			type: "compassNamespace",
			compassNamespace: "ri.compass.main.folder.other",
		},
	});
	expect(other.status).toBe(200);


	const query = `query Q($filter: ValueTypesFilter!) { valueTypes(filter: $filter, pageSize: 50, sort: {field: DISPLAY_NAME, direction: ASCENDING}, fuzzy: false) { totalNumberOfResults values { rid displayName latestVersion { semanticVersion baseType { __typename } exampleValues { ... on ValueTypeValue_Integer { integerValue: value } ... on ValueTypeValue_String { stringValue: value } } } } } }`;
	const run = (filter: unknown) =>
		(
			resolveQuery(query, { filter }) as {
				valueTypes: {
					totalNumberOfResults: number;
					values: Array<{
						displayName: string;
						latestVersion: {
							baseType: { __typename: string };
							exampleValues: Array<Record<string, unknown>>;
						};
					}>;
				};
			}
		).valueTypes;

	const all = run({
		type: "OR",
		clauses: [{ type: "AND", permissioningRid: home }],
	});
	expect(all.values.map((v) => v.displayName)).toEqual(["Count", "Zip code"]);
	expect(all.values[0].latestVersion.baseType.__typename).toBe(
		"ValueTypeBaseType_Integer",
	);
	expect(all.values[0].latestVersion.exampleValues[0].integerValue).toBe(7);
	expect(all.values[1].latestVersion.exampleValues[0].stringValue).toBe("alpha");

	const numbers = run({
		type: "OR",
		clauses: [
			{ type: "AND", permissioningRid: home, baseType: "INTEGER" },
			{ type: "AND", permissioningRid: home, baseType: "DOUBLE" },
		],
	});
	expect(numbers.values.map((v) => v.displayName)).toEqual(["Count"]);

	const named = run({
		type: "OR",
		clauses: [{ type: "AND", permissioningRid: home, nameIncludes: "zip" }],
	});
	expect(named.values.map((v) => v.displayName)).toEqual(["Zip code"]);
	expect(
		run({
			type: "OR",
			clauses: [{ type: "AND", permissioningRid: "ri.compass.main.folder.other" }],
		}).values.map((v) => v.displayName),
	).toEqual(["Elsewhere"]);
});

test("graphql valueType resolves versions for the edit drawer", async () => {
	const created = await create("zip", "Zip code");
	const rid = created.data.rid as string;
	await call("POST", `/version/v2/${rid}`, {
		baseType: stringType,
		constraints: [],
		exampleValues: [],
	});
	objectTypeDefs.push({
		id: "value_type_test",
		rid: "ri.ontology.main.object-type.value_type_test",
		datasetRid: "ri.foundry.main.dataset.flights",
		primaryKey: "flight_id",
		titleProperty: "flight_id",
		displayName: "Value type test",
		pluralDisplayName: "Value type tests",
		properties: [
			{ name: "flight_id", type: "INTEGER", nullable: false },
			{ name: "zip", type: "STRING", nullable: true, valueTypeRid: rid },
		],
	});
	const result = resolveQuery(
		"query V($rid: RID!, $versionId: String!) { valueType(rid: $rid) { displayName latestVersion { id semanticVersion dependents { values { rid name } } } version(versionId: $versionId) { semanticVersion dependents { values { rid } } } versions(pageSize: 10) { values { semanticVersion } nextPageToken } } }",
		{ rid, versionId: created.data.versionId },
	) as {
		valueType: {
			displayName: string;
			latestVersion: {
				semanticVersion: string;
				dependents: { values: Array<{ rid: string; name: string }> };
			};
			version: { semanticVersion: string; dependents: { values: Array<{ rid: string }> } };
			versions: {
				values: Array<{ semanticVersion: string }>;
				nextPageToken: string | null;
			};
		};
	};
	expect(result.valueType.displayName).toBe("Zip code");
	expect(result.valueType.latestVersion.semanticVersion).toBe("0.2.0");
	expect(result.valueType.latestVersion.dependents.values).toMatchObject([
		{
			rid: "ri.ontology.main.object-type.value_type_test",
			name: "value_type_test",
		},
	]);
	expect(result.valueType.version.semanticVersion).toBe("0.1.0");
	expect(result.valueType.version.dependents.values).toMatchObject([
		{ rid: "ri.ontology.main.object-type.value_type_test" },
	]);
	expect(result.valueType.versions.values.map((v) => v.semanticVersion)).toEqual(["0.2.0", "0.1.0"]);
	expect(result.valueType.versions.nextPageToken).toBeNull();
});

test("the space selector finds the home namespace and it can create value types", () => {
	const result = resolveQuery(manifest.ValueTypesAppSpaceSearchQuery, {
		filter: { types: ["NAMESPACE"], indexFields: ["FILE"], nameOrDisplayNameContains: "" },
		sort: { field: "NAME", direction: "ASCENDING" },
		pageSize: 200,
	}) as {
		searchResources: {
			results: Array<{
				resource: {
					resource: {
						__typename: string;
						rid: string;
						ontologies: Array<{ rid: string }>;
						metadata: { name: string };
					};
				};
			}>;
		};
	};
	const spaces = result.searchResources.results.map((r) => r.resource.resource);
	expect(spaces.map((space) => space.rid)).toContain(home);
	expect(spaces.map((space) => space.rid)).toContain(
		"ri.compass.main.folder.proj-demo",
	);
	for (const space of spaces) {
		expect(space.__typename).toBe("Namespace");
		expect(space.ontologies[0].rid).not.toBe(
			"ri.ontology.main.ontology.00000000-0000-0000-0000-000000000000",
		);
	}

	for (const namespaceRid of spaces.map((space) => space.rid)) {
		const permissions = resolveQuery(manifest.ValueTypePermissionsQuery, {
			namespaceRid,
		}) as { namespace: { permissions: { canCreateValueTypes: boolean } } };
		expect(permissions.namespace.permissions.canCreateValueTypes).toBe(true);
	}
});
