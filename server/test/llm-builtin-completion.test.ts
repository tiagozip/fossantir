import { expect, test } from "bun:test";
import svc from "../services/language-model-service";

const put = async (path: string, request: Record<string, unknown>) => {
	const url = new URL(
		`http://localhost/language-model-service/api/llm/v3/completion/${path}`,
	);
	return svc.handle({
		req: new Request(url, { method: "PUT" }),
		url,
		path: url.pathname,
		method: "PUT",
		body: async () => ({ request }),
	});
};

const gpt = { gptChat: { messages: [{ role: "USER", content: "hi" }] } };
const claude = {
	claudeChat: {
		maxTokens: 10,
		messages: [{ role: "USER", content: [{ type: "text", text: { text: "hi" } }] }],
	},
};

test("built-in model chunk stream uses the provider chunk shape", async () => {
	const items = JSON.parse(
		(await (await put("GPT_4_1/streamCompletionChunk", gpt))?.text()) ?? "",
	);
	expect(items[0].type).toBe("success");
	expect(items[0].success.gptChat.type).toBe("chunkChoices");
	expect(items[0].success.gptChat.chunkChoices.choices[0].message.content).toContain(
		"no provider configured",
	);
	expect(items.at(-1).success.gptChat.type).toBe("completionUsage");
});

test("built-in claude request streams claudeChat content blocks", async () => {
	const items = JSON.parse(
		(await (await put("GPT_4_1/streamCompletionChunk", claude))?.text()) ?? "",
	);
	const types = items.map(
		(i: { success: { claudeChat: { type: string } } }) => i.success.claudeChat.type,
	);
	expect(types[0]).toBe("messageStart");
	expect(types).toContain("contentBlockDelta");
	expect(types.at(-1)).toBe("messageStop");
});

test("built-in text stream returns plain text", async () => {
	const response = await put("GPT_4_1/stream", gpt);
	expect(await response?.text()).toContain("no provider configured");
});

test("built-in sync completion matches configured model shape", async () => {
	const body = await (await put("GPT_4_1", gpt))?.json();
	expect(body.type).toBe("gptChat");
	expect(body.gptChat.choices[0].message.role).toBe("ASSISTANT");
	expect(body.gptChat.choices[0].message.content).toContain("no provider configured");
});

test("unknown model is 404", async () => {
	expect((await put("NOPE", gpt))?.status).toBe(404);
});
