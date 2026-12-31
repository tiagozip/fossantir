import { currentUser } from "./current-user";
import { echoEvents } from "./llm-echo";
import { type CatalogModel, resolveKey } from "./llm-providers";
import { recordLlmUsage } from "./llm-usage";
import { consumeRateLimit } from "./rate-limit";

type Json = Record<string, any>;
type Chunk = { type: string; [key: string]: unknown };
type Kind = "claudeChat" | "gptChat";

export class UnsupportedRequest extends Error {
	constructor(type: string, providerType: string) {
		super(`${providerType} models do not support ${type} requests`);
		this.name = "UnsupportedRequest";
	}
}

export const kindOf = (model: CatalogModel): Kind =>
	model.provider.type === "anthropic" ? "claudeChat" : "gptChat";

const chunk = (type: string, value: unknown): Chunk => ({
	type,
	[type]: value,
});

const MEDIA_TYPES: Record<string, string> = {
	IMAGE_JPEG: "image/jpeg",
	IMAGE_PNG: "image/png",
	IMAGE_GIF: "image/gif",
	IMAGE_WEBP: "image/webp",
};

const mediaType = (value: unknown) =>
	MEDIA_TYPES[String(value)] ?? String(value ?? "application/octet-stream");

const cacheControl = (value: Json | undefined) =>
	value ? { cache_control: { type: "ephemeral" } } : {};

const base64Source = (source: Json | undefined, fallbackType: string) => {
	const data = source?.base64 ?? source;
	if (typeof data?.data !== "string")
		throw new Error("only base64 media can be sent to anthropic");
	return {
		type: "base64",
		media_type: data.mediaType ? mediaType(data.mediaType) : fallbackType,
		data: data.data,
	};
};

const toolResultContent = (content: unknown): unknown => {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.map((part: Json) =>
		typeof part === "string" ? { type: "text", text: part } : anthropicBlock(part),
	);
};

const anthropicBlock = (block: Json): Json => {
	if (block.type === "text")
		return {
			type: "text",
			text: block.text?.text ?? "",
			...cacheControl(block.text?.cacheControl),
		};
	if (block.type === "thinking")
		return {
			type: "thinking",
			thinking: block.thinking?.thinking ?? "",
			signature: block.thinking?.signature ?? "",
		};
	if (block.type === "toolUse")
		return {
			type: "tool_use",
			id: block.toolUse.id,
			name: block.toolUse.name,
			input: block.toolUse.input ?? {},
			...cacheControl(block.toolUse.cacheControl),
		};
	if (block.type === "toolResult")
		return {
			type: "tool_result",
			tool_use_id: block.toolResult.toolUseId,
			content: toolResultContent(block.toolResult.content),
			...(block.toolResult.isError ? { is_error: true } : {}),
			...cacheControl(block.toolResult.cacheControl),
		};
	if (block.type === "image")
		return {
			type: "image",
			source: base64Source(block.image?.source, "image/png"),
			...cacheControl(block.image?.cacheControl),
		};
	if (block.type === "document")
		return {
			type: "document",
			source: base64Source(block.document?.source, "application/pdf"),
			...(block.document?.title ? { title: block.document.title } : {}),
			...cacheControl(block.document?.cacheControl),
		};
	throw new Error(`unsupported content block for anthropic: ${block.type}`);
};

const anthropicTool = (tool: Json): Json => {
	if (tool.type !== "custom")
		throw new Error(`unsupported tool type for anthropic: ${tool.type}`);
	return {
		name: tool.custom.name,
		description: tool.custom.description,
		input_schema: tool.custom.inputSchema,
	};
};

const parallel = (value: Json | undefined) =>
	typeof value?.disableParallelToolUse === "boolean"
		? { disable_parallel_tool_use: value.disableParallelToolUse }
		: {};

const anthropicToolChoice = (choice: Json): Json | undefined => {
	if (choice.type === "tool")
		return {
			type: "tool",
			name: choice.tool.name,
			...parallel(choice.tool),
		};
	if (choice.type === "toolChoiceNone" || choice.type === "none")
		return { type: "none" };
	if (choice.type === "auto" || choice.type === "any")
		return { type: choice.type, ...parallel(choice[choice.type]) };
	return undefined;
};

