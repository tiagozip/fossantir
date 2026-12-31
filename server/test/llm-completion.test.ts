import { afterAll, beforeAll, expect, test } from "bun:test";
import {
	anthropicBody,
	anthropicChunks,
	completionResponse,
	createCompletion,
	nativeRequest,
	openAiBody,
	openAiChunks,
	streamText,
	UnsupportedRequest,
} from "../lib/llm-completion";
import {
	type CatalogModel,
	keyHintOf,
	type Provider,
	providerView,
	resolveKey,
} from "../lib/llm-providers";
import { getLlmUsageSummary, resetLlmUsage } from "../lib/llm-usage";
import { resetRateLimits, setRateLimitOverride } from "../lib/rate-limit";
import connectorsSvc from "../services/connectors";
import fossantirAdmin from "../services/fossantir-admin";
import fossantirData from "../services/fossantir-data";
import googleTiles from "../services/google-tiles";
import { type FakeProvider, startFakeProvider } from "./llm-fake-provider";

let fake: FakeProvider;

beforeAll(() => {
	fake = startFakeProvider();
});

afterAll(() => fake.stop());

const provider = (overrides: Partial<Provider>): Provider => ({
	id: "fake",
	name: "Fake",
	type: "anthropic",
	baseUrl: "",
	apiKey: "sk-test-key-123456",
	keyHint: "sk-…3456",
	models: [],
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-01T00:00:00.000Z",
	...overrides,
});

const modelOf = (p: Provider, modelId: string): CatalogModel => ({
	rid: `ri.language-model-service..language-model.${p.id}-test`,
	apiName: `${p.id}-test`,
	modelId,
	displayName: modelId,
	provider: p,
});

const readElements = async (response: Response) =>
	JSON.parse(await response.text()) as any[];

test("anthropic request keeps roles, text, custom tools and tool choice", () => {
	const body = anthropicBody(
		{
			claudeChat: {
				maxTokens: 512,
				system: "be brief",
				messages: [
					{ role: "USER", content: [{ type: "text", text: { text: "hi" } }] },
				],
				tools: [
					{
						type: "custom",
						custom: {
							name: "make_title",
							description: "title",
							inputSchema: { type: "object" },
						},
					},
				],
				toolChoice: {
					type: "tool",
					tool: { name: "make_title", disableParallelToolUse: false },
				},
			},
		},
		"claude-model",
	);
	expect(body).toEqual({
		model: "claude-model",
		max_tokens: 512,
		system: "be brief",
		messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
		tools: [
			{
				name: "make_title",
				description: "title",
				input_schema: { type: "object" },
			},
		],
		tool_choice: {
			type: "tool",
			name: "make_title",
			disable_parallel_tool_use: false,
		},
		stream: true,
	});
});

const toolHistory = [
	{ role: "USER", content: [{ type: "text", text: { text: "weather?" } }] },
	{
		role: "ASSISTANT",
		content: [
			{
				type: "thinking",
				thinking: { thinking: "hm", signature: "sig" },
			},
			{
				type: "toolUse",
				toolUse: {
					id: "toolu_a",
					name: "get_weather",
					input: { city: "Denver" },
					cacheControl: { ephemeral: {}, type: "ephemeral" },
				},
			},
		],
	},
	{
		role: "USER",
		content: [
			{
				type: "toolResult",
				toolResult: {
					toolUseId: "toolu_a",
					content: "sunny\nwarm",
					isError: true,
				},
			},
			{
				type: "image",
				image: {
					source: { base64: { mediaType: "IMAGE_PNG", data: "AAAA" } },
				},
			},
			{
				type: "document",
				document: {
					source: { base64: { data: "BBBB" } },
					title: "report",
				},
			},
		],
	},
];

