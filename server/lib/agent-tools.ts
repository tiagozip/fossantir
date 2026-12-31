import { join } from "node:path";
import { completionChunks } from "./llm-completion";
import type { CatalogModel } from "./llm-providers";
import actionsService from "../services/actions";
import { executeSqlQuery } from "../services/foundry-sql-server";
import functionExecutor from "../services/function-executor";
import { pageObjectSet } from "../services/object-set-service";
import type { Service } from "../router";

type Json = Record<string, any>;

export type ToolCall = { id: string; name: string; args: string };
export type ToolOutcome = { id: string; content: string; isError: boolean };
export type Turn = {
	role: "user" | "assistant";
	text: string;
	calls: ToolCall[];
	results: ToolOutcome[];
};
export type ToolDefinition = {
	name: string;
	description: string;
	schema: Json;
	run: (input: Json) => Promise<unknown>;
};

export const MAX_TOOL_OUTPUT = 8000;
const WRITE_SQL =
	/\b(insert|update|delete|drop|create|alter|truncate|merge|replace|grant|revoke|copy|attach|detach|call|exec|execute|set|pragma|load|install|export|import|vacuum)\b/i;
const READ_SQL =
	/^\s*\(?\s*(select|with|show|describe|desc|explain|values|table)\b/i;

export const internalCall = async (
	service: Service,
	method: string,
	path: string,
	payload: unknown,
) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({
		path,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => payload ?? {},
	});
	if (!response) throw new Error(`${method} ${path} is not handled`);
	const data = await response.json().catch(() => ({}));
	if (!response.ok)
		throw new Error(
			`${data?.errorName ?? data?.errorCode ?? response.status}: ${JSON.stringify(data?.parameters ?? data?.message ?? "")}`,
		);
	return data;
};

const docsRoot = join(import.meta.dir, "..", "..", "docs");

const searchDocs = async (query: string) => {
	const terms = query
		.toLowerCase()
		.split(/\s+/)
		.filter((term) => term.length > 1);
	if (!terms.length) throw new Error("query must contain a search term");
	const hits: Array<{ path: string; score: number; snippet: string }> = [];
	for await (const file of new Bun.Glob("**/*.md").scan({ cwd: docsRoot })) {
		const text = await Bun.file(join(docsRoot, file)).text();
		const lower = text.toLowerCase();
		const score = terms.reduce(
			(sum, term) => sum + lower.split(term).length - 1,
			0,
		);
		if (!score) continue;
		const first = terms.find((term) => lower.includes(term)) ?? "";
		const at = Math.max(0, lower.indexOf(first) - 80);
		hits.push({
			path: `docs/${file}`,
			score,
			snippet: text.slice(at, at + 320).replace(/\s+/g, " "),
		});
	}
	return hits.sort((a, b) => b.score - a.score).slice(0, 5);
};

