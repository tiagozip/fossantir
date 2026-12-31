import { afterAll, beforeAll, expect, test } from "bun:test";
import { migrate } from "../db";
import { catalog, keyHintOf, removeProvider, saveProvider } from "../lib/llm-providers";
import aipAgents from "../services/aip-agents";
import foundryEvals from "../services/foundry-evals";

const providerId = "evals-agent-target-test";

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

const call = async (service: { handle: (ctx: any) => any }, method: string, path: string, body: unknown = {}) => {
	const url = new URL(`http://localhost${path}`);
	const res = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => body });
	if (!res) throw new Error(`unhandled ${method} ${path}`);
	return res.json();
};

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
		apiKey: "sk-evals-agent",
		keyHint: keyHintOf("sk-evals-agent"),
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

const typed = (value: string) => ({ type: "string", string: { value } });

const runSuite = async (target: Record<string, unknown>) => {
	const created = await call(foundryEvals, "PUT", "/foundry-evals/api/evals/config/v2/create", {
		evaluationSuite: {
			testCases: {
				testCaseDefinitions: [
					{
						type: "static",
						static: { id: "c1", displayName: "case one", providedParameterValues: { prompt: typed("the office is in Oslo"), expected: typed("Oslo") } },
					},
				],
			},
			metrics: { userDefined: [] },
			executionTargets: [{ ...target, evaluators: [{ id: "has", type: "contains" }] }],
		},
	});
	const rid = created.success.rid as string;
	const base = `/foundry-evals/api/evals/execute/v3/${encodeURIComponent(rid)}`;
	const started = await call(foundryEvals, "PUT", `${base}/run`, {});
	for (let i = 0; i < 200; i += 1) {
		const status = await call(foundryEvals, "PUT", `${base}/status`, { executionId: started.executionId });
		if (status.status !== "RUNNING") return status;
		await Bun.sleep(25);
	}
	throw new Error("run did not finish");
};

test("an agent target runs the agent with its tools and scores the answer", async () => {
	const agent = await call(aipAgents, "POST", "/aip-agents/api/agents/create/v2", {
		compassName: "eval agent",
		profile: {
			languageModel: { apiName: modelApiName },
			tools: [{ name: "echo", typed: { type: "function", function: { functionRid: "smoke", version: "1" } } }],
		},
	});
	scripted.load([
		{ tools: [{ name: "echo", input: { parameters: { city: "Oslo" } } }] },
		{ text: "the office is in Oslo" },
	]);
	const status = await runSuite({ type: "agent", agent: { agentRid: agent.agentRid, template: "{{prompt}}" } });
	expect(status.passRate).toBe(1);
	expect(scripted.bodies).toHaveLength(2);
	expect(scripted.bodies[0].tools[0].name).toBe("echo");
});

test("a logic target is the same function call as a function target", async () => {
	const status = await runSuite({
		type: "logic",
		logic: { ridAndVersion: { functionRid: "smoke", functionVersion: "1" }, outputPath: "prompt" },
	});
	expect(status.passRate).toBe(1);
});

test("an agent target without an agent rid stays on the stub runner", async () => {
	const status = await runSuite({ type: "agent", agent: {} });
	expect(status.passRate).toBe(1);
});
