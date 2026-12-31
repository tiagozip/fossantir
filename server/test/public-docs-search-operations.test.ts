import { expect, test } from "bun:test";
import search from "../services/monocle-search";

const call = async (path: string, payload: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const res = await search.handle({ path, url, req: new Request(url, { method: "POST" }), method: "POST", body: async () => payload });
	if (!res) throw new Error(`Unhandled ${path}`);
	expect(res.status).toBe(200);
	return res.json();
};

test("PublicDocsSearchService search variants filter matching documents from input", async () => {
	for (const kind of ["/foundry-search/api/publicdocs/v0/hybrid-search", "/foundry-search/api/publicdocs/v0/lexical-search", "/foundry-search/api/publicdocs/v0/semantic-search"]) {
		const ontology = await call(kind, { query: "ontology", limit: 10 });
		expect(ontology.results.some((result: { title: string }) => result.title === "Ontology overview")).toBe(true);
		expect(Number.isFinite(ontology.results[0].score)).toBe(true);
		if (!kind.endsWith("lexical-search")) {
			const anotherQuery = await call(kind, { query: "ontology overview", limit: 10 });
			expect(anotherQuery.results[0].score).not.toBe(ontology.results[0].score);
		}
		expect((await call(kind, { query: "not-in-doc-index-xyz", limit: 10 })).results).toHaveLength(0);
		expect((await call(kind, { query: "", limit: 1 })).results).toHaveLength(1);
	}
});