test("anthropic request carries tool use history, string results, media and thinking", () => {
	const body = anthropicBody(
		{
			claudeChat: {
				maxTokens: 100,
				messages: toolHistory,
				toolChoice: { type: "auto", auto: { disableParallelToolUse: true } },
				thinking: { type: "enabled", enabled: { budgetTokens: 2048 } },
			},
		},
		"claude-model",
	);
	expect(body.max_tokens).toBe(2049);
	expect(body.thinking).toEqual({ type: "enabled", budget_tokens: 2048 });
	expect(body.tool_choice).toEqual({
		type: "auto",
		disable_parallel_tool_use: true,
	});
	expect(body.messages[1]?.content).toEqual([
		{ type: "thinking", thinking: "hm", signature: "sig" },
		{
			type: "tool_use",
			id: "toolu_a",
			name: "get_weather",
			input: { city: "Denver" },
			cache_control: { type: "ephemeral" },
		},
	]);
	expect(body.messages[2]?.content).toEqual([
		{
			type: "tool_result",
			tool_use_id: "toolu_a",
			content: "sunny\nwarm",
			is_error: true,
		},
		{
			type: "image",
			source: { type: "base64", media_type: "image/png", data: "AAAA" },
		},
		{
			type: "document",
			source: {
				type: "base64",
				media_type: "application/pdf",
				data: "BBBB",
			},
			title: "report",
		},
	]);
});

test("anthropic request keeps block form tool results and adaptive thinking", () => {
	const body = anthropicBody(
		{
			claudeChat: {
				messages: [
					{
						role: "USER",
						content: [
							{
								type: "toolResult",
								toolResult: {
									toolUseId: "t",
									content: [{ type: "text", text: { text: "ok" } }],
								},
							},
						],
					},
				],
				thinking: { type: "adaptive", adaptive: {} },
				outputConfig: { effort: "HIGH" },
				toolChoice: { type: "toolChoiceNone", toolChoiceNone: {} },
			},
		},
		"m",
	);
	expect(body.messages[0]?.content[0]?.content).toEqual([
		{ type: "text", text: "ok" },
	]);
	expect(body.thinking).toEqual({ type: "adaptive" });
	expect(body.output_config).toEqual({ effort: "high" });
	expect(body.tool_choice).toEqual({ type: "none" });
});

test("anthropic request rejects unknown blocks", () => {
	expect(() =>
		anthropicBody(
			{
				claudeChat: {
					messages: [{ role: "USER", content: [{ type: "mystery" }] }],
				},
			},
			"m",
		),
	).toThrow("unsupported content block");
});

test("openai request turns tool calls and tool results into chat messages", () => {
	const body = openAiBody(
		{
			gptChat: {
				messages: [
					{ role: "USER", content: "weather?", toolCalls: [] },
					{
						role: "ASSISTANT",
						content: "checking",
						toolCalls: [],
					},
					{
						role: "ASSISTANT",
						toolCallId: "call_a",
						toolCalls: [
							{
								id: "call_a",
								toolCall: {
									type: "function",
									function: { name: "get_weather", arguments: '{"c":1}' },
								},
							},
						],
					},
					{
						role: "ASSISTANT",
						toolCallId: "call_b",
						toolCalls: [
							{
								id: "call_b",
								toolCall: {
									type: "function",
									function: { name: "get_time", arguments: "{}" },
								},
							},
						],
					},
					{ role: "TOOL", toolCallId: "call_a", content: "sunny" },
					{ role: "TOOL", toolCallId: "call_a", content: "warm" },
					{ role: "TOOL", toolCallId: "call_b", content: "noon" },
				],
				tool_choice: { type: "required", required: {} },
			},
		},
		"gpt-model",
	);
	expect(body.messages).toEqual([
		{ role: "user", content: "weather?" },
		{
			role: "assistant",
			content: "checking",
			tool_calls: [
				{
					id: "call_a",
					type: "function",
					function: { name: "get_weather", arguments: '{"c":1}' },
				},
				{
					id: "call_b",
					type: "function",
					function: { name: "get_time", arguments: "{}" },
				},
			],
		},
		{ role: "tool", tool_call_id: "call_a", content: "sunny\nwarm" },
		{ role: "tool", tool_call_id: "call_b", content: "noon" },
	]);
	expect(body.tool_choice).toBe("required");
});

