import { expect, test } from "bun:test";
import service from "../services/unified-search";

const call = async (method: string, path: string, payload: unknown = {}) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await service.handle({ path: url.pathname, url, method, req: new Request(url, { method }), body: async () => payload });
	expect(response?.status).toBe(200);
	return response?.json();
};

test("unified search inspects queries, pages Compass results, and executes stored feeds", async () => {
	const rules = await call("PUT", "/unified-search/capabilities-ruleset");
	expect(rules.searchers.artifact.rootQuerySupport.queryString).toContain("keyword");
	const inspected = await call("PUT", "/unified-search/inspect-query", { searcherId: "artifact", query: { type: "placeholder", placeholder: "QUERY_STRING" } });
	expect(inspected.versionNonce).toBe(rules.versionNonce);
	expect(inspected.inspectedQuery.matchedRules).toEqual(["keyword"]);
	const invalid = await call("PUT", "/unified-search/inspect-query", { query: { type: "placeholder", placeholder: "UNKNOWN" } });
	expect(invalid.status).toBe("INVALID");
	const first = await call("PUT", "/unified-search/search-v2", { query: { type: "matchAll", matchAll: {} }, pageSize: 1 });
	const second = await call("PUT", "/unified-search/search-v2", { query: { type: "matchAll", matchAll: {} }, pageSize: 1, pageToken: first.nextPageToken });
	expect(first.nextPageToken).toBe("1");
	expect(second.results[0].rid).not.toBe(first.results[0].rid);
	const { feedId } = await call("POST", "/unified-search/create-feeds", { name: "Airport feed", query: "airports" });
	const custom = await call("PUT", "/unified-search/custom-search-v2", { feedId });
	expect(custom.results).toEqual([expect.objectContaining({ rid: "ri.foundry.main.dataset.airports", name: "airports" })]);
});