const anthropicThinking = (
	thinking: Json | undefined,
): { thinking?: Json; budget: number } => {
	if (thinking?.type === "enabled") {
		const budget = Number(thinking.enabled?.budgetTokens ?? 0);
		return {
			thinking: { type: "enabled", budget_tokens: budget },
			budget,
		};
	}
	if (thinking?.type === "adaptive")
		return { thinking: { type: "adaptive" }, budget: 0 };
	return { budget: 0 };
};

export const anthropicBody = (request: Json, modelId: string) => {
	const claude = request.claudeChat ?? request;
	const toolChoice = claude.toolChoice
		? anthropicToolChoice(claude.toolChoice)
		: undefined;
	const { thinking, budget } = anthropicThinking(claude.thinking);
	const effort = claude.outputConfig?.effort;
	const maxTokens = Math.max(claude.maxTokens ?? 1024, budget ? budget + 1 : 0);
	return {
		model: modelId,
		max_tokens: maxTokens,
		...(typeof claude.temperature === "number"
			? { temperature: claude.temperature }
			: {}),
		...(claude.system ? { system: claude.system } : {}),
		messages: (claude.messages ?? []).map((message: Json) => ({
			role: String(message.role).toLowerCase(),
			content: (message.content ?? []).map(anthropicBlock),
		})),
		...(claude.tools?.length ? { tools: claude.tools.map(anthropicTool) } : {}),
		...(toolChoice ? { tool_choice: toolChoice } : {}),
		...(thinking ? { thinking } : {}),
		...(thinking && effort
			? { output_config: { effort: String(effort).toLowerCase() } }
			: {}),
		stream: true,
	};
};

const openAiPart = (part: Json) => {
	if (typeof part === "string") return { type: "text", text: part };
	if (part.text !== undefined)
		return { type: "text", text: part.text?.text ?? part.text };
	if (part.image?.imageUrl)
		return { type: "image_url", image_url: { url: part.image.imageUrl } };
	if (part.genericMedia)
		return {
			type: "image_url",
			image_url: {
				url: `data:${mediaType(part.genericMedia.mimeType)};base64,${part.genericMedia.content}`,
			},
		};
	throw new Error("unsupported content part for openai");
};

const openAiContent = (content: unknown) => {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const parts = content.map(openAiPart);
	if (parts.every((part) => part.type === "text"))
		return parts.map((part) => part.text).join("");
	return parts;
};

const openAiToolCall = (call: Json) => ({
	id: call.id,
	type: "function",
	function: {
		name: call.toolCall?.function?.name ?? call.function?.name,
		arguments: call.toolCall?.function?.arguments ?? call.function?.arguments ?? "",
	},
});

const openAiMessage = (message: Json) => {
	const role = String(message.role).toLowerCase();
	const calls: Json[] = message.toolCalls ?? message.tool_calls ?? [];
	const content = openAiContent(message.contents ?? message.content);
	if (role === "tool")
		return {
			role,
			tool_call_id: message.toolCallId ?? message.tool_call_id,
			content: Array.isArray(content)
				? content
						.filter((part: Json) => part.type === "text")
						.map((part: Json) => part.text)
						.join("\n")
				: content,
		};
	if (calls.length)
		return {
			role,
			content: content === "" ? null : content,
			tool_calls: calls.map(openAiToolCall),
		};
	return { role, content };
};

const openAiMessages = (messages: Json[]) => {
	const out: Json[] = [];
	for (const message of messages.map(openAiMessage)) {
		const last = out.at(-1);
		if (
			message.role === "tool" &&
			last?.role === "tool" &&
			last.tool_call_id === message.tool_call_id
		) {
			last.content = [last.content, message.content]
				.filter((part) => part)
				.join("\n");
			continue;
		}
		if (
			message.tool_calls &&
			last?.role === "assistant" &&
			last.tool_calls &&
			message.content == null
		) {
			last.tool_calls.push(...message.tool_calls);
			continue;
		}
		if (
			message.tool_calls &&
			last?.role === "assistant" &&
			!last.tool_calls &&
			message.content == null
		) {
			last.tool_calls = message.tool_calls;
			continue;
		}
		out.push(message);
	}
	return out;
};

