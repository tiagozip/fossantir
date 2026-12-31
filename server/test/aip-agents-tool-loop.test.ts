import { afterAll, beforeAll, expect, test } from "bun:test";
import { migrate } from "../db";
import { catalog, keyHintOf, removeProvider, saveProvider } from "../lib/llm-providers";
import { toolsForProfile } from "../lib/agent-session-run";
import aipAgents from "../services/aip-agents";

const providerId = "aip-agents-tool-loop-test";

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

const call = async (method: string, suffix: string, value: unknown = {}) => {
	const url = new URL(`http://localhost/aip-agents/api${suffix}`);
	const response = await aipAgents.handle({
		req: new Request(url),
		url,
		path: url.pathname,
		method,
		body: async () => value,
	});
	if (!response) throw new Error(`unhandled ${method} ${suffix}`);
	return response;
};

const userInput = (text: string) => ({
	type: "contextualPlainText",
	contextualPlainText: { text },
});

let scripted: ReturnType<typeof startScripted>;
let modelApiName = "";

beforeAll(async () => {
	await migrate();
	scripted = startScripted();
	await saveProvider({
		id: providerId,
		name: providerId,
		type: "anthropic",
		baseUrl: scripted.url,
		apiKey: "sk-aip-agents-loop",
		keyHint: keyHintOf("sk-aip-agents-loop"),
		models: ["scripted"],
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
	});
	modelApiName = catalog().find((m) => m.provider.id === providerId)?.apiName ?? "";
});

afterAll(async () => {
	await removeProvider(providerId);
	scripted.stop();
});

const newSession = async (profile: Record<string, unknown>) => {
	const agent = await (
		await call("POST", "/agents/create/v2", {
			compassName: `loop agent ${crypto.randomUUID().slice(0, 6)}`,
			profile: { languageModel: { apiName: modelApiName }, ...profile },
		})
	).json();
	const session = await (await call("PUT", `/sessions/${agent.agentRid}/create`, {})).json();
	return { agentRid: agent.agentRid as string, sessionRid: session.sessionRid as string };
};

const functionTool = {
	name: "echo tool",
	description: "echo the parameters",
	typed: { type: "function", function: { functionRid: "smoke", version: "1.0.0" } },
};

test("a profile with tools maps to a registry the model can call", () => {
	const registry = toolsForProfile({
		tools: [
			functionTool,
			{ name: "apply it", typed: { type: "action", action: { actionTypeRid: "ri.action.x" } } },
			{ typed: { type: "objectContext", objectContext: { objectTypes: ["Employee", { objectTypeId: "Office" }] } } },
			{ typed: { type: "command", command: { commandId: "c" } } },
		],
	});
	expect(registry.map((tool) => tool.name)).toEqual(["echo_tool", "apply_it", "query_objects"]);
	expect(registry[2].schema.properties.objectType.enum).toEqual(["Employee", "Office"]);
});

test("a session turn runs the profile tools and records the steps", async () => {
	const { agentRid, sessionRid } = await newSession({ tools: [functionTool] });
	scripted.load([
		{ tools: [{ name: "echo_tool", input: { parameters: { city: "Oslo" } } }] },
		{ text: "the function returned Oslo" },
	]);
	const result = await (
		await call("POST", `/sessions/${agentRid}/${sessionRid}/continue`, {
			messageId: "m1",
			userInput: userInput("where is the office"),
		})
	).json();
	expect(result.result.sessionBoard.markdown.markdown).toBe("the function returned Oslo");
	expect(result.result.toolCalls).toHaveLength(1);
	expect(result.result.toolCalls[0].name).toBe("echo_tool");
	expect(JSON.parse(result.result.toolCalls[0].output)).toMatchObject({
		executionResult: { success: { returnValue: { city: "Oslo" } } },
	});
	expect(scripted.bodies).toHaveLength(2);
	expect(scripted.bodies[0].tools.map((tool: any) => tool.name)).toEqual(["echo_tool"]);
	const followUp = scripted.bodies[1].messages.at(-1);
	expect(followUp.content[0].type).toBe("tool_result");
});

test("streaming emits the text of every model turn and keeps the tool calls", async () => {
	const { agentRid, sessionRid } = await newSession({ tools: [functionTool] });
	scripted.load([
		{ text: "checking. ", tools: [{ name: "echo_tool", input: { parameters: { n: 1 } } }] },
		{ text: "done" },
	]);
	const response = await call("POST", `/sessions/${agentRid}/${sessionRid}/continue/stream`, {
		messageId: "s1",
		userInput: userInput("run it"),
	});
	expect(await response.text()).toBe("checking. done");
	const loaded = await (await call("GET", `/sessions/v2/${sessionRid}/get-session`)).json();
	expect(loaded.sessionTree.nodes.s1.result.sessionBoard.markdown.markdown).toBe("checking. done");
	expect(loaded.sessionTree.nodes.s1.result.toolCalls[0].name).toBe("echo_tool");
});

test("a second turn replays the earlier turns to the model", async () => {
	const { agentRid, sessionRid } = await newSession({});
	scripted.load([{ text: "first answer" }, { text: "second answer" }]);
	await call("POST", `/sessions/${agentRid}/${sessionRid}/continue`, {
		messageId: "h1",
		userInput: userInput("first question"),
	});
	await call("POST", `/sessions/${agentRid}/${sessionRid}/continue`, {
		nodeId: "h1",
		messageId: "h2",
		userInput: userInput("second question"),
	});
	const sent = scripted.bodies[1].messages.map((m: any) => m.content.map((c: any) => c.text).join(""));
	expect(sent).toEqual(["first question", "first answer", "second question"]);
	expect(scripted.bodies[1].tools).toBeUndefined();
});

test("a failing tool goes back to the model as an error result", async () => {
	const { agentRid, sessionRid } = await newSession({
		tools: [{ name: "fn", typed: { type: "function", function: { functionRid: "ri.missing.fn", version: "1" } } }],
	});
	scripted.load([{ tools: [{ name: "fn", input: {} }] }, { text: "could not run it" }]);
	const result = await (
		await call("POST", `/sessions/${agentRid}/${sessionRid}/continue`, {
			messageId: "e1",
			userInput: userInput("try"),
		})
	).json();
	expect(result.result.toolCalls[0].isError).toBe(true);
	expect(result.result.sessionBoard.markdown.markdown).toBe("could not run it");
	expect(scripted.bodies[1].messages.at(-1).content[0].is_error).toBe(true);
});