test("openai request handles vision parts and typed tool result contents", () => {
	const body = openAiBody(
		{
			gptChat: {
				messages: [
					{
						role: "USER",
						contents: [
							{ type: "text", text: "look" },
							{ type: "image", image: { imageUrl: "data:image/png;base64,AA" } },
						],
					},
					{
						role: "TOOL",
						toolCallId: "c",
						contents: [{ type: "text", text: "result" }],
					},
				],
			},
		},
		"m",
	);
	expect(body.messages).toEqual([
		{
			role: "user",
			content: [
				{ type: "text", text: "look" },
				{ type: "image_url", image_url: { url: "data:image/png;base64,AA" } },
			],
		},
		{ role: "tool", tool_call_id: "c", content: "result" },
	]);
});

test("anthropic provider receives the full tool use history", async () => {
	const p = provider({ baseUrl: fake.url });
	const elements = await readElements(
		completionResponse(modelOf(p, "fake-claude"), {
			claudeChat: { maxTokens: 64, messages: toolHistory },
		}),
	);
	expect(elements.at(-1)?.type).toBe("success");
	const sent = fake.seen.at(-1)?.body;
	expect(sent?.messages[2].content[0]).toEqual({
		type: "tool_result",
		tool_use_id: "toolu_a",
		content: "sunny\nwarm",
		is_error: true,
	});
});

test("anthropic stream events become completion chunks", () => {
	const state = { inputTokens: 0 };
	const chunks = [
		{ type: "message_start", message: { usage: { input_tokens: 4 } } },
		{ type: "content_block_start", content_block: { type: "text", text: "" } },
		{ type: "content_block_delta", delta: { type: "text_delta", text: "hey" } },
		{ type: "content_block_stop" },
		{
			type: "message_delta",
			delta: { stop_reason: "end_turn" },
			usage: { output_tokens: 2 },
		},
		{ type: "message_stop" },
	].flatMap((event) => anthropicChunks(event, state));
	expect(chunks.map((c) => c.type)).toEqual([
		"messageStart",
		"contentBlockStart",
		"contentBlockDelta",
		"contentBlockStop",
		"tokenUsage",
		"messageDelta",
		"messageStop",
	]);
	expect(chunks[2]).toEqual({
		type: "contentBlockDelta",
		contentBlockDelta: { type: "textDelta", textDelta: { text: "hey" } },
	});
	expect(chunks[4]).toEqual({
		type: "tokenUsage",
		tokenUsage: { promptTokens: 4, completionTokens: 2 },
	});
});

test("openai deltas and usage become gpt chunks", () => {
	const content = openAiChunks({ choices: [{ delta: { content: "yo" } }] });
	expect(content).toEqual([
		{
			type: "chunkChoices",
			chunkChoices: { choices: [{ message: { content: "yo" } }] },
		},
	]);
	const call = { id: "c1", function: { name: "f", arguments: "{" } };
	const tool = openAiChunks({ choices: [{ delta: { tool_calls: [call] } }] });
	expect(
		tool[0]?.chunkChoices.choices[0].message.tool_calls[0].toolCall,
	).toEqual(call);
	const usage = openAiChunks({
		choices: [],
		usage: { prompt_tokens: 3, completion_tokens: 1 },
	});
	expect(usage).toEqual([
		{
			type: "completionUsage",
			completionUsage: {
				usage: {
					prompt_tokens: 3,
					completion_tokens: 1,
					prompt_tokens_details: { cached_tokens: 0 },
				},
			},
		},
	]);
});

test("openai request forwards messages and asks for streamed usage", () => {
	const body = openAiBody(
		{ gptChat: { messages: [{ role: "user", content: "hi" }] } },
		"gpt-model",
	);
	expect(body).toEqual({
		model: "gpt-model",
		messages: [{ role: "user", content: "hi" }],
		stream: true,
		stream_options: { include_usage: true },
	});
});

