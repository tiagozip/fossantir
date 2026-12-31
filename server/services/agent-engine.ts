import {
	completionRequest,
	execute,
	parsedArgs,
	streamModel,
	type ToolCall,
	type Turn,
} from "../lib/agent-tools";
import { authorize, WRITE } from "../lib/access";
import { userSnapshot } from "../lib/accounts";
import { permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { catalog, findModel } from "../lib/llm-providers";
import { persistentMap } from "../lib/persistent-state";
import { type Ctx, json, type Service } from "../router";
import { stencilRoute } from "./_stencil";
import fforms from "./fforms";

type Json = Record<string, any>;

const prefix = "/agent-engine/api";
const USER_MESSAGE = "@platform/user-message";
const ASSISTANT_MESSAGE = "@platform/assistant-message";
const SEND_USER_MESSAGE = "@platform/send-user-message";
const STOP = "@platform/stop";

const SYSTEM_PROMPT =
	"You are an agent running inside fossantir's Agent Engine. Answer the latest user message, using the conversation so far for context. You can call tools to query objects, apply actions, call functions, run read-only SQL and search the docs. Call a tool when it helps, read its result, and then answer.";

const DISPATCH_TIMEOUT_MS = 30_000;
const DEFAULT_PAGE_SIZE = 50;

type EngineSession = {
	sessionId: string;
	agentLocator: Json;
	callerRid?: string;
	creatingUserId: string;
	createdAt: string;
	arguments: Json;
	status: Json;
	sequenceNumber: number;
	agentState: Json;
	contextItems: Record<string, Json>;
	contextItemOrder: string[];
	ownerId?: string;
	branches?: Record<string, Json>;
	branchStatuses?: Record<string, Json>;
	messages?: Record<string, Json>;
	toolCalls?: Record<string, Json>;
	settings?: Json;
	queue: Promise<void>;
	run?: { aborted: boolean; runId: string };
};

type StoredSession = Omit<EngineSession, "queue" | "run">;
type StoredSpecs = Array<[string, Json]>;

const persistedSessions = await persistentMap<string, StoredSession>(
	"agent-engine",
	"sessions",
);
const sessions = new Map<string, EngineSession>(
	[...persistedSessions.map].map(([id, session]) => [
		id,
		{ ...session, queue: Promise.resolve() },
	]),
);
const { map: idempotency, save: saveIdempotency } = await persistentMap<
	string,
	string
>("agent-engine", "idempotency");
const { map: definitions, save: saveDefinitions } = await persistentMap<
	string,
	Json
>("agent-engine", "definitions");
const persistedSpecs = await persistentMap<string, StoredSpecs>(
	"agent-engine",
	"specs",
);
const specs = new Map<string, Map<string, Json>>(
	[...persistedSpecs.map].map(([rid, values]) => [rid, new Map(values)]),
);
const saveSessions = () => {
	persistedSessions.map.clear();
	for (const [id, session] of sessions) {
		const { queue: _queue, run: _run, ...stored } = session;
		persistedSessions.map.set(id, stored);
	}
	persistedSessions.save();
};
const saveSpecs = () => {
	persistedSpecs.map.clear();
	for (const [rid, values] of specs) persistedSpecs.map.set(rid, [...values]);
	persistedSpecs.save();
};

const rid = (kind: string) =>
	`ri.agent-engine.main.${kind}.${crypto.randomUUID()}`;

const ownsDefinition = async (definition: Json) => {
	const user = currentUser();
	if (
		user.isAdmin ||
		definition.createdBy === undefined ||
		definition.createdBy === user.id
	)
		return true;
	if (typeof definition.sourceRid !== "string") return false;
	return (await authorize(definition.sourceRid, WRITE)).allowed;
};

const notFound = (name: string, parameters: Record<string, unknown> = {}) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: name,
			errorInstanceId: crypto.randomUUID(),
			parameters,
		},
		{ status: 404 },
	);

const live = () => ({ type: "live", live: {} });

