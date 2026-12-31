import { afterAll, beforeAll, expect, mock, test } from "bun:test";

const recorded: any[] = [];
mock.module("../services/_logic-execution-store", () => ({
	addExecution: (execution: any) => recorded.unshift(execution),
	executions: recorded,
}));

import { migrate } from "../db";
import { createCompletion } from "../lib/llm-completion";
import { echoReply } from "../lib/llm-echo";
import {
	catalog,
	envProviders,
	loadProviders,
	removeProvider,
	saveProvider,
} from "../lib/llm-providers";
import {
	defaultLogicHost,
	executeLogic,
	type LogicHost,
	type Value,
} from "../services/_logic-execution";
import agentEngine from "../services/agent-engine";

const providerId = "echo-test";
const base = "/agent-engine/api";
let echoModel = "";

const str = (value: string): Value => ({ type: "string", string: { value } });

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

const items = (snap: any, type: string) =>
	snap.contextItemOrder
		.map((id: string) => snap.contextItems[id])
		.filter((item: any) => item.type === type);

beforeAll(async () => {
	await migrate();
	await saveProvider({
		id: providerId,
		name: providerId,
		type: "echo",
		baseUrl: "echo://local",
		apiKey: null,
		keyHint: null,
		models: ["echo"],
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
	});
	echoModel =
		catalog().find((model) => model.provider.id === providerId)?.apiName ?? "";
});

afterAll(async () => {
	await removeProvider(providerId);
});

test("env vars add an openai-compatible provider and the offline echo provider", async () => {
	const found = envProviders({
		FOSSANTIR_LLM_BASE_URL: "http://127.0.0.1:9/v1",
		FOSSANTIR_LLM_API_KEY: "sk-test",
		FOSSANTIR_LLM_MODELS: "a, b",
		FOSSANTIR_LLM_ECHO: "1",
	});
	expect(found.map((p) => [p.id, p.type, p.models])).toEqual([
		["env", "openai-compatible", ["a", "b"]],
		["echo", "echo", ["echo"]],
	]);
	expect(found[0].apiKey).toBe("env:FOSSANTIR_LLM_API_KEY");
	expect(envProviders({})).toEqual([]);
	process.env.FOSSANTIR_LLM_ECHO = "1";
	await loadProviders();
	expect(catalog().some((model) => model.provider.id === "echo")).toBe(true);
	delete process.env.FOSSANTIR_LLM_ECHO;
	await loadProviders();
	expect(catalog().some((model) => model.provider.id === providerId)).toBe(true);
});

test("the echo provider answers deterministically and emits tool calls on request", async () => {
	const model = catalog().find((m) => m.apiName === echoModel);
	if (!model) throw new Error("echo model missing");
	const reply = await createCompletion(model, {
		gptChat: { messages: [{ role: "USER", content: "hello there" }] },
	});
	expect(reply.gptChat.choices[0].message.content).toBe("echo: hello there");
	const tools = [{ type: "function", function: { name: "run_sql" } }];
	expect(
		echoReply({
			tools,
			messages: [{ role: "user", content: '/tool run_sql {"query":"select 1"}' }],
		}).call,
	).toEqual({ name: "run_sql", args: { query: "select 1" } });
	expect(
		echoReply({ tools, messages: [{ role: "user", content: "/tool teleport" }] })
			.call,
	).toBeNull();
	expect(
		echoReply({ messages: [{ role: "tool", content: "42" }] }).text,
	).toBe("tool result: 42");
});