export const builtinTools: ToolDefinition[] = [
	{
		name: "query_objects",
		description:
			"List ontology objects. Pass an objectType id for every object of that type, or a full objectSet definition.",
		schema: {
			type: "object",
			properties: {
				objectType: { type: "string" },
				objectSet: { type: "object" },
				pageSize: { type: "number" },
			},
		},
		run: async (input) => {
			const objectSet =
				input.objectSet ??
				(input.objectType
					? { type: "base", base: { objectTypeId: String(input.objectType) } }
					: undefined);
			if (!objectSet) throw new Error("objectType or objectSet is required");
			const size = Math.min(Math.max(Number(input.pageSize) || 20, 1), 50);
			const { objects, next } = await pageObjectSet(objectSet, [], size);
			return { objects, nextPageToken: next };
		},
	},
	{
		name: "apply_action",
		description: "Apply an ontology action type with the given parameters.",
		schema: {
			type: "object",
			properties: {
				actionTypeRid: { type: "string" },
				parameters: { type: "object" },
			},
			required: ["actionTypeRid"],
		},
		run: async (input) => {
			if (!input.actionTypeRid) throw new Error("actionTypeRid is required");
			return internalCall(actionsService, "POST", "/actions/api/actionsV2", {
				actionTypeRid: input.actionTypeRid,
				parameters: input.parameters ?? {},
			});
		},
	},
	{
		name: "call_function",
		description: "Execute a published function version.",
		schema: {
			type: "object",
			properties: {
				functionRid: { type: "string" },
				version: { type: "string" },
				parameters: { type: "object" },
			},
			required: ["functionRid", "version"],
		},
		run: async (input) => {
			if (!input.functionRid || !input.version)
				throw new Error("functionRid and version are required");
			return internalCall(
				functionExecutor,
				"POST",
				`/function-executor/api/functions/${encodeURIComponent(String(input.functionRid))}/versions/${encodeURIComponent(String(input.version))}/execute`,
				{ parameters: input.parameters ?? {} },
			);
		},
	},
	{
		name: "run_sql",
		description:
			"Run a read-only SQL query over datasets. Only select, with, show, describe and explain statements are accepted.",
		schema: {
			type: "object",
			properties: { query: { type: "string" } },
			required: ["query"],
		},
		run: async (input) => {
			const query = String(input.query ?? "")
				.trim()
				.replace(/;+\s*$/, "");
			if (!READ_SQL.test(query) || WRITE_SQL.test(query) || query.includes(";"))
				throw new Error("only a single read-only statement is allowed");
			const { columns, rows, rowCount } = await executeSqlQuery(query, 100);
			return { columns, rows: rows.slice(0, 100), rowCount };
		},
	},
	{
		name: "search_docs",
		description: "Search the project documentation for a phrase.",
		schema: {
			type: "object",
			properties: { query: { type: "string" } },
			required: ["query"],
		},
		run: async (input) => ({
			results: await searchDocs(String(input.query ?? "")),
		}),
	},
];

export const claudeTools = (registry: ToolDefinition[] = builtinTools) =>
	registry.map((tool) => ({
		type: "custom",
		custom: {
			name: tool.name,
			description: tool.description,
			inputSchema: tool.schema,
		},
	}));

export const gptTools = (registry: ToolDefinition[] = builtinTools) =>
	registry.map((tool) => ({
		type: "function",
		function: {
			name: tool.name,
			description: tool.description,
			parameters: tool.schema,
		},
	}));

export const clip = (text: string) =>
	text.length > MAX_TOOL_OUTPUT
		? `${text.slice(0, MAX_TOOL_OUTPUT)}\n[truncated ${text.length - MAX_TOOL_OUTPUT} characters]`
		: text;

export const parsedArgs = (args: string) => {
	try {
		return args.trim() ? JSON.parse(args) : {};
	} catch {
		return {};
	}
};

export const execute = async (
	call: ToolCall,
	registry: ToolDefinition[] = builtinTools,
): Promise<ToolOutcome> => {
	const tool = registry.find((entry) => entry.name === call.name);
	if (!tool)
		return {
			id: call.id,
			isError: true,
			content: `unknown tool ${call.name}. available tools: ${registry.map((entry) => entry.name).join(", ")}`,
		};
	try {
		const input = call.args.trim() ? JSON.parse(call.args) : {};
		const output = await tool.run(input ?? {});
		return {
			id: call.id,
			isError: false,
			content: clip(JSON.stringify(output) ?? "null"),
		};
	} catch (error) {
		return {
			id: call.id,
			isError: true,
			content: clip(error instanceof Error ? error.message : String(error)),
		};
	}
};