const assistantStatus = (state: "running" | "stopped") => ({
	"@platform": { assistantStatus: { type: state } },
});

const textOf = (parts: Json[] = []) =>
	parts
		.filter((part) => part?.type === "text")
		.map((part) => String(part.text ?? ""))
		.join("");

const DEFAULT_MAX_ITERATIONS = 8;
const HARD_MAX_ITERATIONS = 25;

const touch = (session: EngineSession) => {
	session.sequenceNumber += 1;
	saveSessions();
};

const appendItem = (session: EngineSession, type: string, data: Json) => {
	const itemId = crypto.randomUUID();
	session.contextItems[itemId] = { type, data };
	session.contextItemOrder.push(itemId);
	touch(session);
	return itemId;
};

const modelFor = (session: EngineSession) => {
	const wanted = session.arguments?.model;
	return (wanted ? findModel(String(wanted)) : undefined) ?? catalog()[0];
};

const resultOf = (session: EngineSession, message: Json, callId: string) => {
	const usageId = message.toolResults?.[callId]?.contextItemIds?.[0];
	const resultId =
		session.contextItems[usageId]?.data?.toolResponse?.contextItemIds?.[0];
	const data = session.contextItems[resultId]?.data;
	return {
		id: callId,
		content: String(data?.content ?? "the tool run was interrupted"),
		isError: data ? Boolean(data.isError) : true,
	};
};

const emptyTurn = (): Turn => ({
	role: "assistant",
	text: "",
	calls: [],
	results: [],
});

const turnsOf = (session: EngineSession) => {
	const turns: Turn[] = [];
	for (const itemId of session.contextItemOrder) {
		const item = session.contextItems[itemId];
		if (item?.type === USER_MESSAGE) {
			const text = textOf(item.data.parts);
			if (text) turns.push({ role: "user", text, calls: [], results: [] });
			continue;
		}
		if (item?.type !== ASSISTANT_MESSAGE) continue;
		let current = emptyTurn();
		const flush = () => {
			if (!current.text && !current.calls.length) return;
			turns.push(current);
			if (current.calls.length)
				turns.push({
					role: "user",
					text: "",
					calls: [],
					results: current.calls.map((call) =>
						resultOf(session, item.data, call.id),
					),
				});
			current = emptyTurn();
		};
		for (const part of item.data.parts ?? []) {
			if (part.type === "text") {
				if (current.calls.length) flush();
				current.text += String(part.text ?? "");
			}
			if (part.type === "toolRequest")
				current.calls.push({
					id: part.id,
					name: part.name,
					args: JSON.stringify(part.input ?? {}),
				});
		}
		flush();
	}
	return turns;
};


const finishAssistant = (
	session: EngineSession,
	itemId: string,
	status: Json,
) => {
	const item = session.contextItems[itemId];
	if (item) item.data.status = status;
	session.agentState = assistantStatus("stopped");
	session.run = undefined;
	touch(session);
};

const maxIterationsOf = (session: EngineSession) => {
	const wanted = Number(session.arguments?.maxToolIterations);
	if (!Number.isFinite(wanted) || wanted < 1) return DEFAULT_MAX_ITERATIONS;
	return Math.min(Math.floor(wanted), HARD_MAX_ITERATIONS);
};