const openAiToolChoice = (choice: Json | undefined) => {
	if (!choice) return undefined;
	if (choice.type === "specific")
		return {
			type: "function",
			function: { name: choice.specific.function.name },
		};
	if (choice.type === "auto") return "auto";
	if (choice.type === "none") return "none";
	if (choice.type === "required" || choice.type === "any") return "required";
	return undefined;
};

export const openAiBody = (request: Json, modelId: string) => {
	const gpt = request.gptChat ?? request.gptChatWithVision ?? request;
	const toolChoice = openAiToolChoice(gpt.tool_choice);
	const maxTokens = gpt.maxTokens ?? gpt.max_tokens;
	return {
		model: modelId,
		messages: openAiMessages(gpt.messages ?? []),
		...(typeof gpt.temperature === "number" ? { temperature: gpt.temperature } : {}),
		...(typeof maxTokens === "number" ? { max_tokens: maxTokens } : {}),
		...(gpt.tools?.length ? { tools: gpt.tools } : {}),
		...(toolChoice ? { tool_choice: toolChoice } : {}),
		stream: true,
		stream_options: { include_usage: true },
	};
};

export const anthropicChunks = (
	event: Json,
	state: { inputTokens: number; outputTokens?: number },
): Chunk[] => {
	if (event.type === "message_start") {
		state.inputTokens = event.message?.usage?.input_tokens ?? 0;
		return [chunk("messageStart", { stopReason: null, stopDetails: null })];
	}
	if (event.type === "content_block_start") {
		const block = event.content_block;
		if (block.type === "text")
			return [
				chunk("contentBlockStart", {
					type: "text",
					text: { text: block.text ?? "" },
				}),
			];
		if (block.type === "tool_use")
			return [
				chunk("contentBlockStart", {
					type: "toolUse",
					toolUse: { id: block.id, name: block.name },
				}),
			];
		if (block.type === "thinking")
			return [
				chunk("contentBlockStart", {
					type: "thinking",
					thinking: { thinking: block.thinking ?? "", signature: "" },
				}),
			];
		return [];
	}
	if (event.type === "content_block_delta") {
		const delta = event.delta;
		if (delta.type === "text_delta")
			return [
				chunk("contentBlockDelta", {
					type: "textDelta",
					textDelta: { text: delta.text },
				}),
			];
		if (delta.type === "input_json_delta")
			return [
				chunk("contentBlockDelta", {
					type: "inputJsonDelta",
					inputJsonDelta: { partialJson: delta.partial_json },
				}),
			];
		if (delta.type === "thinking_delta")
			return [
				chunk("contentBlockDelta", {
					type: "thinkingDelta",
					thinkingDelta: { thinking: delta.thinking },
				}),
			];
		if (delta.type === "signature_delta")
			return [
				chunk("contentBlockDelta", {
					type: "signatureDelta",
					signatureDelta: { signature: delta.signature },
				}),
			];
		return [];
	}
	if (event.type === "content_block_stop")
		return [chunk("contentBlockStop", {})];
	if (event.type === "message_delta") {
		state.outputTokens = event.usage?.output_tokens ?? 0;
		return [
			chunk("tokenUsage", {
				promptTokens: state.inputTokens,
				completionTokens: state.outputTokens,
			}),
			chunk("messageDelta", {
				delta: {
					stopReason: event.delta?.stop_reason ?? null,
					stopDetails: null,
				},
			}),
		];
	}
	if (event.type === "message_stop") return [chunk("messageStop", {})];
	return [];
};

export const openAiChunks = (
	event: Json,
	state?: { inputTokens: number; outputTokens: number },
): Chunk[] => {
	const out: Chunk[] = [];
	const delta = event.choices?.[0]?.delta;
	if (delta) {
		const message: Json = {};
		if (delta.content != null) message.content = delta.content;
		if (delta.reasoning_content != null)
			message.reasoning_content = delta.reasoning_content;
		if (delta.tool_calls?.length)
			message.tool_calls = delta.tool_calls.map((call: Json) => ({
				toolCall: {
					id: call.id,
					function: {
						name: call.function?.name,
						arguments: call.function?.arguments ?? "",
					},
				},
			}));
		if (Object.keys(message).length)
			out.push(chunk("chunkChoices", { choices: [{ message }] }));
	}
	if (event.usage) {
		if (state) {
			state.inputTokens = Number(event.usage.prompt_tokens ?? 0);
			state.outputTokens = Number(event.usage.completion_tokens ?? 0);
		}
		out.push(
			chunk("completionUsage", {
				usage: {
					prompt_tokens: event.usage.prompt_tokens,
					completion_tokens: event.usage.completion_tokens,
					prompt_tokens_details: {
						cached_tokens:
							event.usage.prompt_tokens_details?.cached_tokens ?? 0,
					},
				},
			}),
		);
	}
	return out;
};

