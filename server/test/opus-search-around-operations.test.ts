import { expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

await loadServices();
const call = async (path: string, payload: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method: "POST", body: JSON.stringify(payload) });
	const res = await dispatch(req, url, url.pathname);
	if (!res) throw new Error(`Unhandled ${path}`);
	expect(res.status).toBe(200);
	return res.json();
};

test("Opus search around generations index persisted definitions and filter starting types", async () => {
	const source = "ri.ontology.main.object-type.flight";
	for (const generation of [1, 2]) {
		const rid = await call(`/opus-server/api/search-around${generation === 2 ? "/v2" : ""}`, { name: `Flight neighbors ${crypto.randomUUID()}`, parentFolderRid: "ri.compass.main.folder.proj-demo", searchAround: generation === 2 ? { startingObjectTypes: [source], steps: [] } : { steps: [{ objectTypeRid: source }] } });
		const route = generation === 2 ? "/foundry-search/api/opus/search-arounds-v2/v0/search" : "/foundry-search/api/opus/search-arounds/v0/search";
		const key = generation === 2 ? "indexedSearchAroundV2" : "indexedSearchAround";
		const result = await call(route, { clause: { type: "startingTypeMatchesAnyClause", startingTypeMatchesAnyClause: [source] }, limit: 100, pagingProperties: { limit: 100 } });
		expect(result.result.some((row: Record<string, { searchAroundRid: string }>) => row[key].searchAroundRid === rid)).toBe(true);
		expect((await call(route, { clause: { type: "startingTypeMatchesAnyClause", startingTypeMatchesAnyClause: ["missing"] } })).totalHits).toBe(0);
	}
});