const runTools = async (
	session: EngineSession,
	message: Json,
	calls: ToolCall[],
	canceled: boolean,
) => {
	const usageIds = calls.map((call) => {
		message.toolResults[call.id] = { type: "pending" };
		session.toolCalls ??= {};
		session.toolCalls[call.id] = { messageId: message.id, toolCall: { id: call.id, name: call.name, input: call.args, version: 0, result: { type: "awaitingResolution", awaitingResolution: {} } } };
		return appendItem(session, "tool-usage", {
			toolName: call.name,
			toolRequest: parsedArgs(call.args),
			toolResponse: { state: "loading", contextItemIds: [] },
		});
	});
	const outcomes = await Promise.all(
		calls.map((call) =>
			canceled
				? Promise.resolve({
						id: call.id,
						isError: true,
						content: "the run was canceled before this tool started",
					})
				: execute(call),
		),
	);
	for (const [index, outcome] of outcomes.entries()) {
		const resultId = appendItem(session, "tool-result", {
			toolUseId: outcome.id,
			toolName: calls[index].name,
			isError: outcome.isError,
			content: outcome.content,
		});
		session.contextItems[usageIds[index]].data.toolResponse = {
			state: "completed",
			contextItemIds: [resultId],
		};
		message.toolResults[outcome.id] = {
			type: "complete",
			contextItemIds: [usageIds[index]],
		};
	}
	touch(session);
};

const runTurn = async (session: EngineSession, itemId: string) => {
	const run = { aborted: false, runId: itemId };
	session.run = run;
	session.agentState = assistantStatus("running");
	touch(session);
	const model = modelFor(session);
	const message = session.contextItems[itemId].data;
	if (!model) {
		message.parts = [
			{
				type: "text",
				text: "No language model is configured, so this agent has nothing to say.",
			},
		];
		finishAssistant(session, itemId, { type: "completed" });
		return;
	}
	const limit = maxIterationsOf(session);
	try {
		for (let iteration = 1; iteration <= limit; iteration += 1) {
			const settled: Json[] = message.parts;
			const streamed = await streamModel(
				model,
				completionRequest(model, turnsOf(session), SYSTEM_PROMPT),
				run,
				(text) => {
					message.parts = [...settled, { type: "text", text }];
					touch(session);
				},
			);
			message.parts = [
				...settled,
				...(streamed.text ? [{ type: "text", text: streamed.text }] : []),
				...streamed.calls.map((call) => ({
					type: "toolRequest",
					id: call.id,
					name: call.name,
					input: parsedArgs(call.args),
				})),
			];
			touch(session);
			if (streamed.calls.length)
				await runTools(session, message, streamed.calls, run.aborted);
			if (run.aborted) {
				finishAssistant(session, itemId, {
					type: "terminated",
					reason: { type: "interrupted" },
				});
				return;
			}
			if (!streamed.calls.length) {
				finishAssistant(session, itemId, { type: "completed" });
				return;
			}
		}
		finishAssistant(session, itemId, {
			type: "terminated",
			reason: {
				type: "genericError",
				message: `tool loop stopped after ${limit} iterations without a final answer`,
			},
		});
	} catch (error) {
		const text = error instanceof Error ? error.message : String(error);
		console.error(
			`[agent-engine] run failed for ${session.sessionId}: ${text}`,
		);
		finishAssistant(session, itemId, {
			type: "terminated",
			reason: { type: "genericError", message: text },
		});
	}
};

const enqueue = (session: EngineSession, task: () => Promise<void>) => {
	const next = session.queue.then(task, task);
	session.queue = next.catch(() => {});
	return next;
};

const applyEvent = (session: EngineSession, event: Json) => {
	const type = String(event?.type ?? "");
	const payload = event?.payload ?? {};
	if (type === STOP) {
		if (session.run) session.run.aborted = true;
		session.sequenceNumber += 1;
		saveSessions();
		return undefined;
	}
	if (type === SEND_USER_MESSAGE) {
		const parts = Array.isArray(payload.parts) ? payload.parts : [];
		appendItem(session, USER_MESSAGE, { parts });
		if (payload.startAgent === false) return undefined;
		return appendItem(session, ASSISTANT_MESSAGE, {
			parts: [],
			toolResults: {},
			status: { type: "generating" },
		});
	}
	appendItem(session, type, payload);
	return undefined;
};

const acceptEvent = (session: EngineSession, body: Json) => {
	const itemId = applyEvent(session, body?.event ?? {});
	if (!itemId) return undefined;
	return enqueue(session, () => runTurn(session, itemId));
};

const consistencyKey = (session: EngineSession) => ({
	sequenceNumber: session.sequenceNumber,
});

