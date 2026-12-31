import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
import { kvGet } from "../db";
import { allObjectTypes } from "../services/ontology-metadata";
import { embed, LOCAL_EMBEDDING_MODEL } from "../lib/embeddings";

const prefix = "/ontology-metadata/api";
beforeAll(async () => {
	await loadServices();
});

const call = async (path: string, value?: unknown) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const response = await dispatch(
		new Request(url, {
			method: value === undefined ? "GET" : "POST",
			headers: { "content-type": "application/json" },
			body: value === undefined ? undefined : JSON.stringify(value),
		}),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("search reflects persisted ontology creation and deletion", async () => {
	const path = "/ontology/search/v0/objectTypeSemanticSearchStatus";
	const before = await call(path);
	const apiName = `search_probe_${crypto.randomUUID().replaceAll("-", "")}`;
	const rid = `ri.ontology.main.object-type.${apiName}`;
	await call("/ontology/v2/modify", { objectTypes: { probe: {
		type: "create", create: { objectType: { apiName,
			displayMetadata: { displayName: "Search probe" },
			propertyTypes: { id: { id: "id", type: { type: "string" } } }, primaryKeys: ["id"],
		} },
	} } });
	try {
		const after = await call(path);
		expect(after.indexVersion).toBe((await kvGet<{ version: number }>("fossantir", "ontology-changes"))?.version);
		expect(after.status).toBe("READY");
		expect(after.isEnabled).toBe(true);
		expect(after.indexedObjectTypes).toBe(before.indexedObjectTypes + 1);
		const found = await call("/ontology/search/v0/objectTypes", { query: apiName });
		expect(found.objectTypes.map((type: { rid: string }) => type.rid)).toEqual([rid]);
		const combined = await call("/ontology/search/v0/searchTitleInCombinedEntityType", { searchText: apiName });
		expect(combined.entities[0].objectType.objectType.rid).toBe(rid);
	} finally {
		await call("/ontology/v2/modify", { objectTypes: { [rid]: { type: "delete", rid } } });
	}
	const deleted = await call("/ontology/search/v0/objectTypes", { query: apiName });
	expect(deleted.objectTypes).toEqual([]);
	expect((await call(path)).indexedObjectTypes).toBe(before.indexedObjectTypes);
});

test("semantic search readiness covers the current local ontology inventory", async () => {
	const status = await call("/ontology/search/v0/objectTypeSemanticSearchStatus");
	const inventory = allObjectTypes();
	expect(inventory.length).toBeGreaterThan(0);
	const { vectors } = await embed(inventory.map((type) => `${type.apiName} ${type.displayMetadata.displayName} ${type.displayMetadata.description ?? ""}`), LOCAL_EMBEDDING_MODEL);
	expect(status.indexedObjectTypes).toBe(vectors.filter((vector) => vector.some((value) => value !== 0)).length);
	expect(status.indexedObjectTypes).toBe(inventory.length);
	expect(status.enabled).toBe(true);
	expect(status.isEnabled).toBe(status.enabled);
	expect(status.status).toBe("READY");
});

test("object type search filters and pages actual ontology types", async () => {
	const path = "/ontology/search/v0/objectTypes";
	const flights = await call(path, { query: "flight", pageSize: 1 });
	expect(flights.objectTypes).toHaveLength(1);
	expect(flights.objectTypes[0].apiName).toContain("flight");
	const semantic = await call(path, { semanticSearchQuery: "flight", pageSize: 1 });
	expect(semantic.objectTypes[0].apiName).toContain("flight");
	const excluded = await call(path, { includedObjectTypeRids: [flights.objectTypes[0].rid], excludedObjectTypeRids: [flights.objectTypes[0].rid] });
	expect(excluded.objectTypes).toEqual([]);
	const none = await call(path, { query: "definitely missing" });
	expect(none.objectTypes).toEqual([]);
	const first = await call(path, { pageSize: 1 });
	expect(first.nextPageToken).toBe("1");
	const second = await call(path, { pageSize: 1, pageToken: first.nextPageToken });
	expect(second.objectTypes[0].rid).not.toBe(first.objectTypes[0].rid);
});

test("combined title search resolves matching entities and excludes other ontologies", async () => {
	const path = "/ontology/search/v0/searchTitleInCombinedEntityType";
	const result = await call(path, { searchText: "flight" });
	expect(result.totalResults).toBeGreaterThan(0);
	expect(result.entities[0].type).toBe("objectType");
	expect(result.entities[0].objectType.objectType.apiName).toContain("flight");
	const empty = await call(path, { searchText: "flight", ontologyRids: ["other"] });
	expect(empty.entities).toEqual([]);
	expect(empty.totalResults).toBe(0);
});

test("type group search returns the rids the client loads groups by", async () => {
	const name = `group ${crypto.randomUUID()}`;
	const created = await call("/ontology/v2/modify", { typeGroups: { group: { type: "create", create: { typeGroup: { apiName: name, displayMetadata: { displayName: name } } } } } });
	const rid = created.createdTypeGroups.group;
	const found = await call("/ontology/search/v0/searchTypeGroups", {});
	expect(found.typeGroups.map((entry: { typeGroupRid: string }) => entry.typeGroupRid)).toContain(rid);
});
