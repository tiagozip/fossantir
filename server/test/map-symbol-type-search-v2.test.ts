import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(async () => {
	await loadServices();
});

const call = async (method: string, path: string, payload: unknown) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};
const search = (payload: unknown) => call("PUT", "/map-rendering-service/api/symbols/types/searchV2", payload);

test("symbol type search v2 discovers persisted symbols and follows metadata and version changes", async () => {
	const name = `search-${crypto.randomUUID()}`;
	expect((await search({ query: name })).results).toEqual([]);
	const created = await call("POST", "/ai-fde/api/symbols/types/manage/create", { metadata: { apiName: name, displayName: `${name} Alpha` } });
	const id = created.id;
	const initial = await search({ query: name.toUpperCase() });
	expect(initial.results).toEqual([expect.objectContaining({ id, displayName: `${name} Alpha`, version: null, definition: null })]);
	await call("POST", "/ai-fde/api/symbols/types/manage/create", { metadata: { displayName: `${name} Beta` } });
	const first = await search({ query: name, pageSize: 1 });
	expect(first.results.map((item: { id: string }) => item.id)).toEqual([id]);
	expect(first.nextPageToken).toBe("1");
	const second = await search({ query: name, pageSize: 1, pageToken: first.nextPageToken });
	expect(second.results).toHaveLength(1);
	expect(second.results[0].id).not.toBe(id);
	expect(second.nextPageToken).toBeNull();
	expect((await search({ query: name, pageToken: "2" })).results).toEqual([]);
	const logic = { type: "fileBacked", fileBacked: { symbols: {} } };
	const version = await call("POST", "/ai-fde/api/symbols/types/manage/versions/create", { id, priorVersion: null, commitAsVersion: "1.0.0", logic });
	expect(version.success.version).toBe("1.0.0");
	await call("PUT", "/ai-fde/api/symbols/types/manage/update", { id, metadata: { displayName: `${name} Renamed` } });
	expect((await search({ query: `${name} Alpha` })).results).toEqual([]);
	const updated = await search({ text: `${name} Renamed` });
	expect(updated.results).toEqual([expect.objectContaining({ id, displayName: `${name} Renamed`, version: "1.0.0", definition: logic })]);
	expect(updated.values).toEqual(updated.results);
	expect(updated.symbolTypes).toEqual(updated.results);
	const apiName = await search({ query: `  ${name}  `, limit: 1 });
	expect(apiName.results[0].id).toBe(id);
	expect(apiName.nextPageToken).toBe("1");
	const stored = await kvGet<Record<string, { metadata: { displayName: string }; versions: { logic: unknown }[] }>>("map-symbols", "types");
	expect(stored?.[id].metadata.displayName).toBe(`${name} Renamed`);
	expect(stored?.[id].versions[0].logic).toEqual(logic);
	const latestLogic = { type: "fileBacked", fileBacked: { symbols: { renamed: { file: "local-file" } } } };
	const published = await call("POST", "/ai-fde/api/symbols/types/manage/versions/create", { id, priorVersion: "1.0.0", commitAsVersion: "2.0.0", logic: latestLogic });
	expect(published.success.version).toBe("2.0.0");
	const latest = await search({ query: id });
	expect(latest.results).toEqual([expect.objectContaining({ id, displayName: `${name} Renamed`, version: "2.0.0", definition: latestLogic })]);
	const rejected = await call("POST", "/ai-fde/api/symbols/types/manage/versions/create", { id, priorVersion: "2.0.0", commitAsVersion: "2.0.0", logic });
	expect(rejected.type).toBe("incorrectVersion");
	expect((await search({ query: id })).results).toEqual(latest.results);
	const replacementApiName = `replacement-${crypto.randomUUID()}`;
	await call("PUT", "/ai-fde/api/symbols/types/manage/update", { id, metadata: { apiName: replacementApiName } });
	const byNewApiName = await search({ query: replacementApiName.toUpperCase() });
	expect(byNewApiName.results).toEqual(latest.results);
	const byOldApiName = await search({ query: name });
	expect(byOldApiName.results.map((entry: { id: string }) => entry.id)).toContain(id);
	await call("PUT", "/ai-fde/api/symbols/types/manage/update", { id, metadata: { displayName: "Published symbol" } });
	expect((await search({ query: name })).results.map((entry: { id: string }) => entry.id)).not.toContain(id);
	expect((await search({ query: replacementApiName })).results).toEqual([
		expect.objectContaining({ id, displayName: "Published symbol", version: "2.0.0", definition: latestLogic }),
	]);
	const persisted = await kvGet<Record<string, { metadata: { apiName: string }; versions: { version: string; logic: unknown }[] }>>("map-symbols", "types");
	expect(persisted?.[id].metadata.apiName).toBe(replacementApiName);
	expect(persisted?.[id].versions).toEqual([{ version: "1.0.0", logic }, { version: "2.0.0", logic: latestLogic }]);
});

test("a managed symbol type found by search can be loaded and resolved at a version", async () => {
	const { id } = await call("POST", "/ai-fde/api/symbols/types/manage/create", { metadata: { displayName: `load-${crypto.randomUUID()}` } });
	const logic = { type: "fileBacked", fileBacked: { symbols: {} } };
	await call("POST", "/ai-fde/api/symbols/types/manage/versions/create", { id, priorVersion: null, commitAsVersion: "1.0.0", logic });
	const load = (symbolTypes: unknown[]) => call("PUT", "/map-rendering-service/api/symbols/types/load", { symbolTypes });
	expect((await load([{ id, version: "1.0.0" }, { id, version: "9.0.0" }, id])).symbolTypes).toEqual([
		expect.objectContaining({ id, version: "1.0.0", definition: expect.objectContaining({ type: "fileBacked" }) }),
		null,
		expect.objectContaining({ id, version: "1.0.0" }),
	]);
	expect(await call("PUT", "/map-rendering-service/api/symbols/types/resolve", { symbolType: { id } })).toMatchObject({ type: "fileBacked" });
});