const mayAccess = (session: EngineSession) => {
	const user = currentUser();
	return (
		user.isAdmin ||
		session.creatingUserId === user.id ||
		session.ownerId === user.id
	);
};

const listedOwner = (ownerId: string) =>
	userSnapshot.some((user) => user.id === ownerId && user.status !== "disabled");

const metadataOf = (session: EngineSession) => {
	const created = { time: session.createdAt, userId: session.creatingUserId };
	if (session.creatingUserId !== currentUser().id)
		return {
			type: "redactedSessionMetadata",
			redactedSessionMetadata: { sessionId: session.sessionId, created },
		};
	return {
		type: "sessionMetadata",
		sessionMetadata: {
			sessionId: session.sessionId,
			agentLocator: session.agentLocator,
			callerRid: session.callerRid,
			created,
			status: session.status,
		},
	};
};

const locatorOf = (locator: Json) => {
	if (locator?.type === "trustedAgent")
		return {
			agentRid: locator.trustedAgent?.trustedAgentRid,
			version: undefined,
		};
	return {
		agentRid: locator?.agentDefinition?.agentDefinitionRid,
		version: locator?.agentDefinition?.version,
	};
};

const taskOf = (session: EngineSession, runId: string) => {
	const item = session.contextItems[runId];
	if (item?.type !== ASSISTANT_MESSAGE) return undefined;
	const status = item.data.status;
	return { runId, sessionId: session.sessionId, status };
};

export const agentTaskStatus = (runId: string) => {
	const userId = currentUser().id;
	for (const session of sessions.values()) {
		if (session.creatingUserId !== userId) continue;
		const task = taskOf(session, runId);
		if (task) return task;
	}
	return undefined;
};

export const runningAgentTasks = (agentId: string) => {
	const userId = currentUser().id;
	return [...sessions.values()].flatMap((session) => {
		if (session.creatingUserId !== userId || !session.run || locatorOf(session.agentLocator).agentRid !== agentId) return [];
		const task = taskOf(session, session.run.runId);
		return task ? [task] : [];
	});
};

const matchesFilter = (session: EngineSession, filter: Json) => {
	const criteria = filter?.[String(filter?.type ?? "")] ?? {};
	const { agentRid, version } = locatorOf(session.agentLocator);
	const wantedAgent = criteria.agentDefinitionRid ?? criteria.trustedAgentRid;
	if (wantedAgent && agentRid !== wantedAgent) return false;
	if (criteria.specVersion && version !== criteria.specVersion) return false;
	if (criteria.callerRid && session.callerRid !== criteria.callerRid)
		return false;
	if (criteria.userId && session.creatingUserId !== criteria.userId)
		return false;
	return true;
};

const newestFirst = () =>
	[...sessions.values()].sort((a, b) => {
		if (a.createdAt !== b.createdAt)
			return b.createdAt.localeCompare(a.createdAt);
		return 0;
	});

const page = <T>(items: T[], pageSize?: number, pageToken?: string | null) => {
	const size = pageSize && pageSize > 0 ? pageSize : DEFAULT_PAGE_SIZE;
	const offset = Number(pageToken ?? 0) || 0;
	const slice = items.slice(offset, offset + size);
	return {
		slice,
		nextPageToken:
			offset + slice.length < items.length
				? String(offset + slice.length)
				: null,
	};
};

