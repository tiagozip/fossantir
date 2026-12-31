import { expect, spyOn, test } from "bun:test";
import { setSetting } from "../lib/code-repo";
import { catalog, removeProvider, saveProvider } from "../lib/llm-providers";
import type { Service } from "../router";
import assist from "../services/code-assist-proxy";
import stemma from "../services/stemma";
import workstate from "../services/stemma-work-state";

const call = async (service: Service, path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost${service.prefix}${path}`);
	const req = new Request(url, { method, body: typeof data === "string" ? data : JSON.stringify(data) });
	const response = await service.handle({ req, url, method, path: decodeURIComponent(url.pathname), body: async () => data });
	if (!response) throw new Error(`Unhandled ${path}`);
	expect(response.ok).toBe(true);
	return response;
};

test("generates and edits repository source through the editor completion protocol", async () => {
	const id = `code-assist-${crypto.randomUUID()}`;
	await saveProvider({ id, name: id, type: "openai-compatible", baseUrl: "https://code-assist.invalid", apiKey: "test-key", keyHint: null, models: ["source-completer"], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
	const model = catalog().find((item) => item.provider.id === id);
	const repo = await (await call(stemma, "/repos", "POST", { name: id })).json();
	await setSetting(repo.rid, "isEnabledByDefault", true);
	await setSetting(repo.rid, "aipCompletionModel", model?.apiName);
	const workspace = await (await call(assist, "/workspaces", "POST", { repositoryRid: repo.rid })).json();
	const state = await (await call(workstate, `/repos/${repo.rid}/work-states/refs%2Fheads%2Fmaster`)).json();
	const messages = `/workspaces/${workspace.workspaceRid}/endpoints/python/messages?endpointInstanceId=${id}`;
	const draft = `/work-states/${state.rid}/paths`;
	const originalFetch = globalThis.fetch;
	const prompts: string[] = [];
	const transport = spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		if (!String(input).startsWith("https://code-assist.invalid/")) return originalFetch(input, init);
		const request = JSON.parse(String(init?.body));
		expect(request.model).toBe("source-completer");
		const prompt = String(request.messages[0].content);
		prompts.push(prompt);
		const content = prompt.includes("return price * <cursor>") ? "quantity + fee" : "    return price * quantity\n";
		return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
	});
	const complete = async (code: string, cursor: number, requestId: number) => {
		await call(assist, messages, "POST", [{ jsonrpc: "2.0", id: requestId, method: "codeCompletion/completeV2", params: { userCode: { type: "raw", raw: { code, cursor, language: "PYTHON" } } } }]);
		const [response] = await (await call(assist, messages)).json();
		expect(response.id).toBe(requestId);
		return response.result.completions[0] as string;
	};
	const readDraft = async () => Buffer.from((await (await call(workstate, `${draft}/contents/total.py`)).json()).fileContents, "base64").toString();
	try {
		const prefix = "def total(price, quantity):\n";
		const generated = await complete(prefix, prefix.length, 1);
		expect(generated).toBe("    return price * quantity\n");
		await call(workstate, `${draft}/files/total.py`, "POST", prefix + generated);
		expect(await readDraft()).toBe(prefix + generated);
		const edited = (await readDraft()).replace("quantity):", "quantity, fee):").replace("* quantity", "* ");
		const cursor = edited.indexOf("* ") + 2;
		const insertion = await complete(edited, cursor, 2);
		expect(insertion).toBe("quantity + fee");
		await call(workstate, `${draft}/files/total.py`, "POST", edited.slice(0, cursor) + insertion + edited.slice(cursor));
		const expected = "def total(price, quantity, fee):\n    return price * quantity + fee\n";
		expect(await readDraft()).toBe(expected);
		const root = `/work-states/${state.rid}`;
		await call(workstate, `${root}/commit`, "POST", { commitMessage: "Add order total", filePatterns: ["total.py"] });
		const pushed = await (await call(workstate, `${root}/push`, "POST", {})).json();
		expect(pushed.result).toBe("OK");
		const saved = await (await call(stemma, `/repos/${repo.rid}/paths/contents/total.py?commitish=master`)).json();
		expect(Buffer.from(saved.fileContents, "base64").toString()).toBe(expected);
		expect(prompts).toHaveLength(2);
		expect(prompts[0]).toContain(`${prefix}<cursor>`);
		expect(prompts[1]).toContain("def total(price, quantity, fee):\n    return price * <cursor>\n");
	} finally {
		transport.mockRestore();
		await removeProvider(id);
	}
});
