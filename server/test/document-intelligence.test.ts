import { expect, spyOn, test } from "bun:test";
import { pg } from "../db";
import { catalog, removeProvider, saveProvider } from "../lib/llm-providers";
import mio from "../services/mio";

const call = async (path: string, method: string, payload: unknown, contentType = "application/json") => {
	const url = new URL(`http://localhost/mio/api${path}`);
	const req = new Request(url, { method, headers: { "content-type": contentType }, body: contentType === "application/json" ? JSON.stringify(payload) : String(payload) });
	const response = await mio.handle({ req, url, method, path: url.pathname, body: () => req.json() });
	if (!response) throw new Error(`Unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("extracts structured invoice fields from an uploaded document through the configured model", async () => {
	const id = `doc-intel-${crypto.randomUUID()}`;
	await saveProvider({ id, name: id, type: "openai-compatible", baseUrl: "https://doc-intel.invalid", apiKey: "test-key", keyHint: null, models: ["invoice-extractor"], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
	const model = catalog().find((item) => item.provider.id === id);
	const set = await call("/media-set", "POST", { name: id, parentRid: "ri.compass.main.folder.root", mediaSchema: { type: "document", document: { format: { type: "txt", txt: {} } } } });
	const path = `/media-set/${set.mediaSetRid}/items`;
	const item = await call(`${path}?mediaItemPath=invoice.txt`, "PUT", "Invoice INV-59\nTotal due: 123.40 USD\fDo not include this page", "text/plain");
	const fields = { invoiceNumber: "INV-59", total: 123.4, currency: "USD" };
	const originalFetch = globalThis.fetch;
	const transport = spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		if (!String(input).startsWith("https://doc-intel.invalid/")) return originalFetch(input, init);
		const request = JSON.parse(String(init?.body));
		expect(request.model).toBe("invoice-extractor");
		expect(JSON.stringify(request.messages)).toContain("Invoice INV-59");
		expect(JSON.stringify(request.messages)).toContain("Extract invoiceNumber, total, currency as JSON");
		expect(JSON.stringify(request.messages)).not.toContain("Do not include this page");
		const chunks = [{ choices: [{ delta: { content: JSON.stringify(fields) } }] }, { choices: [], usage: { prompt_tokens: 25, completion_tokens: 12 } }];
		return new Response(`${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("")}data: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
	});
	try {
		const response = await call(`${path}/${item.mediaItemRid}/transformV2`, "POST", { transformations: [{ transformation: { type: "documentToText", documentToText: { operation: { type: "extractVlmText", extractVlmText: { pageRange: { startPageInclusive: 0, endPageExclusive: 1 }, llmSpec: { type: "chat", chat: { modelLocator: { type: "registeredModelRid", registeredModelRid: model?.rid }, userPrompt: "Extract invoiceNumber, total, currency as JSON" } } } } } } }] });
		expect(response.pages.type).toBe("textPages");
		expect(response.pages.textPages).toHaveLength(1);
		expect(JSON.parse(response.pages.textPages[0].vlmEnhancedText)).toEqual(fields);
		expect(response.metrics.tokenUsage).toMatchObject({ promptTokens: 25, completionTokens: 12 });
		const [record] = await pg`select value from kv where namespace = 'mio-document-intelligence' and key like ${`${set.mediaSetRid}/${item.mediaItemRid}/%`}`;
		expect(record.value.result).toEqual(response);
	} finally {
		transport.mockRestore();
		await removeProvider(id);
	}
});