test("anthropic completion streams a json array from the provider with the key", async () => {
	const p = provider({ baseUrl: fake.url });
	const response = completionResponse(modelOf(p, "fake-claude"), {
		claudeChat: {
			maxTokens: 64,
			messages: [
				{ role: "USER", content: [{ type: "text", text: { text: "ping" } }] },
			],
		},
	});
	expect(response.headers.get("content-type")).toBe("application/octet-stream");
	const elements = await readElements(response);
	expect(elements[0]).toEqual({
		type: "success",
		success: {
			type: "claudeChat",
			claudeChat: {
				type: "messageStart",
				messageStart: { stopReason: null, stopDetails: null },
			},
		},
	});
	const text = elements
		.filter((e) => e.success?.claudeChat?.type === "contentBlockDelta")
		.map((e) => e.success.claudeChat.contentBlockDelta.textDelta.text)
		.join("");
	expect(text).toBe("Fake claude says: ping");
	const sent = fake.seen.at(-1);
	expect(sent?.path).toBe("/v1/messages");
	expect(sent?.auth).toBe("sk-test-key-123456");
	expect(sent?.body.stream).toBe(true);
	expect(sent?.body.model).toBe("fake-claude");
});

test("anthropic tool use streams its json input back", async () => {
	const p = provider({ baseUrl: fake.url });
	const elements = await readElements(
		completionResponse(modelOf(p, "fake-claude"), {
			claudeChat: {
				maxTokens: 64,
				messages: [
					{
						role: "USER",
						content: [{ type: "text", text: { text: "title" } }],
					},
				],
				tools: [
					{
						type: "custom",
						custom: {
							name: "create-chat-title",
							description: "",
							inputSchema: { type: "object" },
						},
					},
				],
				toolChoice: {
					type: "tool",
					tool: { name: "create-chat-title", disableParallelToolUse: false },
				},
			},
		}),
	);
	const start = elements.find(
		(e) => e.success?.claudeChat?.type === "contentBlockStart",
	)?.success.claudeChat.contentBlockStart;
	expect(start).toEqual({
		type: "toolUse",
		toolUse: { id: "toolu_1", name: "create-chat-title" },
	});
	const partial = elements
		.filter(
			(e) =>
				e.success?.claudeChat?.contentBlockDelta?.type === "inputJsonDelta",
		)
		.map(
			(e) => e.success.claudeChat.contentBlockDelta.inputJsonDelta.partialJson,
		)
		.join("");
	expect(JSON.parse(partial)).toEqual({ title: "Fake title" });
});

test("openai completion streams gpt chunks with a bearer key", async () => {
	const p = provider({
		type: "openai-compatible",
		baseUrl: `${fake.url}/v1`,
		apiKey: "sk-openai-key-9999",
	});
	const elements = await readElements(
		completionResponse(modelOf(p, "fake-gpt"), {
			gptChat: { messages: [{ role: "user", content: "hello" }] },
		}),
	);
	const text = elements
		.map(
			(e) =>
				e.success?.gptChat?.chunkChoices?.choices?.[0]?.message?.content ?? "",
		)
		.join("");
	expect(text).toBe("Fake gpt says: hello");
	expect(elements.at(-1)?.success.gptChat.type).toBe("completionUsage");
	expect(fake.seen.at(-1)?.auth).toBe("Bearer sk-openai-key-9999");
});

test("a failing provider becomes a failure element without leaking the key", async () => {
	const p = provider({
		type: "openai-compatible",
		baseUrl: `${fake.url}/missing`,
		apiKey: "sk-leak-check-0000",
	});
	const response = completionResponse(modelOf(p, "fake-gpt"), {
		gptChat: { messages: [] },
	});
	const text = await response.text();
	const elements = JSON.parse(text) as any[];
	expect(elements).toHaveLength(1);
	expect(elements[0].type).toBe("failure");
	expect(elements[0].failure.serializableError.message).toContain("404");
	expect(text).not.toContain("sk-leak-check-0000");
});

test("provider views never include the key and hints keep only the edges", () => {
	const p = provider({
		apiKey: "sk-live-abcdef1234",
		keyHint: keyHintOf("sk-live-abcdef1234"),
	});
	const json = JSON.stringify(providerView(p));
	expect(json).not.toContain("sk-live-abcdef1234");
	expect(json).toContain("sk-…1234");
	expect(keyHintOf("env:OPENAI_API_KEY")).toBe("env:OPENAI_API_KEY");
});

