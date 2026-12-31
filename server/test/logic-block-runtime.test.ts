import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";

mock.module("../services/_logic-execution-store", () => ({
	addExecution: () => {},
	executions: [],
}));

import type { CatalogModel } from "../lib/llm-providers";
import {
	defaultLogicHost,
	executeLogic,
	type LogicFunction,
	type LogicHost,
	type LogicObject,
	matchesFilters,
	type Transform,
	type Value,
} from "../services/_logic-execution";
import { logicTransforms } from "../services/_logic-contracts";
import { type FakeProvider, startFakeProvider } from "./llm-fake-provider";

let fake: FakeProvider;
beforeAll(() => {
	fake = startFakeProvider();
});
afterAll(() => fake.stop());

const str = (value: string): Value => ({ type: "string", string: { value } });
const num = (value: number): Value => ({ type: "number", number: { value } });
const bool = (value: boolean): Value => ({ type: "boolean", boolean: { value } });
const json = (value: unknown): Value => ({ type: "json", json: { value } });
const ref = (parameterId: string, ...path: string[]): Value => ({
	type: "reference",
	reference: { parameterId, path },
});
const out = (id: string, parameterId = "output", ...path: string[]): Value => ({
	type: "transformOutput",
	transformOutput: { id, parameterId, path },
});
const list = (...elements: Value[]): Value => ({
	type: "composite",
	composite: { type: "list", list: { elements } },
});
const struct = (fields: Record<string, Value>): Value => ({
	type: "composite",
	composite: { type: "struct", struct: { fields } },
});
const filter = (property: string, operator: string, value: Value): Value =>
	struct({ property: str(property), operator: str(operator), value });
const lambda = (
	transforms: Transform[],
	outputs: { id: string; param?: string }[] = [],
	argument?: string,
): Value => ({
	type: "primitive",
	primitive: {
		type: "lambda",
		lambda: {
			argumentBindings: argument
				? {
						element: { userDefinedParameterId: argument },
						index: { userDefinedParameterId: `${argument}Index` },
					}
				: {},
			outputBindings: outputs.map(({ id, param }) => ({
				instantiatedTransformId: id,
				outputParameterId: param ?? "output",
				lambdaOuterParameterId: "lambdaOutput",
			})),
			transforms,
		},
	},
});
const block = (
	id: string,
	transformId: string,
	args: Record<string, Value>,
): Transform => ({ id, transformId, arguments: args });
const logic = (transforms: Transform[], outputId: string): LogicFunction => ({
	definition: { id: "demo", arguments: {} },
	implementation: {
		transforms,
		outputs: {
			type: "single",
			single: { instantiatedTransformId: outputId, outputParameterId: "output" },
		},
	},
});

const model = (): CatalogModel => ({
	rid: "ri.language-model-service..language-model.fake-abcde12345",
	apiName: "fake-abcde12345",
	modelId: "fake-claude",
	displayName: "Fake",
	provider: {
		id: "fake",
		name: "Fake",
		type: "anthropic",
		baseUrl: fake.url,
		apiKey: "test-key",
		keyHint: null,
		models: ["fake-claude"],
		createdAt: "",
		updatedAt: "",
	},
});
const modelArgument: Value = {
	type: "model",
	model: {
		modelIdentifier: {
			languageModelRid: "ri.language-model-service..language-model.fake-abcde12345",
		},
	},
};

const seedOrders = (): LogicObject[] => [
	{ objectType: "order", primaryKey: "o1", properties: { customer: "ada", status: "open", amount: 250 } },
	{ objectType: "order", primaryKey: "o2", properties: { customer: "bob", status: "open", amount: 40 } },
	{ objectType: "order", primaryKey: "o3", properties: { customer: "cy", status: "open", amount: 120 } },
	{ objectType: "order", primaryKey: "o4", properties: { customer: "di", status: "closed", amount: 500 } },
];

const makeHost = (overrides: Partial<LogicHost> = {}) => {
	const orders = seedOrders();
	const calls: { actionTypeRid: string; parameters: Record<string, unknown> }[] = [];
	const host: LogicHost = {
		findModel: () => model(),
		complete: (found, prompt) => defaultLogicHost.complete(found, prompt),
		loadObjects: async (query) =>
			orders
				.filter((order) => order.objectType === query.objectType)
				.filter((order) => matchesFilters(order, query.filters))
				.slice(0, query.limit),
		applyAction: async (request) => {
			calls.push(request);
			const target = orders.find(
				(order) => order.primaryKey === request.parameters.orderId,
			);
			if (!target) throw new Error(`order ${request.parameters.orderId} not found`);
			target.properties.status = request.parameters.status;
			target.properties.summary = request.parameters.summary;
			return { actionRid: `ri.actions.main.action.${calls.length}` };
		},
		executeFunction: async (request) => ({
			echoed: request.parameters,
			version: request.version ?? "latest",
		}),
		...overrides,
	};
	return { host, orders, calls };
};