const handleDefinitions = async (
	parts: string[],
	method: string,
	body: () => Promise<any>,
	url: URL,
) => {
	if (method === "POST" && parts.length === 1) {
		const input = (await body()) ?? {};
		const definition = {
			...input,
			rid: rid("definition"),
			createdBy: currentUser().id,
			createdAt: new Date().toISOString(),
		};
		definitions.set(definition.rid, definition);
		await saveDefinitions();
		return json(definition);
	}
	if (parts[1] === "batch" && method === "POST") {
		const input = (await body()) ?? {};
		const rids: string[] = Array.isArray(input) ? input : input.rids ?? input.definitionRids ?? [];
		if (parts[2] === "definitions")
			return json({ definitions: Object.fromEntries(rids.filter((x) => definitions.has(x)).map((x) => [x, definitions.get(x)])) });
		if (parts[2] === "specs") {
			const requests = Array.isArray(input) ? input : input.specs ?? input.locators ?? [];
			const found: Record<string, Json> = {};
			for (const request of requests) {
				const id = request.rid ?? request.definitionRid ?? request.agentDefinitionRid;
				const spec = specs.get(id)?.get(request.version);
				if (spec) {
					found[id] ??= {};
					found[id][request.version] = spec;
				}
			}
			return json({ specs: found });
		}
		if (parts[2] === "resolveExternalRuntimeIds") {
			const ids: string[] = Array.isArray(input) ? input : input.externalRuntimeIds ?? [];
			return json({ definitions: Object.fromEntries(ids.flatMap((id) => {
				const definition = [...definitions.values()].find((item) => item.externalRuntimeId === id);
				return definition ? [[id, definition]] : [];
			})) });
		}
		return undefined;
	}
	if (parts[1] === "resolveApiName" && method === "GET") {
		const found = [...definitions.values()].find((item) => item.ontologyRid === parts[2] && item.apiName === parts[3]);
		return found ? json(found) : notFound("AgentEngine:DefinitionNotFound", { apiName: parts[3] });
	}
	const definition = definitions.get(parts[1]);
	if (!definition)
		return notFound("AgentEngine:DefinitionNotFound", { rid: parts[1] });
	if (parts.length === 2) return json(definition);
	const bucket = specs.get(definition.rid) ?? new Map<string, Json>();
	if (parts[2] === "latestSpec" && method === "GET") {
		const range = url.searchParams.get("range") || "*";
		const includePrereleases = url.searchParams.get("includePrereleases") === "true";
		const versions = [...bucket.keys()].filter((version) => {
			try {
				return (includePrereleases || !version.includes("-")) && Bun.semver.satisfies(version, range);
			} catch { return false; }
		}).sort((a, b) => Bun.semver.order(b, a));
		const latest = versions.length ? bucket.get(versions[0]) : undefined;
		return latest ? json({ type: "spec", spec: latest }) : json({ type: "noSpecs", noSpecs: {} });
	}
	if (parts[2] === "specs" && parts[3] === "getAll")
		return json({ specs: [...bucket.values()] });
	if (parts[2] === "specs" && parts[3]) {
		if (method === "POST") {
			if (!(await ownsDefinition(definition))) return permissionDenied();
			const input = (await body()) ?? {};
			bucket.set(parts[3], { ...(input.spec ?? input), version: parts[3] });
			specs.set(definition.rid, bucket);
			await saveSpecs();
			return json({});
		}
		const found = bucket.get(parts[3]);
		if (!found)
			return notFound("AgentEngine:SpecNotFound", {
				rid: definition.rid,
				version: parts[3],
			});
		return json({ spec: found });
	}
	return undefined;
};

const createSession = async (body: () => Promise<any>) => {
	const input = (await body()) ?? {};
	const key = input.idempotencyKey
		? `${currentUser().id}:${String(input.idempotencyKey)}`
		: undefined;
	const reused = key ? idempotency.get(key) : undefined;
	if (reused && sessions.has(reused)) return json({ id: reused, sessionRid: reused });
	const session: EngineSession = {
		sessionId: rid("session"),
		agentLocator: input.agentLocator ?? {},
		callerRid: input.callerRid,
		creatingUserId: currentUser().id,
		ownerId: input.ownerId ?? currentUser().id,
		createdAt: new Date().toISOString(),
		arguments: input.arguments ?? {},
		status: live(),
		sequenceNumber: 0,
		agentState: assistantStatus("stopped"),
		contextItems: {},
		contextItemOrder: [],
		branches: { main: { id: "main", version: 0, messages: [], agentState: input.initialAgentState ?? {} } },
		branchStatuses: { main: { type: "stopped", stopped: {} } },
		messages: {},
		toolCalls: {},
		settings: input.settings ?? {},
		queue: Promise.resolve(),
	};
	for (const item of input.systemPromptContextItems ?? []) session.contextItems[item.id] = item;
	sessions.set(session.sessionId, session);
	saveSessions();
	if (key) {
		idempotency.set(key, session.sessionId);
		saveIdempotency();
	}
	return json({ id: session.sessionId, sessionRid: session.sessionId });
};

