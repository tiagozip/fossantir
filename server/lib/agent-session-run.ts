import {
	internalCall,
	runToolLoop,
	type ToolDefinition,
	type Turn,
} from "./agent-tools";
import type { CatalogModel } from "./llm-providers";
import actionsService from "../services/actions";
import functionExecutor from "../services/function-executor";
import { pageObjectSet } from "../services/object-set-service";

type Json = Record<string, any>;

export type HistoryNode = {
	id: string;
	parent: string | null;
	prompt: string;
	answer: string;
};

const DEFAULT_SYSTEM = "You are a helpful agent. Use the tools you have when they help, then answer.";

const toolName = (name: string, fallback: string) => {
	const cleaned = name
		.trim()
		.replace(/[^a-zA-Z0-9_-]/g, "_")
		.replace(/_+/g, "_")
		.replace(/^[0-9-]/, "_$&")
		.slice(0, 64);
	return cleaned && cleaned !== "_" ? cleaned : fallback;
};

const objectTypeIds = (typed: Json) => {
	const raw =
		typed?.objectContext?.objectTypes ??
		typed?.ontology?.objectTypes ??
		typed?.objectTypes ??
		[];
	return (Array.isArray(raw) ? raw : [])
		.map((item) =>
			typeof item === "string"
				? item
				: (item?.objectTypeId ?? item?.objectTypeRid ?? item?.rid ?? item?.id),
		)
		.filter((id): id is string => typeof id === "string" && id.length > 0);
};

const taken = (tools: ToolDefinition[], base: string) => {
	let name = base;
	for (let n = 2; tools.some((tool) => tool.name === name); n += 1)
		name = `${base}_${n}`.slice(0, 64);
	return name;
};

export const toolsForProfile = (profile: Json | undefined) => {
	const tools: ToolDefinition[] = [];
	const rawTools: Json[] = Array.isArray(profile?.tools) ? profile.tools : [];
	for (const [index, raw] of rawTools.entries()) {
		const typed: Json = raw?.typed ?? raw ?? {};
		const description = String(raw?.description ?? typed?.description ?? "");
		const label = String(raw?.name ?? raw?.toolName ?? "");
		const actionTypeRid = typed?.action?.actionTypeRid ?? typed?.actionTypeRid;
		const functionRid = typed?.function?.functionRid ?? typed?.functionRid;
		if (typed?.type === "action" || (actionTypeRid && !functionRid)) {
			if (!actionTypeRid) continue;
			tools.push({
				name: taken(tools, toolName(label, `apply_action_${index + 1}`)),
				description: description || `Apply the action type ${actionTypeRid}.`,
				schema: {
					type: "object",
					properties: { parameters: { type: "object" } },
				},
				run: (input) =>
					internalCall(actionsService, "POST", "/actions/api/actionsV2", {
						actionTypeRid,
						parameters: input.parameters ?? input,
					}),
			});
			continue;
		}
		if (typed?.type === "function" || functionRid) {
			if (!functionRid) continue;
			const version = String(
				typed?.function?.version ?? typed?.version ?? "latest",
			);
			tools.push({
				name: taken(tools, toolName(label, `call_function_${index + 1}`)),
				description: description || `Execute the function ${functionRid}.`,
				schema: {
					type: "object",
					properties: { parameters: { type: "object" } },
				},
				run: (input) =>
					internalCall(
						functionExecutor,
						"POST",
						`/function-executor/api/functions/${encodeURIComponent(functionRid)}/versions/${encodeURIComponent(version)}/execute`,
						{ parameters: input.parameters ?? input },
					),
			});
			continue;
		}
		const ids = objectTypeIds(typed);
		if (ids.length) {
			tools.push({
				name: taken(tools, toolName(label, "query_objects")),
				description:
					description || `List objects of the types ${ids.join(", ")}.`,
				schema: {
					type: "object",
					properties: {
						objectType: { type: "string", enum: ids },
						pageSize: { type: "number" },
					},
					required: ["objectType"],
				},
				run: async (input) => {
					const objectType = String(input.objectType ?? ids[0]);
					if (!ids.includes(objectType))
						throw new Error(`objectType must be one of ${ids.join(", ")}`);
					const size = Math.min(Math.max(Number(input.pageSize) || 20, 1), 50);
					const { objects, next } = await pageObjectSet(
						{ type: "base", base: { objectTypeId: objectType } },
						[],
						size,
					);
					return { objects, nextPageToken: next };
				},
			});
		}
	}
	return tools;
};

export const historyTurns = (chain: HistoryNode[], prompt: string) => {
	const turns: Turn[] = [];
	for (const node of chain) {
		if (node.prompt)
			turns.push({ role: "user", text: node.prompt, calls: [], results: [] });
		if (node.answer)
			turns.push({
				role: "assistant",
				text: node.answer,
				calls: [],
				results: [],
			});
	}
	turns.push({ role: "user", text: prompt, calls: [], results: [] });
	return turns;
};

export const runAgentTurn = (options: {
	model: CatalogModel;
	profile: Json | undefined;
	chain: HistoryNode[];
	prompt: string;
	onText?: (delta: string) => void;
}) => {
	const registry = toolsForProfile(options.profile);
	const system =
		typeof options.profile?.systemPrompt === "string" &&
		options.profile.systemPrompt
			? options.profile.systemPrompt
			: DEFAULT_SYSTEM;
	const wanted = Number(options.profile?.maxToolIterations);
	return runToolLoop({
		model: options.model,
		system,
		turns: historyTurns(options.chain, options.prompt),
		registry,
		maxIterations: Number.isFinite(wanted) ? wanted : 8,
		onText: options.onText,
	});
};
