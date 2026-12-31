import { afterAll, beforeAll, expect, test } from "bun:test";
import { completionResponse } from "../lib/llm-completion";
import type { CatalogModel, Provider } from "../lib/llm-providers";

const url = process.env.FOSSANTIR_TEST_LLM_URL;
const modelId = process.env.FOSSANTIR_TEST_LLM_MODEL;
const apiKey = process.env.FOSSANTIR_TEST_LLM_KEY;

const maybe = (value: string | undefined) =>
	value && value.trim().length > 0 ? value.trim() : undefined;

const enabled = !!(maybe(url) && maybe(modelId));

let server: ReturnType<typeof Bun.serve> | null = null;
const seen: any[] = [];

const modelOf = (p: Provider, chosenId: string): CatalogModel => ({
	rid: `ri.language-model-service..language-model.${p.id}-live`,
	apiName: `${p.id}-live`,
	modelId: chosenId,
	displayName: chosenId,
	provider: p,
});

beforeAll(() => {
	if (!enabled) return;
	server = Bun.serve({
		port: 0,
		async fetch(req) {
			const body =
				req.method === "POST"
					? await req.json().catch(() => ({}))
					: {};
			seen.push({
				path: new URL(req.url).pathname,
				headers: Object.fromEntries(req.headers.entries()),
				body,
			});
			const headers = new Headers(req.headers);
			if (apiKey) headers.set("authorization", `Bearer ${apiKey}`);
			return fetch(`${url}${new URL(req.url).pathname}`, {
				method: req.method,
				headers,
				body: req.method === "POST" ? JSON.stringify(body) : undefined,
			});
		},
	});
});

afterAll(() => {
	server?.stop(true);
	server = null;
});

test("live provider can execute a multi-turn tool conversation", async () => {
	if (!enabled) {
		expect(true).toBe(true);
		return;
	}
	const baseUrl = `http://127.0.0.1:${server!.port}`;
	const p: Provider = {
		id: "live",
		name: "Live",
		type: "openai-compatible",
		baseUrl,
		apiKey: apiKey ? "env:FOSSANTIR_TEST_LLM_KEY" : "",
		keyHint: "env:FOSSANTIR_TEST_LLM_KEY",
		models: [modelId!],
		createdAt: new Date().toISOString(),
		updatedAt: new Date().toISOString(),
	};
	Bun.env.FOSSANTIR_TEST_LLM_KEY = apiKey ?? "";

	const model = modelOf(p, modelId!);
	const response = completionResponse(model, {
		type: "genericChat",
		genericChat: {
			messages: [
				{
					role: "USER",
					content: [{ type: "text", text: { text: "name my app" } }],
				},
				{
					role: "ASSISTANT",
					content: [
						{ type: "text", text: { text: "Sure, calling tool." } },
					],
				},
			],
			tools: [
				{
					name: "set_title",
					description: "sets the title",
					parameters: {
						type: "object",
						properties: { title: { type: "string" } },
						required: ["title"],
					},
				},
			],
			toolChoice: {
				type: "tool",
				tool: { name: "set_title" },
			},
		},
	});
	const text = await response.text();
	const chunks = JSON.parse(text);
	const last = chunks.at(-1);
	const stop = last?.success?.gptChat?.chunkChoices?.at(-1)?.choices?.at(-1);
	const toolCalls = stop?.message?.tool_calls ?? [];
	const toolCall = toolCalls[0];
	if (!toolCall) throw new Error(`expected tool call, got ${text.slice(0, 300)}`);
	const args = toolCall.function?.arguments;
	expect(typeof args === "string" && args.length > 0).toBe(true);

	const toolResult = { title: "todo list" };
	const response2 = completionResponse(model, {
		type: "genericChat",
		genericChat: {
			messages: [
				{
					role: "USER",
					content: [{ type: "text", text: { text: "name my app" } }],
				},
				{
					role: "ASSISTANT",
					content: [
						{
							type: "toolCall",
							toolCall: {
								id: toolCall.id ?? "call_1",
								name: "set_title",
								arguments: args,
							},
						},
					],
				},
				{
					role: "TOOL",
					content: [
						{
							type: "toolResult",
							toolResult: {
								id: toolCall.id ?? "call_1",
								content: JSON.stringify(toolResult),
							},
						},
					],
				},
			],
		},
	});
	const text2 = await response2.text();
	expect(text2.length).toBeGreaterThan(0);
	const sent = seen.filter((s) => s.path.endsWith("/chat/completions"));
	expect(sent.length).toBeGreaterThanOrEqual(2);
});