test("env key references resolve from the process environment", () => {
	process.env.FOSSANTIR_TEST_LLM_KEY = "from-env";
	expect(resolveKey(provider({ apiKey: "env:FOSSANTIR_TEST_LLM_KEY" }))).toBe(
		"from-env",
	);
	expect(resolveKey(provider({ apiKey: null }))).toBeNull();
});

const genericChat = {
	type: "genericChat",
	genericChat: {
		messages: [
			{ role: "SYSTEM", content: "be brief" },
			{ role: "USER", content: "ping" },
		],
		temperature: 0.5,
		maxTokens: 20,
	},
};

test("generic chat maps to the provider shapes with system and limits", () => {
	const claude = nativeRequest(modelOf(provider({}), "fake-claude"), genericChat);
	expect(claude).toEqual({
		temperature: 0.5,
		maxTokens: 20,
		system: "be brief",
		messages: [
			{ role: "USER", content: [{ type: "text", text: { text: "ping" } }] },
		],
	});
	const gpt = nativeRequest(
		modelOf(provider({ type: "openai-compatible" }), "fake-gpt"),
		genericChat,
	);
	expect(gpt.messages).toEqual([
		{ role: "SYSTEM", content: "be brief" },
		{ role: "USER", content: "ping" },
	]);
	expect(openAiBody(gpt, "fake-gpt").temperature).toBe(0.5);
});

test("generic vision maps images for both provider types", () => {
	const request = {
		type: "genericVision",
		genericVision: {
			temperature: 1,
			max_tokens: 30,
			messages: [
				{
					role: "USER",
					contents: [
						{ type: "text", text: "look" },
						{
							type: "genericMedia",
							genericMedia: { mimeType: "IMAGE_JPEG", content: "AAAA" },
						},
					],
				},
			],
		},
	};
	const claude = anthropicBody(
		nativeRequest(modelOf(provider({}), "fake-claude"), request),
		"fake-claude",
	);
	expect(claude.messages[0].content).toEqual([
		{ type: "text", text: "look" },
		{
			type: "image",
			source: { type: "base64", media_type: "image/jpeg", data: "AAAA" },
		},
	]);
	expect(claude.max_tokens).toBe(30);
	const gpt = openAiBody(
		nativeRequest(
			modelOf(provider({ type: "openai-compatible" }), "fake-gpt"),
			request,
		),
		"fake-gpt",
	);
	expect(gpt.messages[0].content).toEqual([
		{ type: "text", text: "look" },
		{ type: "image_url", image_url: { url: "data:image/jpeg;base64,AAAA" } },
	]);
	expect(gpt.max_tokens).toBe(30);
});

test("a request type the model does not speak is rejected", () => {
	expect(() =>
		nativeRequest(modelOf(provider({}), "fake-claude"), {
			type: "gptChat",
			gptChat: {},
		}),
	).toThrow(UnsupportedRequest);
});

test("stream completion returns the first provider token", async () => {
	const p = provider({ baseUrl: fake.url });
	const response = await streamText(modelOf(p, "fake-claude"), genericChat);
	expect(response.headers.get("content-type")).toBe("application/octet-stream");
	expect(await response.text()).toBe("Fake claude says: ping");
});

test("create completion answers in the request union shape", async () => {
	const p = provider({ baseUrl: fake.url });
	expect(await createCompletion(modelOf(p, "fake-claude"), genericChat)).toEqual(
		{
			type: "genericChat",
			genericChat: { completion: "Fake claude says: ping" },
		},
	);
	expect(
		await createCompletion(modelOf(p, "fake-claude"), {
			type: "claudeChat",
			claudeChat: {
				maxTokens: 8,
				messages: [
					{ role: "USER", content: [{ type: "text", text: { text: "hi" } }] },
				],
			},
		}),
	).toEqual({
		type: "claudeChat",
		claudeChat: {
			role: "ASSISTANT",
			content: [{ type: "text", text: { text: "Fake claude says: hi" } }],
		},
	});
	const gpt = provider({
		type: "openai-compatible",
		baseUrl: `${fake.url}/v1`,
	});
	expect(
		await createCompletion(modelOf(gpt, "fake-gpt"), {
			type: "generic",
			generic: { prompt: "yo", maxTokens: 5, temperature: 0 },
		}),
	).toEqual({ type: "generic", generic: { completion: "Fake gpt says: yo" } });
});