const reviewLoop = (actionRid = "ri.actions.main.action-type.review-order") => [
	block("query", "loadObjects", {
		objectType: str("order"),
		filters: list(
			filter("status", "eq", str("open")),
			filter("amount", "gte", num(100)),
		),
	}),
	block("loop", "mapLiteralElements", {
		elements: out("query"),
		lambdaFunction: lambda(
			[
				block("describe", "formatTemplate", {
					template: str("Order {{id}} for {{customer}}"),
					values: struct({
						id: ref("order", "primaryKey"),
						customer: ref("order", "properties", "customer"),
					}),
				}),
				block("summarize", "llmCompletionToLiteral", {
					model: modelArgument,
					prompts: list(out("describe")),
				}),
				block("apply", "applyAction", {
					actionTypeRid: str(actionRid),
					parameters: struct({
						orderId: ref("order", "primaryKey"),
						status: str("reviewed"),
						summary: out("summarize"),
					}),
				}),
			],
			[{ id: "apply" }],
			"order",
		),
	}),
];

describe("Logic block runtime", () => {
	test("runs query, loop, llm and apply action blocks and traces every block", async () => {
		const { host, orders, calls } = makeHost();
		const result = await executeLogic(
			logic(reviewLoop(), "loop"),
			{},
			undefined,
			{ host },
		);

		expect(result.type).toBe("success");
		expect(calls.map((call) => call.parameters.orderId)).toEqual(["o1", "o3"]);
		const byKey = Object.fromEntries(
			orders.map((order) => [order.primaryKey, order.properties]),
		);
		expect(byKey.o1.status).toBe("reviewed");
		expect(byKey.o1.summary).toBe("Fake claude says: Order o1 for ada");
		expect(byKey.o3.status).toBe("reviewed");
		expect(byKey.o3.summary).toBe("Fake claude says: Order o3 for cy");
		expect(byKey.o2.status).toBe("open");
		expect(byKey.o4.status).toBe("closed");

		const returned = (result as any).success.returnValue.literal;
		expect(returned.composite.list.elements).toHaveLength(2);

		const { trace } = result as any;
		expect(trace.map((entry: any) => `${entry.transformId}:${entry.blockType}`)).toEqual([
			"query:loadObjects",
			"loop:mapLiteralElements",
			"describe:formatTemplate",
			"summarize:llmCompletionToLiteral",
			"apply:applyAction",
			"describe:formatTemplate",
			"summarize:llmCompletionToLiteral",
			"apply:applyAction",
		]);
		expect(trace.every((entry: any) => entry.status === "success")).toBe(true);
		expect(trace[0].inputs.objectType).toBe("order");
		expect(trace[0].output).toHaveLength(2);
		expect(trace[2]).toMatchObject({ parent: "loop", iteration: 0, depth: 1 });
		expect(trace[2].output).toBe("Order o1 for ada");
		expect(trace[5]).toMatchObject({ parent: "loop", iteration: 1 });
		expect(trace[3].tokens).toEqual({ inputTokens: 20, outputTokens: 9 });
		expect(trace[4].inputs.parameters).toMatchObject({ orderId: "o1", status: "reviewed" });
		expect(trace[4].output).toEqual({ actionRid: "ri.actions.main.action.1" });
		expect(trace.every((entry: any) => entry.durationMs >= 0)).toBe(true);
		expect((result as any).usage).toEqual({ inputTokens: 40, outputTokens: 18 });
		expect(fake.seen.filter((call) => call.path === "/v1/messages")).toHaveLength(2);
	});

	test("a failed action stops the loop, marks the loop failed and writes nothing further", async () => {
		const { host, orders, calls } = makeHost({
			applyAction: async (request) => {
				calls.push(request);
				throw new Error("action rejected");
			},
		});
		const result = (await executeLogic(
			logic(
				[
					...reviewLoop(),
					block("after", "applyAction", {
						actionTypeRid: str("ri.actions.main.action-type.review-order"),
						parameters: struct({ orderId: str("o4"), status: str("reviewed") }),
					}),
				],
				"loop",
			),
			{},
			undefined,
			{ host },
		)) as any;

		expect(result.type).toBe("notExecutable");
		expect(calls).toHaveLength(1);
		expect(orders.map((order) => order.properties.status)).toEqual([
			"open",
			"open",
			"open",
			"closed",
		]);
		const status = (id: string) =>
			result.trace.find((entry: any) => entry.transformId === id);
		expect(result.trace.filter((entry: any) => entry.transformId === "apply")).toHaveLength(1);
		expect(status("apply")).toMatchObject({ status: "failed", error: "action rejected" });
		expect(status("loop")).toMatchObject({ status: "failed", error: "Iteration 0 failed" });
		expect(status("after").status).toBe("skipped");
		expect(result.notExecutable.checkError.transforms.apply.error.errors[0].generic.message).toBe(
			"action rejected",
		);
		expect(result.notExecutable.checkError.transforms.loop).toBeDefined();
	});

	test("typed llm output is parsed and validated, with one correction retry", async () => {
		const replies = ["not json at all", '```json\n{"risk":"high","score":0.9}\n```'];
		const prompts: string[] = [];
		const { host } = makeHost({
			complete: async (_, prompt) => {
				prompts.push(prompt);
				return { text: replies.shift() ?? "", inputTokens: 5, outputTokens: 3 };
			},
		});
		const schema = json({
			type: "object",
			properties: {
				risk: { type: "string", enum: ["low", "high"] },
				score: { type: "number" },
			},
		});
		const result = (await executeLogic(
			logic(
				[
					block("classify", "llmCompletionToLiteral", {
						model: modelArgument,
						prompts: list(str("Rate this order")),
						outputType: schema,
					}),
				],
				"classify",
			),
			{},
			undefined,
			{ host },
		)) as any;
		expect(result.type).toBe("success");
		expect(result.success.returnValue.literal.json.value).toEqual({
			risk: "high",
			score: 0.9,
		});
		expect(prompts).toHaveLength(2);
		expect(prompts[0]).toContain("Respond with only JSON matching this schema");
		expect(prompts[1]).toContain("rejected because the answer is not valid JSON");
		expect(result.trace[0].tokens).toEqual({ inputTokens: 10, outputTokens: 6 });
		expect(result.trace[0].output).toEqual({ risk: "high", score: 0.9 });
	});

	test("typed llm output that never validates fails the block", async () => {
		const { host } = makeHost({
			complete: async () => ({ text: '{"risk":"extreme"}', inputTokens: 1, outputTokens: 1 }),
		});
		const result = (await executeLogic(
			logic(
				[
					block("classify", "llmCompletionToLiteral", {
						model: modelArgument,
						prompts: list(str("Rate")),
						outputType: json({
							type: "object",
							properties: { risk: { type: "string", enum: ["low", "high"] } },
						}),
						allowCorrections: bool(false),
					}),
				],
				"classify",
			),
			{},
			undefined,
			{ host },
		)) as any;
		expect(result.type).toBe("notExecutable");
		expect(result.trace[0].error).toBe(
			"LLM output does not match the output type: $.risk must be one of low, high",
		);
	});

	test("if else runs only the selected branch", async () => {
		const branchLogic = (amount: number) =>
			logic(
				[
					block("check", "compareLiterals", {
						left: num(amount),
						operator: str("gte"),
						right: num(100),
					}),
					block("decide", "conditionalBlock", {
						condition: out("check"),
						thenBlock: lambda(
							[
								block("flag", "applyAction", {
									actionTypeRid: str("ri.actions.main.action-type.review-order"),
									parameters: struct({ orderId: str("o2"), status: str("flagged") }),
								}),
							],
							[{ id: "flag" }],
						),
						elseBlock: lambda(
							[block("label", "formatTemplate", { template: str("small order") })],
							[{ id: "label" }],
						),
					}),
				],
				"decide",
			);

		const big = makeHost();
		const bigResult = (await executeLogic(branchLogic(500), {}, undefined, {
			host: big.host,
		})) as any;
		expect(bigResult.type).toBe("success");
		expect(big.calls).toHaveLength(1);
		expect(bigResult.trace.map((entry: any) => entry.transformId)).toEqual([
			"check",
			"decide",
			"flag",
		]);
		expect(bigResult.trace[2]).toMatchObject({ parent: "decide" });

		const small = makeHost();
		const smallResult = (await executeLogic(branchLogic(5), {}, undefined, {
			host: small.host,
		})) as any;
		expect(smallResult.success.returnValue.literal.string.value).toBe("small order");
		expect(small.calls).toHaveLength(0);
		expect(smallResult.trace.map((entry: any) => entry.transformId)).toEqual([
			"check",
			"decide",
			"label",
		]);
	});

	test("conditional value picks the first true condition and falls back to the default", async () => {
		const pick = (amount: number) =>
			logic(
				[
					block("big", "compareLiterals", {
						left: num(amount),
						operator: str("gt"),
						right: num(100),
					}),
					block("mid", "compareLiterals", {
						left: num(amount),
						operator: str("gt"),
						right: num(10),
					}),
					block("tier", "computableLiteralConditional", {
						conditions: list(out("big"), out("mid")),
						values: list(str("large"), str("medium")),
						defaultValue: str("small"),
					}),
				],
				"tier",
			);
		const { host } = makeHost();
		const tiers = [];
		for (const amount of [500, 50, 1]) {
			const result = (await executeLogic(pick(amount), {}, undefined, { host })) as any;
			tiers.push(result.success.returnValue.literal.string.value);
		}
		expect(tiers).toEqual(["large", "medium", "small"]);
	});

	test("object set blocks filter lazily and execute functions return their result", async () => {
		const { host } = makeHost();
		const result = (await executeLogic(
			logic(
				[
					block("set", "createObjectSet", { objectType: str("order") }),
					block("open", "filterObjectSet", {
						objectSet: out("set"),
						conditions: list(filter("status", "eq", str("open"))),
					}),
					block("count", "objectSetSize", { objectSet: out("open") }),
					block("call", "executeFunction", {
						functionRid: str("ri.function-registry.main.function.demo"),
						parameters: struct({ open: out("count") }),
					}),
				],
				"call",
			),
			{},
			undefined,
			{ host },
		)) as any;
		expect(result.type).toBe("success");
		expect(result.success.returnValue.literal.json.value).toEqual({
			echoed: { open: 3 },
			version: "latest",
		});
		expect(result.trace.find((entry: any) => entry.transformId === "count").output).toBe(3);
	});

	test("a missing input stops side effects and reports the failed block", async () => {
		const { host, calls } = makeHost();
		const result = (await executeLogic(
			logic(
				[
					block("describe", "formatTemplate", {
						template: str("Order {{id}}"),
						values: struct({ id: ref("orderId") }),
					}),
					block("apply", "applyAction", {
						actionTypeRid: str("ri.actions.main.action-type.review-order"),
						parameters: struct({ orderId: out("describe") }),
					}),
				],
				"apply",
			),
			{},
			undefined,
			{ host },
		)) as any;
		expect(result.type).toBe("notExecutable");
		expect(calls).toHaveLength(0);
		expect(result.notExecutable.checkError.argumentErrors).toHaveLength(1);
		expect(result.trace.map((entry: any) => entry.status)).toEqual(["failed", "skipped"]);
	});

	test("block definitions are advertised to the editor", () => {
		const ids = logicTransforms.map((transform) => transform.id);
		for (const id of [
			"loadObjects",
			"applyAction",
			"executeFunction",
			"conditionalBlock",
			"mapLiteralElements",
			"formatTemplate",
		])
			expect(ids).toContain(id);
	});

	test("an llm block with tools queries objects and applies actions through the echo provider", async () => {
		const echo = (): CatalogModel => ({
			...model(),
			apiName: "echo",
			modelId: "echo",
			provider: { ...model().provider, id: "echo", type: "echo", baseUrl: "echo://local", apiKey: null, models: ["echo"] },
		});
		const { host, orders, calls } = makeHost({ findModel: echo });
		const run = async (prompt: string) =>
			(await executeLogic(
				logic(
					[
						block("agent", "llmCompletionToLiteral", {
							model: modelArgument,
							prompts: list(str(prompt)),
							tools: list(str("query_objects"), str("apply_action")),
						}),
					],
					"agent",
				),
				{},
				undefined,
				{ host },
			)) as any;
		const queried = await run('/tool query_objects {"objectType":"order","filters":[{"property":"amount","operator":"gte","value":200}]}');
		expect(queried.type).toBe("success");
		expect(queried.trace[0].toolCalls[0].name).toBe("query_objects");
		expect(queried.success.returnValue.literal.string.value).toContain('"primaryKey":"o1"');
		expect(queried.success.returnValue.literal.string.value).not.toContain('"primaryKey":"o2"');
		const applied = await run('/tool apply_action {"actionTypeRid":"ri.actions.main.action-type.review-order","parameters":{"orderId":"o2","status":"reviewed"}}');
		expect(applied.type).toBe("success");
		expect(calls).toHaveLength(1);
		expect(orders.find((order) => order.primaryKey === "o2")?.properties.status).toBe("reviewed");
		expect(applied.trace[0].toolCalls[0].isError).toBe(false);
	});
});
