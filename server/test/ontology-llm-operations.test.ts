import { afterAll, beforeAll, expect, test } from "bun:test";
import { migrate } from "../db";
import { catalog, removeProvider, saveProvider } from "../lib/llm-providers";
import service from "../services/ontology-llm";

const id = "ontology-plugin-test";
let apiName = "";

beforeAll(async () => {
	await migrate();
	await saveProvider({ id, name: id, type: "echo", baseUrl: "echo://local", apiKey: null, keyHint: null, models: ["echo"], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
	apiName = catalog().find((entry) => entry.provider.id === id)!.apiName;
});
afterAll(async () => { await removeProvider(id); });

const call = async (prompt: string, model = apiName) => {
	const path = "/ai-fde/api/llm/usePlugin";
	const url = new URL(`http://localhost${path}`);
	return service.handle({ path, url, method: "POST", req: new Request(url, { method: "POST" }), body: async () => ({ type: "stringPlugin", stringPlugin: { userPrompt: prompt, config: { languageModelApiName: model, maxTokens: 50, temperature: 0 } } }) });
};

test("string plugin runs the configured offline provider and depends on its prompt", async () => {
	const first = await call("Summarize aircraft maintenance");
	const second = await call("Summarize customer invoices");
	expect(first?.status).toBe(200);
	expect(second?.status).toBe(200);
	const a = await first!.json();
	const b = await second!.json();
	expect(a.type).toBe("stringPlugin");
	expect(a.stringPlugin.response).toContain("aircraft maintenance");
	expect(b.stringPlugin.response).toContain("customer invoices");
	expect(a.stringPlugin.response).not.toBe(b.stringPlugin.response);
	expect((await call("hello", "missing-provider-model"))?.status).toBe(404);
});
