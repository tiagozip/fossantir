import { expect, test } from "bun:test";
import { modifyOntology } from "../lib/ontology-changes";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/foundry-search/api${path}`);
	const method = payload === undefined ? "GET" : "POST";
	const req = new Request(url, { method, body: payload === undefined ? undefined : JSON.stringify(payload) });
	const res = await dispatch(req, url, url.pathname);
	if (!res) throw new Error(`Unhandled ${path}`);
	expect(res.status).toBe(200);
	return res.json();
};

test("FoundrySearchOntologyMetadataSearchService filters persisted ontology traits", async () => {
	const suffix = crypto.randomUUID().replaceAll("-", "");
	const name = `search${suffix}`;
	const before = await call("/ontology/v1/semanticSearch/objectTypes/status");
	expect(before.isEnabled).toBe(true);
	const created = await modifyOntology({
		objectTypes: { object: { type: "create", create: { objectType: { apiName: name, displayMetadata: { displayName: name }, primaryKeys: ["id"], propertyTypes: { id: { apiName: "id", type: { type: "string", string: {} } } } } } } },
		sharedPropertyTypes: { shared: { type: "create", create: { sharedPropertyType: { apiName: name, displayMetadata: { displayName: name } } } } },
		interfaceTypes: { face: { type: "create", create: { interfaceType: { apiName: name, displayMetadata: { displayName: name } } } } },
		typeGroups: { group: { type: "create", create: { typeGroup: { apiName: name, displayMetadata: { displayName: name } } } } },
	});
	const after = await call("/ontology/v1/semanticSearch/objectTypes/status");
	expect(after.indexedObjectTypes).toBeGreaterThan(before.indexedObjectTypes);
	for (const [path, key, target] of [
		["interfaceTypes", "interfaceType", created.createdInterfaceTypes.face],
		["typeGroups", "typeGroup", created.createdTypeGroups.group],
		["sharedPropertyTypes", "sharedPropertyType", created.createdSharedPropertyTypes.shared],
	] as const) {
		const result = await call(`/ontology/v1/search/${path}`, { searchText: name });
		expect(result[path].some((row: Record<string, { rid: string }>) => row[key].rid === target)).toBe(true);
		expect((await call(`/ontology/v1/search/${path}`, { searchText: "not-in-index-xyz" }))[path]).toHaveLength(0);
		expect((await call(`/ontology/v1/search/${path}`, { clause: { type: "apiName", apiName: { type: "exact", exact: "not-in-index-xyz" } } }))[path]).toHaveLength(0);
		expect((await call(`/ontology/v1/search/${path}`, { ontologyRids: ["missing"] }))[path]).toHaveLength(0);
	}
});