const handleMetadata = async (parts: string[], body: () => Promise<any>) => {
	const input = (await body()) ?? {};
	if (parts[2] === "by-id") {
		const ids: string[] = input.ids ?? [];
		return json({
			sessions: Object.fromEntries(
				ids.flatMap((id) => {
					const session = sessions.get(id);
					return session ? [[id, metadataOf(session)]] : [];
				}),
			),
		});
	}
	if (parts[2] === "by-filter") {
		const matched = newestFirst().filter((session) =>
			matchesFilter(session, input.filter ?? {}),
		);
		const { slice, nextPageToken } = page(
			matched,
			input.pageSize,
			input.pageToken,
		);
		return json({ sessions: slice.map(metadataOf), nextPageToken });
	}
	return undefined;
};

const dispatchSync = async (session: EngineSession, body: Json) => {
	const pending = acceptEvent(session, body);
	if (!pending) return json({ result: { type: "handled", handled: {} } });
	let timer: ReturnType<typeof setTimeout> | undefined;
	const settled = await Promise.race([
		pending.then(() => "handled" as const),
		new Promise<"timedOut">((resolve) => {
			timer = setTimeout(() => resolve("timedOut"), DISPATCH_TIMEOUT_MS);
		}),
	]);
	clearTimeout(timer);
	return json({ result: { type: settled, [settled]: {} } });
};

