import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

const prefix = "/ontology-metadata/api";
const ontology = "ri.ontology.main.ontology.contract";

beforeAll(async () => {
	await loadServices();
});

const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const response = await dispatch(
		new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: value === undefined ? undefined : JSON.stringify(value),
		}),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("GET ontology/featureConfigurations answers a boolean flag per feature", async () => {
	const body = (await (await call("GET", "/ontology/featureConfigurations")).json()) as {
		allowGothamTypeMappingUsage: boolean;
	};
	expect(typeof body.allowGothamTypeMappingUsage).toBe("boolean");
});

test("POST ontology/search/v0/objectTypes returns matching object types with display metadata", async () => {
	const body = (await (
		await call("POST", "/ontology/search/v0/objectTypes", { query: "flight", pageSize: 5 })
	).json()) as {
		objectTypes: Array<{ rid: string; id: string; apiName: string; displayMetadata: { displayName: string } }>;
	};
	expect(body.objectTypes.length).toBeGreaterThan(0);
	for (const objectType of body.objectTypes) {
		expect(objectType.rid).toMatch(/^ri\.ontology\.main\.object-type\./);
		expect(typeof objectType.apiName).toBe("string");
		expect(typeof objectType.displayMetadata.displayName).toBe("string");
	}
});

test("POST ontology/search/v0/searchLinkTypes returns link types with a definition", async () => {
	const body = (await (
		await call("POST", "/ontology/search/v0/searchLinkTypes", { query: "flight", pageSize: 5 })
	).json()) as { linkTypes: Array<{ linkType: { rid: string; definition: { type: string } } }> };
	expect(Array.isArray(body.linkTypes)).toBe(true);
	for (const entry of body.linkTypes) {
		expect(entry.linkType.rid).toMatch(/^ri\.ontology\.main\.link-type\./);
		expect(typeof entry.linkType.definition.type).toBe("string");
	}
});

test("POST ontology/search/v0 interface, shared property and type group searches page their results", async () => {
	const cases: Array<[string, string]> = [
		["/ontology/search/v0/searchInterfaceTypes", "interfaceTypes"],
		["/ontology/search/v0/searchSharedPropertyTypes", "sharedPropertyTypes"],
		["/ontology/search/v0/searchTypeGroups", "typeGroups"],
	];
	for (const [path, field] of cases) {
		const body = (await (await call("POST", path, { query: "x", pageSize: 5 })).json()) as Record<
			string,
			unknown
		>;
		expect(Array.isArray(body[field])).toBe(true);
		expect(typeof body.totalResults).toBe("number");
		expect(body).toHaveProperty("nextPageToken");
	}
});

test("POST link and relation metadata endpoints answer maps keyed by object type", async () => {
	const cases: Array<[string, string]> = [
		["/ontology/getLinkMetadataForObjectTypes", "linkMetadata"],
		["/ontology/linkTypesForObjectTypesV2", "linkTypes"],
		["/ontology/relationsForObjectTypes", "bidirectionalRelations"],
	];
	for (const [path, field] of cases) {
		const res = await call("POST", path, { objectTypeIds: ["flights"] });
		const body = (await res.json()) as Record<string, unknown>;
		expect(res.status).toBe(200);
		expect(typeof body[field]).toBe("object");
	}
});

test("POST ontology/ontology resolution endpoints answer maps for unknown entities", async () => {
	const getRids = await (
		await call("POST", "/ontology/ontology/getOntologyRidsForEntities", { entityIds: [] })
	).json();
	expect(getRids).toEqual({ ontologyRids: {} });
	const byApiName = await (
		await call("POST", "/ontology/ontology/ontologies/resolveOntologyRidsByApiNames", {
			apiNames: [],
		})
	).json();
	expect(byApiName).toEqual({ ontologyRidsByApiName: {} });
});

test("PUT permissions/objectTypes answers an objectTypePermissions map", async () => {
	const body = (await (
		await call("PUT", "/permissions/objectTypes", { objectTypeRids: [] })
	).json()) as { objectTypePermissions: Record<string, unknown> };
	expect(body.objectTypePermissions).toEqual({});
});

test("GET permissions/ontology/{rid} answers the boolean capabilities of the caller", async () => {
	const body = (await (
		await call("GET", `/permissions/ontology/${ontology}`)
	).json()) as Record<string, unknown>;
	for (const key of [
		"canCreateActionTypes",
		"canCreateLinkTypes",
		"canCreateObjectTypes",
		"canCreateRuleSets",
		"canCreateWorkflows",
	])
		expect(typeof body[key]).toBe("boolean");
});

test("POST type-registry value-type endpoints answer arrays", async () => {
	const batch = (await (
		await call("POST", "/type-registry/value-types/batch-get-value-types", { valueTypeRids: [] })
	).json()) as { valueTypes: unknown[] };
	expect(Array.isArray(batch.valueTypes)).toBe(true);
	const scope = (await (
		await call("POST", "/type-registry/value-types/get-value-types-in-scope", {})
	).json()) as { valueTypes: unknown[]; nextPageToken: unknown };
	expect(Array.isArray(scope.valueTypes)).toBe(true);
	expect(scope.nextPageToken).toBeNull();
});
