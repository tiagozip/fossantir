import { beforeAll, expect, test } from "bun:test";
import { catalog, loadProviders, saveProvider } from "../lib/llm-providers";
import { dispatch, loadServices } from "../router";

await loadServices();

beforeAll(async () => {
	await loadProviders();
	await saveProvider({ id: "ops077-completion", name: "Offline test", type: "echo", baseUrl: "echo://local", apiKey: null, keyHint: null, models: ["echo"], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
});

const put = async (suffix: string, text: string) => {
	const url = new URL(`http://localhost/language-model-service/api${suffix}`);
	const response = await dispatch(new Request(url, {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ request: { type: "gptChat", gptChat: { messages: [{ role: "USER", content: text }] } } }),
	}), url, url.pathname);
	if (!response) throw new Error(`Unhandled ${suffix}`);
	expect(response.status).toBe(200);
	return response;
};

test("all completion routes execute the configured offline provider", async () => {
	const model = catalog().find((model) => model.provider.id === "ops077-completion");
	if (!model) throw new Error("Missing provider");
	for (const path of [
		`/llm/v3/completion/${model.apiName}`,
		`/llm/v3/registered/completion/${model.rid}`,
	]) {
		const first = await (await put(path, "first message")).json();
		const second = await (await put(path, "second message")).json();
		expect(first.type).toBe("gptChat");
		expect(first.gptChat.choices[0].message.content).toBe("echo: first message");
		expect(second.gptChat.choices[0].message.content).toBe("echo: second message");
	}
	for (const path of [
		`/llm/v3/completion/${model.apiName}/streamCompletionChunk`,
		`/llm/v3/registered/completion/${model.rid}/streamCompletionChunk`,
	]) {
		const chunks = JSON.parse(await (await put(path, "stream message")).text());
		const text = chunks.map((chunk: { success?: { gptChat?: { chunkChoices?: { choices: { message: { content?: string } }[] } } } }) => chunk.success?.gptChat?.chunkChoices?.choices[0]?.message.content ?? "").join("");
		expect(text).toBe("echo: stream message");
		expect(chunks.at(-1).success.gptChat.type).toBe("completionUsage");
		expect(chunks.length).toBeGreaterThan(1);
	}
	const stream = await put(`/llm/v3/completion/${model.apiName}/stream`, "raw stream");
	expect(await stream.text()).toBe("echo: raw stream");
	const missing = new URL("http://localhost/language-model-service/api/llm/v3/registered/completion/ri.language-model-service..language-model.missing");
	const notFound = await dispatch(new Request(missing, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ request: {} }) }), missing, missing.pathname);
	expect(notFound?.status).toBe(404);
});
