import { describe, expect, test, mock } from "bun:test";

const stored: any[] = [];
mock.module("../services/_logic-execution-store", () => ({
	addExecution: (e: any) => stored.unshift(e),
	executions: stored,
}));

import { executeLogic, logicSocketData, type LogicFunction } from "../services/_logic-execution";
import { fallbackUser } from "../lib/current-user";
import logicApp from "../services/logic-app";
import { logicTransforms } from "../services/_logic-contracts";

const fn: LogicFunction = {
	definition: { id: "demo", arguments: { order: {} } },
	implementation: {
		transforms: [
			{
				id: "message",
				transformId: "inlineStringFormat",
				arguments: {
					content: {
						type: "composite",
						composite: {
							type: "list",
							list: {
								elements: [
									{
										type: "computableLiteral",
										computableLiteral: {
											type: "literal",
											literal: { type: "string", string: { value: "Review " } },
										},
									},
									{ type: "reference", reference: { parameterId: "order" } },
								],
							},
						},
					},
				},
			},
		],
		outputs: {
			type: "single",
			single: {
				instantiatedTransformId: "message",
				outputParameterId: "output",
			},
		},
	},
};

describe("Logic text execution", () => {
	test("combines literals with the supplied input", async () => {
		const result = await executeLogic(fn, {
			order: {
				type: "literal",
				literal: { type: "string", string: { value: "order 1" } },
			},
		});
		expect(result.success.returnValue.literal.string?.value).toBe(
			"Review order 1",
		);
	});
	test("resolves prior block outputs", async () => {
		const chained = structuredClone(fn);
		chained.implementation.transforms.push({
			id: "final",
			transformId: "inlineStringFormat",
			arguments: {
				content: {
					type: "composite",
					composite: {
						type: "list",
						list: {
							elements: [
								{
									type: "computableLiteral",
									computableLiteral: {
										type: "transformOutput",
										transformOutput: { id: "message", parameterId: "output" },
									},
								},
							],
						},
					},
				},
			},
		});
		chained.implementation.outputs.single = {
			instantiatedTransformId: "final",
			outputParameterId: "output",
		};
		const result = await executeLogic(chained, {
			order: { type: "string", string: { value: "order 2" } },
		});
		expect(result.success.returnValue.literal.string?.value).toBe("Review order 2");
	});
	test("rejects missing inputs and cyclic references", async () => {
		const result1 = await executeLogic(fn, {});
		expect(result1.type).toBe("notExecutable");
		
		const result2 = await executeLogic(fn, {
			order: { type: "reference", reference: { parameterId: "order" } },
		});
		expect(result2.type).toBe("notExecutable");
	});
	test("rejects unsupported transforms and missing output blocks", async () => {
		const unsupported = structuredClone(fn);
		unsupported.implementation.transforms[0].transformId = "llmToLiteral";
		const result1 = await executeLogic(unsupported, {});
		expect(result1.type).toBe("notExecutable");
		
		const missing = structuredClone(fn);
		missing.implementation.outputs.single = {
			instantiatedTransformId: "missing",
			outputParameterId: "output",
		};
		const result2 = await executeLogic(missing, {
			order: { type: "string", string: { value: "order 1" } },
		});
		expect(result2.type).toBe("notExecutable");
	});

	test("runs grouped transforms and binds their outputs", async () => {
		const grouped = structuredClone(fn);
		grouped.implementation.groupedTransforms = [
			{
				definition: { id: "transform-group:1" },
				innerTransforms: structuredClone(fn.implementation.transforms),
				innerGroups: [],
				outputBindings: [
					{
						innerInstantiatedTransformId: "message",
						innerOutputParameterId: "output",
						outerParameterId: "text",
					},
				],
			},
		];
		grouped.implementation.transforms = [
			{
				id: "call",
				transformId: "transform-group:1",
				arguments: {
					order: { type: "reference", reference: { parameterId: "order" } },
				},
			},
		];
		grouped.implementation.outputs.single = {
			instantiatedTransformId: "call",
			outputParameterId: "text",
		};
		const messages: any[] = [];
		const result = await executeLogic(
			grouped,
			{ order: { type: "string", string: { value: "g1" } } },
			{ pushMessage: (m) => messages.push(m) },
		);
		expect(result.success.returnValue.literal.string?.value).toBe("Review g1");
		const exits = messages.filter((m) => m.type === "exitTransform");
		expect(exits.map((m) => m.exitTransform.transform)).toEqual([
			"message",
			"call",
		]);
		expect(messages[0].enterTransform.transform).toBe("call");
	});
	test("rejects grouped transforms with a missing binding or input", async () => {
		const grouped = structuredClone(fn);
		grouped.implementation.groupedTransforms = [
			{
				definition: { id: "transform-group:2" },
				innerTransforms: structuredClone(fn.implementation.transforms),
				outputBindings: [
					{
						innerInstantiatedTransformId: "nope",
						innerOutputParameterId: "output",
						outerParameterId: "text",
					},
				],
			},
		];
		grouped.implementation.transforms = [
			{
				id: "call",
				transformId: "transform-group:2",
				arguments: {
					order: { type: "reference", reference: { parameterId: "order" } },
				},
			},
		];
		grouped.implementation.outputs.single = {
			instantiatedTransformId: "call",
			outputParameterId: "text",
		};
		const missing = await executeLogic(grouped, {});
		expect(missing.type).toBe("notExecutable");
		expect(missing.notExecutable.checkError.argumentErrors.length).toBe(1);
		const result = await executeLogic(grouped, {
			order: { type: "string", string: { value: "x" } },
		});
		expect(result.type).toBe("notExecutable");
		expect(
			result.notExecutable.checkError.transforms.call.error.errors[0].type,
		).toBe("transformOutputDoesNotExist");
	});
	test("runs getLogicExecutionId and advertises it", async () => {
		const id = structuredClone(fn);
		id.implementation.transforms = [
			{ id: "who", transformId: "getLogicExecutionId", arguments: {} },
		];
		id.implementation.outputs.single = {
			instantiatedTransformId: "who",
			outputParameterId: "output",
		};
		const result = await executeLogic(id, {}, {
			pushMessage: () => {},
			executionId: "exec-1",
		});
		expect(result.success.returnValue.literal.string?.value).toBe("exec-1");
		expect(logicTransforms.map((t) => t.id)).toContain("getLogicExecutionId");
	});
	test("lists recorded executions newest first with paging", async () => {
		for (const [executionId, executionStartTimestamp] of [
			["a", "2026-01-01T00:00:01.000Z"],
			["b", "2026-01-01T00:00:03.000Z"],
			["c", "2026-01-01T00:00:02.000Z"],
		])
			stored.push({
				executionId,
				logicRid: "rid",
				functionId: "fn",
				versionId: "draft",
				executionStartTimestamp,
				arguments: {},
				debugMessages: [],
			});
		const page = async (payload: unknown) => {
			const url = new URL(
				"http://localhost/eddie-logic-executor/api/telemetry/get-executions-page-for-function/rid/fn",
			);
			const response = await logicApp.handle({
				path: url.pathname,
				url,
				method: "POST",
				req: new Request(url, { method: "POST" }),
				body: async () => payload,
			} as never);
			const data = (await response?.json()) as { executions: any[] };
			return data.executions.map((e) => e.executionId);
		};
		expect(await page({ direction: "TIMESTAMP_DESCENDING" })).toEqual([
			"b",
			"c",
			"a",
		]);
		expect(
			await page({
				direction: "TIMESTAMP_DESCENDING",
				startPoint: { type: "executionId", executionId: "b" },
				pageSize: 1,
			}),
		).toEqual(["c"]);
		expect(await page({ direction: "TIMESTAMP_ASCENDING", pageSize: 2 })).toEqual(
			["a", "c"],
		);
	});
});

describe("Logic run history", () => {
	test("records the executing user and owning logic for socket runs", async () => {
		stored.length = 0;
		const user = { ...fallbackUser, id: "user-run-history" };
		const sent: string[] = [];
		const ws = { send: (m: string) => sent.push(m), close: () => {} } as any;
		await logicSocketData(user).message(
			ws,
			JSON.stringify({
				type: "execute",
				execute: {
					function: fn,
					scope: "ri.logic.main.logic.history",
					arguments: {
						order: { type: "literal", literal: { type: "string", string: { value: "o9" } } },
					},
				},
			}),
		);
		expect(sent.some((m) => m.includes("Review o9"))).toBe(true);
		const res = await logicApp.handle({
			req: new Request("http://localhost/x", { method: "POST" }),
			url: new URL("http://localhost/x"),
			path: "/eddie-logic-executor/api/telemetry/ri.logic.main.logic.history/demo/get-executions-page-for-function",
			method: "POST",
			body: async () => ({ pageSize: 10 }),
		});
		const page = (await res?.json()) as any;
		expect(page.executions[0].userId).toBe("user-run-history");
		expect(page.executions[0].callerRid).toBe("ri.logic.main.logic.history");
	});
});
