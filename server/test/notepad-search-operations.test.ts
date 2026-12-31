import { expect, test } from "bun:test";
import ai from "../services/ai-fde";
import { createNotepad, flushNotepads } from "../services/notepad";

const call = async (path: string, payload: unknown) => {
	const fullPath = path.startsWith("/ai-fde/api/") ? path : `/ai-fde/api${path}`;
	const url = new URL(`http://localhost${fullPath}`);
	const response = await ai.handle({ path: fullPath, url, method: "POST", req: new Request(url, { method: "POST" }), body: async () => payload });
	expect(response?.status).toBe(200);
	return response!.json();
};

test("notepad features and semantic search use saved document content", async () => {
	const content = (text: string) => JSON.stringify([{ type: "paragraph", children: [{ text }] }]);
	const rid = createNotepad("Field notes", undefined, content("volcanic basalt geology"));
	const other = createNotepad("Garden notes", undefined, content("tomatoes cucumbers harvest"));
	await flushNotepads();
	expect((await call("/ai-fde/api/check-features", { resource: { type: "rid", rid }, features: ["SEMANTIC_SEARCH", "UNKNOWN"] })).result).toEqual(["SEMANTIC_SEARCH"]);
	expect((await call("/ai-fde/api/check-features", { resource: { type: "rid", rid: "missing" }, features: ["SEMANTIC_SEARCH"] })).result).toEqual([]);
	const result = await call("/ai-fde/api/notepad/v0/semanticSearch", { query: "volcanic basalt", resource: { type: "rid", rid } });
	expect(result.results[0].rid).toBe(rid);
	expect(result.results[0].score).toBeGreaterThan(0);
	const unrelated = await call("/ai-fde/api/notepad/v0/semanticSearch", { query: "volcanic basalt", resource: { type: "rid", rid: other }, similarityThreshold: 0.8 });
	expect(unrelated.results).toEqual([]);
});