export const streamModel = async (
	model: CatalogModel,
	request: Json,
	run: { aborted: boolean },
	onText: (text: string) => void,
) => {
	const out = { text: "", calls: [] as ToolCall[] };
	for await (const value of completionChunks(model, request)) {
		if (run.aborted) break;
		if (value.type === "contentBlockStart") {
			const block = value.contentBlockStart as Json;
			if (block?.type === "toolUse")
				out.calls.push({
					id: block.toolUse.id,
					name: block.toolUse.name,
					args: "",
				});
		}
		if (value.type === "contentBlockDelta") {
			const delta = value.contentBlockDelta as Json;
			if (delta?.textDelta?.text) {
				out.text += String(delta.textDelta.text);
				onText(out.text);
			}
			if (delta?.inputJsonDelta && out.calls.length)
				out.calls[out.calls.length - 1].args += String(
					delta.inputJsonDelta.partialJson ?? "",
				);
		}
		if (value.type === "chunkChoices") {
			const message = (value.chunkChoices as Json)?.choices?.[0]?.message;
			if (message?.content) {
				out.text += String(message.content);
				onText(out.text);
			}
			for (const entry of message?.tool_calls ?? []) {
				const call = entry.toolCall;
				const last = out.calls[out.calls.length - 1];
				if (call?.id || !last)
					out.calls.push({
						id: call?.id ?? crypto.randomUUID(),
						name: call?.function?.name ?? "",
						args: call?.function?.arguments ?? "",
					});
				else {
					last.name ||= call?.function?.name ?? "";
					last.args += call?.function?.arguments ?? "";
				}
			}
		}
	}
	return out;
};

export const completionRequest = (
	model: CatalogModel,
	turns: Turn[],
	system: string,
	registry: ToolDefinition[] = builtinTools,
) => {
	const withTools = registry.length > 0;
	if (model.provider.type === "anthropic")
		return {
			claudeChat: {
				maxTokens: 1024,
				system,
				...(withTools ? { tools: claudeTools(registry) } : {}),
				messages: turns.map((turn) => ({
					role: turn.role.toUpperCase(),
					content: [
						...(turn.text ? [{ type: "text", text: { text: turn.text } }] : []),
						...turn.calls.map((call) => ({
							type: "toolUse",
							toolUse: {
								id: call.id,
								name: call.name,
								input: parsedArgs(call.args),
							},
						})),
						...turn.results.map((result) => ({
							type: "toolResult",
							toolResult: {
								toolUseId: result.id,
								content: result.content,
								isError: result.isError,
							},
						})),
					],
				})),
			},
		};
	return {
		gptChat: {
			...(withTools ? { tools: gptTools(registry) } : {}),
			messages: [
				{ role: "system", content: system },
				...turns.flatMap((turn) => [
					...(turn.text || turn.calls.length
						? [
								{
									role: turn.role,
									content: turn.text,
									...(turn.calls.length
										? {
												toolCalls: turn.calls.map((call) => ({
													id: call.id,
													function: { name: call.name, arguments: call.args },
												})),
											}
										: {}),
								},
							]
						: []),
					...turn.results.map((result) => ({
						role: "tool",
						toolCallId: result.id,
						content: result.content,
					})),
				]),
			],
		},
	};
};

export type ToolStep = {
	name: string;
	input: unknown;
	output: string;
	isError: boolean;
};

export const runToolLoop = async (options: {
	model: CatalogModel;
	system: string;
	turns: Turn[];
	registry: ToolDefinition[];
	maxIterations?: number;
	run?: { aborted: boolean };
	onText?: (delta: string) => void;
}) => {
	const run = options.run ?? { aborted: false };
	const limit = Math.min(Math.max(options.maxIterations ?? 8, 1), 25);
	const turns = [...options.turns];
	const steps: ToolStep[] = [];
	let text = "";
	for (let iteration = 1; iteration <= limit; iteration += 1) {
		let seen = 0;
		const streamed = await streamModel(
			options.model,
			completionRequest(options.model, turns, options.system, options.registry),
			run,
			(cumulative) => {
				options.onText?.(cumulative.slice(seen));
				seen = cumulative.length;
			},
		);
		text += streamed.text;
		if (!streamed.calls.length || run.aborted)
			return { text, steps, iterations: iteration, stopped: run.aborted ? "aborted" : "done" } as const;
		const outcomes = await Promise.all(
			streamed.calls.map((call) => execute(call, options.registry)),
		);
		for (const [index, outcome] of outcomes.entries())
			steps.push({
				name: streamed.calls[index].name,
				input: parsedArgs(streamed.calls[index].args),
				output: outcome.content,
				isError: outcome.isError,
			});
		turns.push(
			{ role: "assistant", text: streamed.text, calls: streamed.calls, results: [] },
			{ role: "user", text: "", calls: [], results: outcomes },
		);
	}
	return { text, steps, iterations: limit, stopped: "limit" } as const;
};
