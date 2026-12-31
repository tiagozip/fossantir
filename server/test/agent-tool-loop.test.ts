import { afterAll, beforeAll, expect, test } from "bun:test";
import { migrate } from "../db";
import {
	catalog,
	keyHintOf,
	removeProvider,
	saveProvider,
} from "../lib/llm-providers";
import agentEngine from "../services/agent-engine";

const providerId = "agent-tool-loop-test";
const base = "/agent-engine/api";

type Step = { text?: string; tools?: Array<{ name: string; input: unknown }> };

const sse = (events: Array<[string, unknown]>) =>
	events
		.map(
			([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
		)
		.join("");

const stepEvents = (step: Step, turn: number) => {
	const blocks: Array<Array<[string, unknown]>> = [];
	if (step.text)
		blocks.push([
			[
				"content_block_start",
				{
					type: "content_block_start",
					index: 0,
					content_block: { type: "text", text: "" },
				},
			],
			[
				"content_block_delta",
				{
					type: "content_block_delta",
					index: 0,
					delta: { type: "text_delta", text: step.text },
				},
			],
			["content_block_stop", { type: "content_block_stop", index: 0 }],
		]);
	for (const [index, tool] of (step.tools ?? []).entries())
		blocks.push([
			[
				"content_block_start",
				{
					type: "content_block_start",
					index: index + 1,
					content_block: {
						type: "tool_use",
						id: `toolu_${turn}_${index}`,
						name: tool.name,
						input: {},
					},
				},
			],
			[
				"content_block_delta",
				{
					type: "content_block_delta",
					index: index + 1,
					delta: {
						type: "input_json_delta",
						partial_json: JSON.stringify(tool.input),
					},
				},
			],
			["content_block_stop", { type: "content_block_stop", index: index + 1 }],
		]);
	return [
		[
			"message_start",
			{
				type: "message_start",
				message: { usage: { input_tokens: 10, output_tokens: 0 } },
			},
		],
		...blocks.flat(),
		[
			"message_delta",
			{
				type: "message_delta",
				delta: { stop_reason: step.tools?.length ? "tool_use" : "end_turn" },
				usage: { output_tokens: 5 },
			},
		],
		["message_stop", { type: "message_stop" }],
	] as Array<[string, unknown]>;
};

const startScripted = (delayMs = 0) => {
	let script: Step[] = [];
	let cursor = 0;
	const bodies: Array<Record<string, any>> = [];
	const server = Bun.serve({
		port: 0,
		async fetch(req) {
			const url = new URL(req.url);
			if (url.pathname === "/v1/models")
				return Response.json({ data: [{ id: "scripted" }] });
			const body = (await req.json().catch(() => ({}))) as Record<string, any>;
			bodies.push(body);
			if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
			const turn = cursor;
			const step = script[Math.min(cursor, script.length - 1)] ?? {
				text: "empty script",
			};
			cursor += 1;
			return new Response(sse(stepEvents(step, turn)), {
				headers: { "content-type": "text/event-stream" },
			});
		},
	});
	return {
		url: `http://localhost:${server.port}`,
		bodies,
		load: (steps: Step[]) => {
			script = steps;
			cursor = 0;
			bodies.length = 0;
		},
		stop: () => server.stop(true),
	};
};

const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await agentEngine.handle({
		path,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => body ?? {},
	});
	if (!response) throw new Error(`${method} ${path} returned no response`);
	return (await response.json()) as any;
};

const createSession = async (args: Record<string, unknown> = {}) => {
	const data = await call("POST", `${base}/sessions`, {
		agentLocator: {
			type: "agentDefinition",
			agentDefinition: { agentDefinitionRid: "ri.agent-engine.main.definition.loop" },
		},
		arguments: { model: modelName, ...args },
	});
	return data.id as string;
};

const snapshot = async (sessionId: string) =>
	(await call("PUT", `${base}/sessions/${sessionId}/snapshot`, {})).result
		.available.snapshot;

const send = async (sessionId: string, text: string, path = "event") => {
	const result = await call("POST", `${base}/sessions/${sessionId}/${path}`, {
		id: crypto.randomUUID(),
		event: {
			type: "@platform/send-user-message",
			payload: { parts: [{ type: "text", text }] },
		},
	});
	if (path !== "event") return result;
	const deadline = Date.now() + 600_000;
	while (Date.now() < deadline) {
		const snap = await snapshot(sessionId);
		if (snap.agentState["@platform"].assistantStatus.type === "stopped") break;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	return result;
};

const itemsOfType = (snap: any, type: string) =>
	snap.contextItemOrder
		.map((id: string) => snap.contextItems[id])
		.filter((item: any) => item.type === type);

const assistantOf = (snap: any) =>
	itemsOfType(snap, "@platform/assistant-message")[0].data;

const waitFor = async (check: () => boolean | Promise<boolean>) => {
	const deadline = Date.now() + 8000;
	while (Date.now() < deadline) {
		if (await check()) return;
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	throw new Error("condition never became true");
};

let scripted: ReturnType<typeof startScripted>;
let slow: ReturnType<typeof startScripted>;
let modelName = "";
let slowModelName = "";

const register = async (id: string, url: string, createdAt: string) => {
	await saveProvider({
		id,
		name: id,
		type: "anthropic",
		baseUrl: url,
		apiKey: `sk-${id}`,
		keyHint: keyHintOf(`sk-${id}`),
		models: ["scripted"],
		createdAt,
		updatedAt: createdAt,
	});
	return catalog().find((model) => model.provider.id === id)?.apiName ?? "";
};

beforeAll(async () => {
	await migrate();
	scripted = startScripted();
	slow = startScripted(300);
	modelName = await register(
		providerId,
		scripted.url,
		"2026-01-01T00:00:00.000Z",
	);
	slowModelName = await register(
		`${providerId}-slow`,
		slow.url,
		"2026-01-01T00:00:01.000Z",
	);
});

afterAll(async () => {
	await removeProvider(providerId);
	await removeProvider(`${providerId}-slow`);
	scripted.stop();
	slow.stop();
});

test("two tool calls run, feed results back, and end in a final answer", async () => {
	scripted.load([
		{
			text: "checking",
			tools: [
				{ name: "run_sql", input: { query: "select 1 as one" } },
				{
					name: "call_function",
					input: { functionRid: "ri.function.missing", version: "1.0.0" },
				},
			],
		},
		{ text: "all done" },
	]);
	const sessionId = await createSession();
	await send(sessionId, "go");
	const snap = await snapshot(sessionId);
	const message = assistantOf(snap);

	expect(message.status).toEqual({ type: "completed" });
	expect(message.parts.map((part: any) => part.type)).toEqual([
		"text",
		"toolRequest",
		"toolRequest",
		"text",
	]);
	expect(message.parts.at(-1).text).toBe("all done");
	expect(message.parts[1].name).toBe("run_sql");
	expect(message.parts[1].input).toEqual({ query: "select 1 as one" });

	const usages = itemsOfType(snap, "tool-usage");
	const results = itemsOfType(snap, "tool-result");
	expect(usages.map((item: any) => item.data.toolName)).toEqual([
		"run_sql",
		"call_function",
	]);
	expect(usages.every((item: any) => item.data.toolResponse.state === "completed")).toBe(true);
	expect(results).toHaveLength(2);
	expect(results[0].data.isError).toBe(false);
	expect(JSON.parse(results[0].data.content).rowCount).toBe(1);
	expect(results[1].data.isError).toBe(true);
	for (const part of message.parts.filter((p: any) => p.type === "toolRequest"))
		expect(message.toolResults[part.id].type).toBe("complete");

	expect(scripted.bodies).toHaveLength(2);
	expect(scripted.bodies[0].tools.map((tool: any) => tool.name)).toEqual([
		"query_objects",
		"apply_action",
		"call_function",
		"run_sql",
		"search_docs",
	]);
	const fed = scripted.bodies[1].messages.at(-1);
	expect(fed.role).toBe("user");
	expect(fed.content.map((block: any) => block.type)).toEqual([
		"tool_result",
		"tool_result",
	]);
	expect(fed.content[0].is_error).toBeUndefined();
	expect(fed.content[1].is_error).toBe(true);
	expect(scripted.bodies[1].messages.at(-2).content.map((b: any) => b.type)).toEqual(
		["text", "tool_use", "tool_use"],
	);
});

test("a write statement and an unknown tool come back as errors the model can read", async () => {
	scripted.load([
		{
			tools: [
				{ name: "run_sql", input: { query: "drop table users" } },
				{ name: "teleport", input: {} },
			],
		},
		{ text: "sorry" },
	]);
	const sessionId = await createSession();
	await send(sessionId, "break things");
	const snap = await snapshot(sessionId);
	const results = itemsOfType(snap, "tool-result");
	expect(results.map((item: any) => item.data.isError)).toEqual([true, true]);
	expect(results[0].data.content).toContain("read-only");
	expect(results[1].data.content).toContain("unknown tool teleport");
	expect(assistantOf(snap).status).toEqual({ type: "completed" });
});

test("search_docs returns matching documentation", async () => {
	scripted.load([
		{ tools: [{ name: "search_docs", input: { query: "agent engine" } }] },
		{ text: "found it" },
	]);
	const sessionId = await createSession();
	await send(sessionId, "docs?");
	const results = itemsOfType(await snapshot(sessionId), "tool-result");
	expect(results[0].data.isError).toBe(false);
	expect(JSON.parse(results[0].data.content).results.length).toBeGreaterThan(0);
});

test("history with tool calls is replayed to the model on the next user message", async () => {
	scripted.load([
		{ tools: [{ name: "run_sql", input: { query: "select 2 as two" } }] },
		{ text: "first answer" },
		{ text: "second answer" },
	]);
	const sessionId = await createSession();
	await send(sessionId, "one");
	await send(sessionId, "two");
	const last = scripted.bodies.at(-1)?.messages ?? [];
	expect(last.map((message: any) => message.role)).toEqual([
		"user",
		"assistant",
		"user",
		"assistant",
		"user",
	]);
	expect(last[2].content[0].type).toBe("tool_result");
});

test("a looping script stops at the iteration cap", async () => {
	scripted.load([
		{ tools: [{ name: "run_sql", input: { query: "select 1" } }] },
	]);
	const sessionId = await createSession({ maxToolIterations: 3 });
	await send(sessionId, "loop forever");
	const snap = await snapshot(sessionId);
	const message = assistantOf(snap);
	expect(scripted.bodies).toHaveLength(3);
	expect(itemsOfType(snap, "tool-usage")).toHaveLength(3);
	expect(message.status.type).toBe("terminated");
	expect(message.status.reason.type).toBe("genericError");
	expect(message.status.reason.message).toContain("3 iterations");
	expect(snap.agentState["@platform"].assistantStatus.type).toBe("stopped");
});

test("the default cap applies without a session argument", async () => {
	scripted.load([
		{ tools: [{ name: "run_sql", input: { query: "select 1" } }] },
	]);
	const sessionId = await createSession();
	await send(sessionId, "loop");
	expect(scripted.bodies).toHaveLength(8);
});

test("cancel stops a running tool loop", async () => {
	slow.load([{ tools: [{ name: "run_sql", input: { query: "select 1" } }] }]);
	const sessionId = await createSession({ model: slowModelName });
	await send(sessionId, "loop", "event/async");
	await waitFor(() => slow.bodies.length === 1);
	await call("PUT", `${base}/sessions/${sessionId}/cancel`, {});
	await waitFor(async () => {
		const snap = await snapshot(sessionId);
		return assistantOf(snap).status.type === "terminated";
	});
	const snap = await snapshot(sessionId);
	expect(assistantOf(snap).status).toEqual({
		type: "terminated",
		reason: { type: "interrupted" },
	});
	await new Promise((resolve) => setTimeout(resolve, 500));
	expect(slow.bodies).toHaveLength(1);
});

test("stop event interrupts between iterations", async () => {
	slow.load([{ tools: [{ name: "run_sql", input: { query: "select 1" } }] }]);
	const sessionId = await createSession({ model: slowModelName });
	await send(sessionId, "loop", "event/async");
	await waitFor(() => slow.bodies.length === 1);
	await call("POST", `${base}/sessions/${sessionId}/event`, {
		id: crypto.randomUUID(),
		event: { type: "@platform/stop", payload: {} },
	});
	await waitFor(async () => {
		const snap = await snapshot(sessionId);
		return assistantOf(snap).status.type === "terminated";
	});
	expect(
		assistantOf(await snapshot(sessionId)).status.reason.type,
	).toBe("interrupted");
});
