import { expect, test } from "bun:test";
import service from "../services/map-rendering-service";
import { allObjectTypes } from "../services/ontology-metadata";
import { seedRenderers } from "../services/map-tiles";

const call = async (path: string, payload: unknown) => {
	const url = new URL(`http://localhost/map-rendering-service/api${path}`);
	const response = await service.handle({ req: new Request(url, { method: "PUT" }), url, path: url.pathname, method: "PUT", body: async () => payload });
	if (!response) throw new Error(`unhandled ${path}`);
	return { status: response.status, data: await response.json() };
};

test("symbol types derive from ontology icons and renderer versions derive from renderers", async () => {
	const object = allObjectTypes()[0];
	const id = `object-type.${object.apiName}`;
	const search = await call("/symbols/types/search", { query: object.displayMetadata.displayName });
	expect(search.data.symbolTypes.map((item: { id: string }) => item.id)).toContain(id);
	const searchV2 = await call("/symbols/types/searchV2", { text: object.apiName });
	expect(searchV2.status).toBe(200);
	expect(searchV2.data.results[0].definition.generic.objectTypeRid).toBe(object.rid);
	const pageV2 = await call("/symbols/types/searchV2", { pageSize: 1 });
	expect(pageV2.data.symbolTypes).toHaveLength(1);
	if (allObjectTypes().length > 1) {
		expect(pageV2.data.nextPageToken).toBe("1");
		const nextV2 = await call("/symbols/types/searchV2", { pageSize: 1, pageToken: pageV2.data.nextPageToken });
		expect(nextV2.data.symbolTypes[0].id).not.toBe(pageV2.data.symbolTypes[0].id);
	}
	const load = await call("/symbols/types/load", { symbolTypes: [{ id, version: "1.0.0" }, { id: "missing" }] });
	expect(load.data.symbolTypes[0].definition.generic.color).toBe(object.displayMetadata.icon.blueprint.color);
	expect(load.data.symbolTypes[1]).toBeNull();
	const resolve = await call("/symbols/types/resolve", { symbolType: { id } });
	expect(resolve.data.generic.objectTypeRid).toBe(object.rid);
	const other = allObjectTypes().find((entry) => entry.rid !== object.rid);
	if (other) {
			const resolvedOther = await call("/symbols/types/resolve", { symbolType: { id: `object-type.${other.apiName}` } });
			expect(resolvedOther.data.generic.objectTypeRid).toBe(other.rid);
	}
	const missingSearch = await call("/symbols/types/search", { query: "missing-symbol-type" });
	expect(missingSearch.data.symbolTypes).toEqual([]);
	const missingV2 = await call("/symbols/types/searchV2", { text: "missing-symbol-type" });
	expect(missingV2.data.results).toEqual([]);
	const missingLoad = await call("/symbols/types/load", { symbolTypes: [{ id: "missing" }] });
	expect(missingLoad.data.symbolTypes).toEqual([null]);
	const renderer = seedRenderers()[0];
	if (renderer) {
		const versions = await call("/renderer-v2/list/versions", { rid: renderer.rid });
		expect(versions.data.versions).toEqual([renderer.version]);
		const after = await call("/renderer-v2/list/versions", { rid: renderer.rid, pageToken: "1" });
		expect(after.data.versions).toEqual([]);
		const missingVersions = await call("/renderer-v2/list/versions", { rid: "missing" });
		expect(missingVersions.status).toBe(404);
	}
});