test("anthropicBody sends tool results with string contents", () => {
	const body = anthropicBody(
		{
			claudeChat: {
				messages: [
					{
						role: "USER",
						content: [
							{
								type: "toolResult",
								toolResult: {
									toolUseId: "t1",
									content: "answer 45",
									isError: false,
								},
							},
							{
								type: "toolResult",
								toolResult: {
									toolUseId: "t2",
									content: [{ type: "text", text: { text: "boom" } }],
									isError: true,
								},
							},
						],
					},
				],
			},
		},
		"m",
	);
	expect(body.messages[0].content).toEqual([
		{ type: "tool_result", tool_use_id: "t1", content: "answer 45" },
		{
			type: "tool_result",
			tool_use_id: "t2",
			content: [{ type: "text", text: "boom" }],
			is_error: true,
		},
	]);
});

test("language model calls account token usage and enforce rate limits", async () => {
	await resetLlmUsage();
	resetRateLimits();
	setRateLimitOverride("llm", { limit: 2, windowMs: 60_000 });
	try {
		const p = provider({ id: "acct-provider", baseUrl: fake.url });
		const model = modelOf(p, "fake-claude");
		const first = await readElements(
			completionResponse(model, {
				claudeChat: {
					maxTokens: 64,
					messages: [
						{
							role: "USER",
							content: [{ type: "text", text: { text: "one" } }],
						},
					],
				},
			}),
		);
		expect(first.some((e) => e.type === "success")).toBe(true);
		const second = await readElements(
			completionResponse(model, {
				claudeChat: {
					maxTokens: 64,
					messages: [
						{
							role: "USER",
							content: [{ type: "text", text: { text: "two" } }],
						},
					],
				},
			}),
		);
		expect(second.some((e) => e.type === "success")).toBe(true);
		const summary = getLlmUsageSummary();
		expect(summary.byProvider["acct-provider"]?.requests).toBe(2);
		expect(summary.byProvider["acct-provider"]?.inputTokens).toBeGreaterThan(0);
		expect(summary.byProvider["acct-provider"]?.outputTokens).toBeGreaterThan(
			0,
		);

		const third = await readElements(
			completionResponse(model, {
				claudeChat: {
					maxTokens: 64,
					messages: [
						{
							role: "USER",
							content: [{ type: "text", text: { text: "three" } }],
						},
					],
				},
			}),
		);
		expect(third[0]?.type).toBe("failure");
		expect(third[0]?.failure?.serializableError?.message).toContain(
			"rate limit exceeded",
		);
	} finally {
		resetRateLimits();
	}
});

test("/fossantir/api/data enforces per-caller rate limits", async () => {
	resetRateLimits();
	setRateLimitOverride("data", { limit: 2, windowMs: 60_000 });
	try {
		const call = async () =>
			fossantirData.handle({
				req: new Request("http://localhost/fossantir/api/data/datasets"),
				url: new URL("http://localhost/fossantir/api/data/datasets"),
				path: "/fossantir/api/data/datasets",
				method: "GET",
				body: async () => ({}),
			});
		expect((await call())?.status).toBe(200);
		expect((await call())?.status).toBe(200);
		const blocked = await call();
		expect(blocked?.status).toBe(429);
		expect(blocked?.headers.get("retry-after")).toBeTruthy();
	} finally {
		resetRateLimits();
	}
});