const handleSession = async (
	parts: string[],
	method: string,
	body: () => Promise<any>,
) => {
	const session = sessions.get(parts[1]);
	if (!session || !mayAccess(session))
		return notFound("AgentEngine:SessionNotFound", { sessionId: parts[1] });
	const tail = parts.slice(2).join("/");
	if (method === "DELETE" && !tail) {
		if (session.run) session.run.aborted = true;
		sessions.delete(session.sessionId);
		saveSessions();
		return json({});
	}
	if (tail === "snapshots/latest" && method === "GET")
		return json({ branches: session.branches ?? {}, branchStatuses: session.branchStatuses ?? {}, messages: session.messages ?? {}, toolCalls: session.toolCalls ?? {}, contextItems: session.contextItems, settings: session.settings ?? {} });
	if (tail === "settings" && method === "PUT") {
		session.settings = { ...session.settings, ...(await body()) };
		touch(session);
		return json({});
	}
	const contextMatch = tail.match(/^context-items\/([^/]+)\/(latest|state)$/);
	if (contextMatch) {
		const item = session.contextItems[contextMatch[1]];
		if (!item) return notFound("AipAgentEngine:ContextItemNotFound", { contextItemId: contextMatch[1] });
		if (contextMatch[2] === "latest" && method === "GET") return json(item);
		if (contextMatch[2] === "state" && method === "POST") {
			const input = await body();
			if (input.expectedVersion !== undefined && input.expectedVersion !== item.version) return json({ errorCode: "CONFLICT", errorName: "AipAgentEngine:ContextItemVersionMismatch" }, 409);
			session.contextItems[contextMatch[1]] = { ...item, state: input.contextItemState ?? input.state, version: (item.version ?? 0) + 1 };
			for (const child of input.childContextItems ?? []) session.contextItems[child.id] = child;
			touch(session);
			return json({});
		}
	}
	const toolMatch = tail.match(/^messages\/([^/]+)\/tool-calls\/([^/]+)\/result$/);
	if (toolMatch && method === "POST") {
		const input = await body();
		const call = session.toolCalls?.[toolMatch[2]];
		if (!call || call.messageId !== toolMatch[1]) return notFound("AipAgentEngine:ToolCallNotFound", { toolCallId: toolMatch[2] });
		if (input.expectedVersion !== undefined && input.expectedVersion !== call.toolCall?.version) return json({ errorCode: "CONFLICT", errorName: "AipAgentEngine:ToolCallVersionMismatch" }, 409);
		session.toolCalls![toolMatch[2]] = { ...call, toolCall: { ...call.toolCall, result: input.toolResult, version: (call.toolCall?.version ?? 0) + 1 } };
		for (const item of input.newContextItems ?? []) session.contextItems[item.id] = item;
		touch(session);
		return json({});
	}
	const branchMatch = tail.match(/^branches\/([^/]+)\/(agent-state|message-list|messages(?:\/[^/]+\/(?:move|remove|replace))?|start|stop)$/);
	if (branchMatch && method === "POST") {
		const branchId = branchMatch[1];
		const branch = session.branches?.[branchId];
		if (!branch) return notFound("AipAgentEngine:BranchNotFound", { branchId });
		const action = branchMatch[2];
		const input = (await body()) ?? {};
		if (action === "start" || action === "stop") {
			session.branchStatuses![branchId] = { type: action === "start" ? "started" : "stopped", [action === "start" ? "started" : "stopped"]: {} };
			if (action === "stop" && session.run) session.run.aborted = true;
			if (action === "start" && !session.run && branch.messages.length) {
				const last = session.messages?.[branch.messages.at(-1)];
				const parts = (last?.user?.contextItemIds ?? []).flatMap((id: string) => {
					const item = session.contextItems[id];
					const value = item?.state?.literal?.value;
					const text = value?.stringValue ?? item?.data?.text;
					return typeof text === "string" ? [{ type: "text", text }] : [];
				});
				appendItem(session, USER_MESSAGE, { parts });
				const messageId = appendItem(session, ASSISTANT_MESSAGE, { parts: [], toolResults: {}, status: { type: "generating" } });
				session.contextItems[messageId].data.id = messageId;
				await enqueue(session, () => runTurn(session, messageId));
				session.messages![messageId] = { type: "agent", agent: { type: "success", success: { parts: session.contextItems[messageId].data.parts } } };
				branch.messages.push(messageId);
				branch.version += 1;
				session.branchStatuses![branchId] = { type: "stopped", stopped: {} };
			}
		} else {
			if (input.expectedBranchVersion !== undefined && input.expectedBranchVersion !== branch.version)
				return json({ errorCode: "CONFLICT", errorName: "AipAgentEngine:BranchVersionMismatch", parameters: { branchId } }, 409);
			if (action === "agent-state") {
				branch.agentState = input.agentState;
				for (const item of input.newSystemPromptContextItems ?? []) session.contextItems[item.id] = item;
			} else if (action === "message-list") {
				const ids = input.messageIds ?? input.messages;
				if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string" || !session.messages?.[id])) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
				if (new Set(ids).size !== ids.length) return json({ errorCode: "INVALID_ARGUMENT", errorName: "AipAgentEngine:DuplicateMessageInList" }, 400);
				branch.messages = [...ids];
			} else {
				const id = action === "messages" ? input.newMessageId : tail.split("/")[3];
				const messages: string[] = branch.messages;
				if (action.endsWith("/remove")) {
					if (!messages.includes(id)) return notFound("AipAgentEngine:MessageNotFound", { messageId: id });
					branch.messages = messages.filter((x) => x !== id);
				} else if (action.endsWith("/move")) {
					if (!messages.includes(id)) return notFound("AipAgentEngine:MessageNotFound", { messageId: id });
					const remaining = messages.filter((x) => x !== id);
					const index = input.afterMessageId == null ? 0 : Math.max(0, remaining.indexOf(input.afterMessageId) + 1);
					remaining.splice(index, 0, id);
					branch.messages = remaining;
				} else {
					const newId = input.newMessageId;
					if (!newId) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
					if (session.messages?.[newId]) return json({ errorCode: "CONFLICT", errorName: "AipAgentEngine:MessageAlreadyExists" }, 409);
					const oldIndex = messages.indexOf(id);
					if (action.endsWith("/replace") && oldIndex < 0) return notFound("AipAgentEngine:MessageNotFound", { messageId: id });
					const index = action.endsWith("/replace") ? oldIndex : input.afterMessageId == null ? 0 : Math.max(0, messages.indexOf(input.afterMessageId) + 1);
					branch.messages.splice(index, action.endsWith("/replace") ? 1 : 0, newId);
					session.messages![newId] = { type: "user", user: input.newMessage, id: newId };
					for (const item of input.contextItems ?? []) session.contextItems[item.id] = item;
				}
			}
			branch.version += 1;
		}
		touch(session);
		return json({});
	}

	if (tail === "snapshot" && method === "PUT") {
		const input = (await body()) ?? {};
		const requested = input.consistencyKey?.sequenceNumber;
		if (typeof requested === "number" && requested > session.sequenceNumber)
			return json({
				result: {
					type: "behind",
					behind: { consistencyKey: consistencyKey(session) },
				},
			});
		return json({
			result: {
				type: "available",
				available: {
					createSessionArguments: session.arguments,
					status: session.status,
					snapshot: {
						agentState: session.agentState,
						consistencyKey: consistencyKey(session),
						contextItemOrder: session.contextItemOrder,
						contextItems: session.contextItems,
						items: [],
						additionalReferencedItems: [],
					},
				},
			},
		});
	}

	if (tail === "event" && method === "POST")
		return dispatchSync(session, await body());

	if (tail === "event/async" && method === "POST") {
		acceptEvent(session, await body());
		return json({
			result: {
				type: "accepted",
				accepted: { consistencyKey: consistencyKey(session) },
			},
		});
	}

	if (tail === "cancel" && method === "PUT") {
		if (session.run) session.run.aborted = true;
		session.status = { type: "canceled", canceled: {} };
		session.sequenceNumber += 1;
		saveSessions();
		return json({});
	}

	return undefined;
};