test("a Logic function runs an echo llm block between an ontology query and an action", async () => {
	const applied: any[] = [];
	const host: LogicHost = {
		...defaultLogicHost,
		findModel: () => catalog().find((m) => m.apiName === echoModel),
		loadObjects: async () => [
			{
				objectType: "ticket",
				primaryKey: "t1",
				properties: { title: "printer on fire" },
			},
		],
		applyAction: async (request) => {
			applied.push(request);
			return { actionRid: "ri.actions.main.action.1" };
		},
	};
	const ref = (parameterId: string, ...path: string[]): Value => ({
		type: "reference",
		reference: { parameterId, path },
	});
	const out = (id: string): Value => ({
		type: "transformOutput",
		transformOutput: { id, parameterId: "output", path: [] },
	});
	const list = (...elements: Value[]): Value => ({
		type: "composite",
		composite: { type: "list", list: { elements } },
	});
	const struct = (fields: Record<string, Value>): Value => ({
		type: "composite",
		composite: { type: "struct", struct: { fields } },
	});
	const result: any = await executeLogic(
		{
			definition: { id: "triage", arguments: {} },
			implementation: {
				transforms: [
					{
						id: "query",
						transformId: "loadObjects",
						arguments: { objectType: str("ticket") },
					},
					{
						id: "loop",
						transformId: "mapLiteralElements",
						arguments: {
							elements: out("query"),
							lambdaFunction: {
								type: "primitive",
								primitive: {
									type: "lambda",
									lambda: {
										argumentBindings: {
											element: { userDefinedParameterId: "ticket" },
											index: { userDefinedParameterId: "ticketIndex" },
										},
										outputBindings: [
											{
												instantiatedTransformId: "apply",
												outputParameterId: "output",
												lambdaOuterParameterId: "lambdaOutput",
											},
										],
										transforms: [
											{
												id: "summarize",
												transformId: "llmCompletionToLiteral",
												arguments: {
													model: {
														type: "model",
														model: {
															modelIdentifier: {
																languageModelRid: `ri.language-model-service..language-model.${echoModel}`,
															},
														},
													},
													prompts: list(ref("ticket", "properties", "title")),
												},
											},
											{
												id: "apply",
												transformId: "applyAction",
												arguments: {
													actionTypeRid: str("ri.actions.main.action-type.triage"),
													parameters: struct({
														ticketId: ref("ticket", "primaryKey"),
														summary: out("summarize"),
													}),
												},
											},
										],
									},
								},
							},
						},
					},
				],
				outputs: {
					type: "single",
					single: { instantiatedTransformId: "loop", outputParameterId: "output" },
				},
			},
		} as any,
		{},
		undefined,
		{ host },
	);
	expect(result.type).toBe("success");
	expect(applied).toEqual([
		{
			actionTypeRid: "ri.actions.main.action-type.triage",
			parameters: { ticketId: "t1", summary: "echo: printer on fire" },
		},
	]);
	expect(
		result.trace.map((entry: any) => entry.blockType),
	).toEqual(["loadObjects", "mapLiteralElements", "llmCompletionToLiteral", "applyAction"]);
	expect(result.usage.inputTokens).toBeGreaterThan(0);
});

test("an agent session on the echo model calls ontology tools and keeps run history", async () => {
	const created = await call("POST", `${base}/sessions`, {
		agentLocator: {
			type: "agentDefinition",
			agentDefinition: { agentDefinitionRid: "ri.agent-engine.main.definition.echo" },
		},
		arguments: { model: echoModel },
	});
	const sessionId = created.id as string;
	const send = (text: string) =>
		call("POST", `${base}/sessions/${sessionId}/event`, {
			id: crypto.randomUUID(),
			event: {
				type: "@platform/send-user-message",
				payload: { parts: [{ type: "text", text }] },
			},
		});
	await send('/tool query_objects {"objectType":"echo-missing-type"}');
	await send(
		'/tool apply_action {"actionTypeRid":"ri.actions.main.action-type.echo-missing","parameters":{"a":1}}',
	);
	const snap = (await call("PUT", `${base}/sessions/${sessionId}/snapshot`, {}))
		.result.available.snapshot;
	const usages = items(snap, "tool-usage").map((item: any) => item.data.toolName);
	expect(usages).toEqual(["query_objects", "apply_action"]);
	const results = items(snap, "tool-result");
	expect(results).toHaveLength(2);
	const answers = items(snap, "@platform/assistant-message").map(
		(item: any) => item.data,
	);
	expect(answers).toHaveLength(2);
	for (const answer of answers) {
		expect(answer.status).toEqual({ type: "completed" });
		expect(answer.parts.at(-1).text.startsWith("tool result: ")).toBe(true);
	}
	const listed = await call("PUT", `${base}/sessions/metadata/by-id`, {
		ids: [sessionId],
	});
	expect(Object.keys(listed.sessions)).toEqual([sessionId]);
});