test("postgres write and external provider endpoints enforce rate limits", async () => {
	resetRateLimits();
	setRateLimitOverride("pgWrite", { limit: 1, windowMs: 60_000 });
	setRateLimitOverride("external", { limit: 1, windowMs: 60_000 });
	try {
		const writeCall = async () =>
			fossantirAdmin.handle({
				req: new Request("http://localhost/fossantir/api/admin/groups", {
					method: "POST",
				}),
				url: new URL("http://localhost/fossantir/api/admin/groups"),
				path: "/fossantir/api/admin/groups",
				method: "POST",
				body: async () => ({ name: "" }),
			});
		expect((await writeCall())?.status).toBe(400);
		expect((await writeCall())?.status).toBe(429);

		const extCall = async () =>
			connectorsSvc.handle({
				req: new Request(
					"http://localhost/fossantir/api/connectors/missing/sync",
					{ method: "POST" },
				),
				url: new URL("http://localhost/fossantir/api/connectors/missing/sync"),
				path: "/fossantir/api/connectors/missing/sync",
				method: "POST",
				body: async () => ({}),
			});
		expect((await extCall())?.status).toBe(404);
		expect((await extCall())?.status).toBe(429);

		setRateLimitOverride("external", { limit: 2, windowMs: 60_000 });
		const tileCall = async () =>
			googleTiles.handle({
				req: new Request(
					"http://localhost/fossantir/tiles/google/satellite/attribution",
				),
				url: new URL(
					"http://localhost/fossantir/tiles/google/satellite/attribution",
				),
				path: "/fossantir/tiles/google/satellite/attribution",
				method: "GET",
				body: async () => ({}),
			});
		expect((await tileCall())?.status).toBe(200);
		expect((await tileCall())?.status).toBe(429);
	} finally {
		resetRateLimits();
	}
});

test("a plain text reply to a forced anthropic tool becomes that tool call", async () => {
	const p = provider({ baseUrl: fake.url });
	const elements = await readElements(
		completionResponse(modelOf(p, "fake-claude-plain"), {
			claudeChat: {
				maxTokens: 64,
				messages: [
					{ role: "USER", content: [{ type: "text", text: { text: "Sales" } }] },
				],
				tools: [
					{
						type: "custom",
						custom: {
							name: "create-chat-title",
							description: "",
							inputSchema: {
								type: "object",
								properties: { title: { type: "string" } },
								required: ["title"],
							},
						},
					},
				],
				toolChoice: { type: "tool", tool: { name: "create-chat-title" } },
			},
		}),
	);
	const events = elements.map((e) => e.success?.claudeChat).filter(Boolean);
	expect(events.some((e) => e.contentBlockStart?.type === "text")).toBe(false);
	const start = events.find((e) => e.contentBlockStart?.type === "toolUse");
	expect(start.contentBlockStart.toolUse.name).toBe("create-chat-title");
	const partial = events
		.filter((e) => e.contentBlockDelta?.type === "inputJsonDelta")
		.map((e) => e.contentBlockDelta.inputJsonDelta.partialJson)
		.join("");
	expect(JSON.parse(partial)).toEqual({ title: "Fake claude says: Sales" });
	const delta = events.filter((e) => e.type === "messageDelta");
	expect(delta.at(-1).messageDelta.delta.stopReason).toBe("tool_use");
	expect(events.at(-1).type).toBe("messageStop");
});

test("a plain text reply to a forced openai tool becomes that tool call", async () => {
	const p = provider({
		type: "openai-compatible",
		baseUrl: `${fake.url}/v1`,
		apiKey: "sk-openai-key-9999",
	});
	const elements = await readElements(
		completionResponse(modelOf(p, "fake-gpt-plain"), {
			gptChat: {
				messages: [{ role: "user", content: "Sales" }],
				tools: [
					{
						type: "function",
						function: {
							name: "create-chat-title",
							parameters: {
								type: "object",
								properties: { chatTitle: { type: "string" } },
							},
						},
					},
				],
				tool_choice: {
					type: "specific",
					specific: { type: "function", function: { name: "create-chat-title" } },
				},
			},
		}),
	);
	const messages = elements
		.map((e) => e.success?.gptChat?.chunkChoices?.choices?.[0]?.message)
		.filter(Boolean);
	expect(messages.some((m) => m.content)).toBe(false);
	const call = messages.find((m) => m.tool_calls).tool_calls[0].toolCall;
	expect(call.function.name).toBe("create-chat-title");
	expect(JSON.parse(call.function.arguments)).toEqual({
		chatTitle: "Fake gpt says: Sales",
	});
	expect(elements.at(-1)?.success.gptChat.type).toBe("completionUsage");
});