const handleEngine = async (ctx: Ctx) => {
	const { path, method, body, url } = ctx;
	if (method === "GET" && path === `${prefix}/definitions`)
		return stencilRoute(ctx, prefix);
	const rest = path.slice(prefix.length);
	if (/^\/definitions\/v1\/(?:origin\/|versionName\/)?[^/]+\/\d+(?:\/[^/]+)?$/.test(rest)) {
		const formPath = `/fforms-server/api${rest}`;
		const formUrl = new URL(url);
		formUrl.pathname = formPath;
		return fforms.handle({ ...ctx, path: formPath, url: formUrl });
	}
	const parts = rest.split("/").filter(Boolean);
	if (parts[0] === "definitions") return handleDefinitions(parts, method, body, url);
	if (parts[0] !== "sessions") return undefined;
	if (parts[1] === "metadata") return handleMetadata(parts, body);
	if (parts[2] === "created" && method === "GET") {
		const { slice, nextPageToken } = page(newestFirst().filter((session) => (session.ownerId ?? session.creatingUserId) === parts[1] && (mayAccess(session) || listedOwner(parts[1]))), Number(url.searchParams.get("pageSize")) || undefined, url.searchParams.get("pageToken"));
		return json({ sessions: slice.map((session) => session.sessionId), nextPageToken });
	}
	if (parts.length === 1) {
		if (method === "POST") return createSession(body);
		const { slice, nextPageToken } = page(newestFirst().filter(mayAccess));
		return json({ sessions: slice.map(metadataOf), nextPageToken });
	}
	return handleSession(parts, method, body);
};

export default {
	name: "agent-engine",
	prefix,
	handle: handleEngine,
} satisfies Service;