export async function* sseData(body: ReadableStream<Uint8Array>) {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";
	for (;;) {
		const { value, done } = await reader.read();
		if (done) break;
		buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
		let end = buffer.indexOf("\n\n");
		while (end !== -1) {
			const data = buffer
				.slice(0, end)
				.split("\n")
				.filter((line) => line.startsWith("data:"))
				.map((line) => line.slice(5).trimStart())
				.join("\n");
			buffer = buffer.slice(end + 2);
			if (data && data !== "[DONE]") yield data;
			end = buffer.indexOf("\n\n");
		}
	}
}

const upstreamError = async (response: Response) => {
	const text = (await response.text().catch(() => "")).slice(0, 300);
	return new Error(
		`${response.status} from provider${text ? `: ${text}` : ""}`,
	);
};

const ensureLlmQuota = (userId: string) => {
	const decision = consumeRateLimit("llm", `user:${userId}`);
	if (!decision.allowed)
		throw new Error(
			`rate limit exceeded for language model calls (retry after ${decision.retryAfterSeconds}s)`,
		);
};

const forcedArguments = (schema: Json | undefined, text: string) => {
	const trimmed = text.trim();
	if (trimmed.startsWith("{")) {
		try {
			const parsed = JSON.parse(trimmed);
			if (parsed && typeof parsed === "object") return JSON.stringify(parsed);
		} catch {}
	}
	const properties: Json = schema?.properties ?? {};
	const strings = Object.keys(properties).filter(
		(key) => properties[key]?.type === "string",
	);
	const key =
		strings.find((name) => schema?.required?.includes(name)) ??
		strings[0] ??
		"title";
	const value = trimmed
		.split("\n")[0]
		.replace(/^(title|name)\s*:\s*/i, "")
		.replace(/^["'`*]+|["'`*.]+$/g, "")
		.trim();
	return JSON.stringify({ [key]: value });
};

const syntheticId = (prefix: string) =>
	`${prefix}${crypto.randomUUID().replace(/-/g, "")}`;

export async function* forceAnthropicToolUse(
	request: Json,
	chunks: AsyncIterable<Chunk>,
): AsyncGenerator<Chunk> {
	const claude = request.claudeChat ?? request;
	const name =
		claude.toolChoice?.type === "tool" ? claude.toolChoice.tool?.name : undefined;
	if (!name) {
		yield* chunks;
		return;
	}
	const schema = claude.tools?.find((tool: Json) => tool.custom?.name === name)
		?.custom?.inputSchema;
	let text = "";
	let sawTool = false;
	let inText = false;
	for await (const item of chunks) {
		const event = item as Json;
		const start = event?.type === "contentBlockStart" ? event.contentBlockStart : undefined;
		if (sawTool || start?.type === "toolUse") {
			sawTool = true;
			yield item;
			continue;
		}
		if (start?.type === "text") {
			inText = true;
			text += start.text?.text ?? "";
			continue;
		}
		if (inText && event?.type === "contentBlockDelta") {
			text += event.contentBlockDelta?.textDelta?.text ?? "";
			continue;
		}
		if (inText && event?.type === "contentBlockStop") {
			inText = false;
			continue;
		}
		if (event?.type !== "messageDelta" || !text.trim()) {
			yield item;
			continue;
		}
		sawTool = true;
		yield chunk("contentBlockStart", {
			type: "toolUse",
			toolUse: { id: syntheticId("toolu_"), name },
		});
		yield chunk("contentBlockDelta", {
			type: "inputJsonDelta",
			inputJsonDelta: { partialJson: forcedArguments(schema, text) },
		});
		yield chunk("contentBlockStop", {});
		yield chunk("messageDelta", {
			delta: { stopReason: "tool_use", stopDetails: null },
		});
	}
}

export async function* forceOpenAiToolCall(
	request: Json,
	chunks: AsyncIterable<Chunk>,
): AsyncGenerator<Chunk> {
	const gpt = request.gptChat ?? request.gptChatWithVision ?? request;
	const name =
		gpt.tool_choice?.type === "specific"
			? gpt.tool_choice.specific?.function?.name
			: undefined;
	if (!name) {
		yield* chunks;
		return;
	}
	const schema = gpt.tools?.find((tool: Json) => tool.function?.name === name)
		?.function?.parameters;
	let text = "";
	let sawTool = false;
	const held: Chunk[] = [];
	for await (const item of chunks) {
		const message = (item as Json).chunkChoices?.choices?.[0]?.message;
		if (!sawTool && message?.tool_calls) {
			sawTool = true;
			yield* held.splice(0);
		}
		if (sawTool) {
			yield item;
			continue;
		}
		if (message) {
			text += message.content ?? "";
			continue;
		}
		held.push(item);
	}
	if (!sawTool && text.trim())
		yield chunk("chunkChoices", {
			choices: [
				{
					message: {
						tool_calls: [
							{
								toolCall: {
									id: syntheticId("call_"),
									function: { name, arguments: forcedArguments(schema, text) },
								},
							},
						],
					},
				},
			],
		});
	yield* held;
}

async function* anthropicStream(
	model: CatalogModel,
	request: Json,
): AsyncGenerator<Chunk> {
	const userId = currentUser().id || "anonymous";
	ensureLlmQuota(userId);
	const key = resolveKey(model.provider);
	const state = { inputTokens: 0, outputTokens: 0 };
	let status: "ok" | "error" = "ok";
	let errorMessage: string | undefined;
	try {
		const response = await fetch(
			`${model.provider.baseUrl.replace(/\/+$/, "")}/v1/messages`,
			{
				method: "POST",
				headers: {
					"content-type": "application/json",
					"anthropic-version": "2023-06-01",
					...(key ? { "x-api-key": key } : {}),
				},
				body: JSON.stringify(anthropicBody(request, model.modelId)),
			},
		);
		if (!response.ok || !response.body) throw await upstreamError(response);
		for await (const data of sseData(response.body))
			yield* anthropicChunks(JSON.parse(data), state);
	} catch (error) {
		status = "error";
		errorMessage = error instanceof Error ? error.message : String(error);
		throw error;
	} finally {
		await recordLlmUsage({
			userId,
			providerId: model.provider.id,
			modelApiName: model.apiName,
			modelId: model.modelId,
			inputTokens: state.inputTokens,
			outputTokens: state.outputTokens,
			status,
			error: errorMessage,
		});
	}
}

async function* openAiStream(
	model: CatalogModel,
	request: Json,
): AsyncGenerator<Chunk> {
	const userId = currentUser().id || "anonymous";
	ensureLlmQuota(userId);
	const key = resolveKey(model.provider);
	const state = { inputTokens: 0, outputTokens: 0 };
	let status: "ok" | "error" = "ok";
	let errorMessage: string | undefined;
	try {
		if (model.provider.type === "echo") {
			for (const event of echoEvents(openAiBody(request, model.modelId)))
				yield* openAiChunks(event, state);
			return;
		}
		const response = await fetch(
			`${model.provider.baseUrl.replace(/\/+$/, "")}/chat/completions`,
			{
				method: "POST",
				headers: {
					"content-type": "application/json",
					...(key ? { authorization: `Bearer ${key}` } : {}),
				},
				body: JSON.stringify(openAiBody(request, model.modelId)),
			},
		);
		if (!response.ok || !response.body) throw await upstreamError(response);
		for await (const data of sseData(response.body))
			yield* openAiChunks(JSON.parse(data), state);
	} catch (error) {
		status = "error";
		errorMessage = error instanceof Error ? error.message : String(error);
		throw error;
	} finally {
		await recordLlmUsage({
			userId,
			providerId: model.provider.id,
			modelApiName: model.apiName,
			modelId: model.modelId,
			inputTokens: state.inputTokens,
			outputTokens: state.outputTokens,
			status,
			error: errorMessage,
		});
	}
}

const textOf = (message: Json) => message.content ?? message.text ?? "";

const anthropicGenericBlock = (part: Json) => {
	if (typeof part === "string") return { type: "text", text: { text: part } };
	if (part.type === "text") return { type: "text", text: { text: part.text ?? "" } };
	if (part.type === "genericMedia")
		return {
			type: "image",
			image: {
				source: {
					base64: {
						mediaType: part.genericMedia.mimeType,
						data: part.genericMedia.content,
					},
				},
			},
		};
	throw new UnsupportedRequest(part.type ?? "unknown", "anthropic");
};

const genericMessages = (request: Json) => {
	const generic = request.genericChat ?? request.genericVision ?? request;
	let system: string | undefined;
	const messages = [];
	for (const message of generic.messages ?? []) {
		const role = String(message.role ?? "USER").toUpperCase();
		if (role === "SYSTEM") {
			system = textOf(message);
			continue;
		}
		const contents = message.contents ?? message.content;
		messages.push({
			role,
			content: Array.isArray(contents)
				? contents.map(anthropicGenericBlock)
				: [{ type: "text", text: { text: textOf(message) } }],
		});
	}
	return { system, messages };
};

export const nativeRequest = (model: CatalogModel, request: Json): Json => {
	if (request.claudeChat) {
		if (model.provider.type !== "anthropic")
			throw new UnsupportedRequest("claudeChat", model.provider.type);
		return request.claudeChat;
	}
	if (request.gptChat || request.gptChatWithVision) {
		if (model.provider.type === "anthropic")
			throw new UnsupportedRequest(
				request.gptChat ? "gptChat" : "gptChatWithVision",
				model.provider.type,
			);
		return request.gptChat ?? request.gptChatWithVision;
	}
	if (request.generic) {
		const generic = request.generic;
		return model.provider.type === "anthropic"
			? {
					maxTokens: generic.maxTokens,
					temperature: generic.temperature,
					messages: [
						{
							role: "USER",
							content: [{ type: "text", text: { text: generic.prompt ?? "" } }],
						},
					],
				}
			: {
					maxTokens: generic.maxTokens,
					temperature: generic.temperature,
					messages: [{ role: "USER", content: generic.prompt ?? "" }],
				};
	}
	if (request.genericChat || request.genericVision) {
		const generic = request.genericChat ?? request.genericVision;
		const { system, messages } = genericMessages(request);
		return model.provider.type === "anthropic"
			? {
					maxTokens: generic.maxTokens ?? generic.max_tokens,
					temperature: generic.temperature,
					...(system ? { system } : {}),
					messages,
				}
			: {
					maxTokens: generic.maxTokens ?? generic.max_tokens,
					temperature: generic.temperature,
					messages: [
						...(system ? [{ role: "SYSTEM", content: system }] : []),
						...(generic.messages ?? []).filter(
							(message: Json) => String(message.role ?? "").toUpperCase() !== "SYSTEM",
						),
					],
				};
	}
	throw new UnsupportedRequest(request.type ?? "unknown", model.provider.type);
};

async function* cannedChunks(kind: Kind, text: string) {
	if (kind === "claudeChat") {
		const state = { inputTokens: 0, outputTokens: 0 };
		for (const event of [
			{ type: "message_start", message: { usage: { input_tokens: 1 } } },
			{ type: "content_block_start", content_block: { type: "text", text: "" } },
			{ type: "content_block_delta", delta: { type: "text_delta", text } },
			{ type: "content_block_stop" },
			{
				type: "message_delta",
				delta: { stop_reason: "end_turn" },
				usage: { output_tokens: 1 },
			},
			{ type: "message_stop" },
		])
			yield* anthropicChunks(event, state);
		return;
	}
	yield* openAiChunks({ choices: [{ delta: { content: text } }] });
	yield* openAiChunks({
		choices: [],
		usage: { prompt_tokens: 1, completion_tokens: 1 },
	});
}

export const unconfiguredText =
	"This built-in model has no provider configured. Add a provider in Control Panel to get real completions.";

export const unconfiguredModel = (apiName: string, request: Json) =>
	({
		rid: "",
		apiName,
		modelId: apiName,
		displayName: apiName,
		provider: {
			id: "",
			name: "",
			type: request.claudeChat ? "anthropic" : "openai-compatible",
			baseUrl: "",
			apiKey: null,
			keyHint: null,
			models: [],
			createdAt: "",
			updatedAt: "",
		},
	}) satisfies CatalogModel;

export const completionChunks = (model: CatalogModel, request: Json) => {
	const native = nativeRequest(model, request);
	if (!model.provider.id) return cannedChunks(kindOf(model), unconfiguredText);
	if (model.provider.type === "anthropic")
		return forceAnthropicToolUse(native, anthropicStream(model, native));
	return forceOpenAiToolCall(native, openAiStream(model, native));
};

export const answerText = async (model: CatalogModel, question: string) => {
	const request =
		model.provider.type === "anthropic"
			? {
					claudeChat: {
						maxTokens: 1024,
						messages: [
							{
								role: "USER",
								content: [{ type: "text", text: { text: question } }],
							},
						],
					},
				}
			: { gptChat: { messages: [{ role: "USER", content: question }] } };
	let text = "";
	for await (const value of completionChunks(model, request)) {
		if (
			value.type === "contentBlockDelta" &&
			(value.contentBlockDelta as Json).textDelta
		)
			text += (value.contentBlockDelta as Json).textDelta.text;
		if (value.type === "chunkChoices")
			text += (value.chunkChoices as Json).choices?.[0]?.message?.content ?? "";
	}
	return text;
};

const element = (kind: Kind, value: Chunk) => ({
	type: "success",
	success: { type: kind, [kind]: value },
});

const failure = (message: string) => ({
	type: "failure",
	failure: {
		serializableError: {
			errorName: "Default:Internal",
			errorInstanceId: crypto.randomUUID(),
			message,
		},
	},
});

export const completionResponse = (model: CatalogModel, request: Json) => {
	const kind = kindOf(model);
	const encoder = new TextEncoder();
	const source = completionChunks(model, request);
	return new Response(
		new ReadableStream({
			async start(controller) {
				let first = true;
				const push = (item: unknown) => {
					controller.enqueue(
						encoder.encode(`${first ? "" : ","}${JSON.stringify(item)}`),
					);
					first = false;
				};
				controller.enqueue(encoder.encode("["));
				try {
					for await (const value of source) push(element(kind, value));
				} catch (error) {
					const message =
						error instanceof Error ? error.message : String(error);
					console.error(`[llm] ${model.apiName} completion failed: ${message}`);
					push(failure(message));
				}
				controller.enqueue(encoder.encode("]"));
				controller.close();
			},
		}),
		{ headers: { "content-type": "application/octet-stream" } },
	);
};

async function* textDeltas(source: AsyncGenerator<Chunk>) {
	for await (const value of source) {
		if (
			value.type === "contentBlockDelta" &&
			(value.contentBlockDelta as Json).textDelta
		)
			yield (value.contentBlockDelta as Json).textDelta.text;
		if (value.type === "chunkChoices")
			yield (value.chunkChoices as Json).choices?.[0]?.message?.content ?? "";
	}
}

export const streamText = async (model: CatalogModel, request: Json) => {
	const deltas = textDeltas(completionChunks(model, request));
	let pending = await deltas.next();
	const encoder = new TextEncoder();
	return new Response(
		new ReadableStream({
			async pull(controller) {
				if (pending.done) {
					controller.close();
					return;
				}
				controller.enqueue(encoder.encode(pending.value));
				pending = await deltas.next();
			},
			cancel: () => void deltas.return(undefined),
		}),
		{ headers: { "content-type": "application/octet-stream" } },
	);
};

export const createCompletion = async (model: CatalogModel, request: Json) => {
	let text = "";
	for await (const value of textDeltas(completionChunks(model, request)))
		text += value;
	if (request.claudeChat)
		return {
			type: "claudeChat",
			claudeChat: {
				role: "ASSISTANT",
				content: [{ type: "text", text: { text } }],
			},
		};
	if (request.gptChat || request.gptChatWithVision)
		return {
			type: "gptChat",
			gptChat: {
				choices: [{ message: { role: "ASSISTANT", content: text } }],
			},
		};
	const type = request.type ?? Object.keys(request)[0] ?? "genericChat";
	return { type, [type]: { completion: text } };
};

export const completionSyncResponse = async (
	model: CatalogModel,
	request: Json,
) =>
	new Response(JSON.stringify(await createCompletion(model, request)), {
		headers: { "content-type": "application/json" },
	});
