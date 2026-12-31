import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { catalog, removeProvider, saveProvider } from "../lib/llm-providers";
import type { Ctx } from "../router";
import foundryEvals from "../services/foundry-evals";
import { type FakeProvider, startFakeProvider } from "./llm-fake-provider";

type Json = ReturnType<typeof JSON.parse>;

const base = "/foundry-evals/api/evals";

const call = async (path: string, body: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const res = await foundryEvals.handle({
		path,
		url,
		method: "PUT",
		req: new Request(url, { method: "PUT", body: JSON.stringify(body) }),
		body: async () => body,
	} satisfies Ctx);
	if (!res) throw new Error(`unhandled ${path}`);
	return { status: res.status, data: (await res.json()) as Json };
};

const execute = (suiteRid: string, op: string, body: unknown = {}) =>
	call(`${base}/execute/v3/${encodeURIComponent(suiteRid)}/${op}`, body);

const waitFor = async (suiteRid: string, executionId: string) => {
	for (let i = 0; i < 200; i += 1) {
		const { data } = await execute(suiteRid, "status", { executionId });
		if (data.status !== "RUNNING") return data;
		await Bun.sleep(25);
	}
	throw new Error("run did not finish");
};

const typed = (value: string | number) =>
	typeof value === "number"
		? { type: "double", double: { value } }
		: { type: "string", string: { value } };

const testCase = (
	id: string,
	text: string,
	expected: string,
	judge: number,
) => ({
	type: "static",
	static: {
		id,
		displayName: `case ${id}`,
		providedParameterValues: {
			text: typed(text),
			expected: typed(expected),
			judge: typed(judge),
		},
	},
});

let fake: FakeProvider;
let modelApiName = "";

beforeAll(async () => {
	fake = startFakeProvider();
	await saveProvider({
		id: "evals-fake",
		name: "Evals fake",
		type: "anthropic",
		baseUrl: fake.url,
		apiKey: "sk-test-key-123456",
		keyHint: "sk-…3456",
		models: ["fake-claude"],
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
	});
	modelApiName =
		catalog().find((model) => model.provider.id === "evals-fake")?.apiName ??
		"";
});

afterAll(async () => {
	await removeProvider("evals-fake");
	fake.stop();
});

const echoTarget = {
	type: "function",
	function: {
		ridAndVersion: { functionRid: "smoke", functionVersion: "1.0.0" },
		outputPath: "text",
	},
};

const evaluators = (caseSensitive: boolean) => [
	{ id: "exact", name: "Exact match", type: "exactMatch", caseSensitive },
	{ id: "has", name: "Contains", type: "contains" },
	{
		id: "judge",
		name: "Judge",
		type: "llmJudge",
		model: modelApiName,
		prompt: "SCORE: {{input.judge}}",
	},
];

const createSuite = async (
	testCases: unknown[],
	target: Record<string, unknown>,
	evaluatorList: unknown[],
) => {
	const created = await call(`${base}/config/v2/create`, {
		evaluationSuite: {
			testCases: { testCaseDefinitions: testCases },
			metrics: { userDefined: [] },
			executionTargets: [{ ...target, evaluators: evaluatorList }],
		},
	});
	expect(created.status).toBe(200);
	return created.data.success.rid as string;
};

describe("evaluation suite runner", () => {
	test("runs six cases with three evaluators, scores them, and compares runs", async () => {
		const suiteRid = await createSuite(
			[
				testCase("c1", "alpha", "alpha", 1),
				testCase("c2", "beta", "beta", 1),
				testCase("c3", "Gamma", "gamma", 1),
				testCase("c4", "delta ray", "delta", 1),
				testCase("c5", "eps", "eps", 0.5),
				testCase("c6", "zeta", "zeta", 1),
			],
			echoTarget,
			evaluators(true),
		);

		const started = await execute(suiteRid, "run", {});
		expect(started.status).toBe(200);
		const executionId = started.data.executionId as string;
		const finalStatus = await waitFor(suiteRid, executionId);
		expect(finalStatus.status).toBe("SUCCEEDED");
		expect(finalStatus.passRate).toBe(0.5);
		expect(finalStatus.meanScore).toBeCloseTo(0.8056, 3);
		expect(finalStatus.finishedTestCases).toBe(6);

		const cases = await execute(suiteRid, "testCases", { executionId });
		const byId = Object.fromEntries(
			cases.data.testCaseExecutionResults.map((r: Json) => [
				r.testCaseId,
				r,
			]),
		);
		expect(Object.keys(byId)).toHaveLength(6);
		expect(byId.c1.score).toBe(1);
		expect(byId.c1.expected).toBe("alpha");
		expect(byId.c1.actual).toBe("alpha");
		expect(byId.c1.outcomeCategory).toBe("PASSED");
		expect(byId.c3.metricScores).toEqual({ exact: 0, has: 0, judge: 1 });
		expect(byId.c3.score).toBeCloseTo(0.3333, 4);
		expect(byId.c3.outcomeCategory).toBe("FAILED");
		expect(byId.c4.metricScores).toEqual({ exact: 0, has: 1, judge: 1 });
		expect(byId.c5.metricScores.judge).toBe(0.5);
		expect(byId.c5.score).toBeCloseTo(0.8333, 4);
		expect(byId.c6.outcomeCategory).toBe("PASSED");
		expect(typeof byId.c1.latencyMs).toBe("number");
		expect(fake.seen.filter((s) => s.path === "/v1/messages").length).toBe(6);

		const summary = await execute(suiteRid, "summary", { executionId });
		const metadata = summary.data.summary.permissionGranted;
		expect(metadata.testCaseAggregations.outcomeCounts.outcomeCounts.PASS).toBe(3);
		expect(metadata.testCaseAggregations.outcomeCounts.outcomeCounts.FAIL).toBe(3);
		expect(metadata.evaluatorScores.exact).toBeCloseTo(4 / 6, 3);
		expect(metadata.evaluatorScores.has).toBeCloseTo(5 / 6, 3);
		expect(metadata.evaluatorScores.judge).toBeCloseTo(5.5 / 6, 3);

		const second = await execute(suiteRid, "run", {
			executionTarget: { ...echoTarget, evaluators: evaluators(false) },
		});
		const secondId = second.data.executionId as string;
		expect((await waitFor(suiteRid, secondId)).status).toBe("SUCCEEDED");

		const compared = await execute(suiteRid, "compare", {
			baseExecutionId: executionId,
			headExecutionId: secondId,
		});
		expect(compared.status).toBe(200);
		expect(compared.data.base.passRate).toBe(0.5);
		expect(compared.data.head.passRate).toBe(0.5);
		expect(compared.data.improved).toBe(1);
		expect(compared.data.regressed).toBe(0);
		expect(compared.data.unchanged).toBe(5);
		const c3 = compared.data.cases.find(
			(c: Json) => c.testCaseId === "c3",
		);
		expect(c3.change).toBe("improved");
		expect(c3.scoreDelta).toBeCloseTo(0.3334, 3);
		expect(compared.data.meanScoreDelta).toBeCloseTo(0.0556, 3);

		const rerun = await execute(suiteRid, "rerun", { executionId });
		expect(rerun.data.rerunOf).toBe(executionId);
		const rerunId = rerun.data.executionId as string;
		expect((await waitFor(suiteRid, rerunId)).meanScore).toBeCloseTo(0.8056, 3);
		const same = await execute(suiteRid, "compare", {
			executionIds: [executionId, rerunId],
		});
		expect(same.data.unchanged).toBe(6);
		expect(same.data.passRateDelta).toBe(0);

		const history = await execute(suiteRid, "history", {});
		expect(history.data.executions).toHaveLength(3);
	});

	test("polls a run that is still in progress and can cancel it", async () => {
		const suiteRid = await createSuite(
			Array.from({ length: 6 }, (_, i) => testCase(`s${i}`, "x", "x", 1)),
			echoTarget,
			evaluators(true),
		);
		const slow = startFakeProvider(0, { delayMs: 60 });
		await saveProvider({
			id: "evals-slow",
			name: "Evals slow",
			type: "anthropic",
			baseUrl: slow.url,
			apiKey: "sk-test-key-123456",
			keyHint: "sk-…3456",
			models: ["fake-claude"],
			createdAt: "2026-01-01T00:00:00.000Z",
			updatedAt: "2026-01-01T00:00:00.000Z",
		});
		const slowModel =
			catalog().find((model) => model.provider.id === "evals-slow")?.apiName ??
			"";
		try {
			const started = await execute(suiteRid, "run", {
				executionTarget: {
					...echoTarget,
					evaluators: [
						{ id: "judge", type: "llmJudge", model: slowModel, prompt: "SCORE: 1" },
					],
				},
			});
			const executionId = started.data.executionId as string;
			expect(started.data.status).toBe("RUNNING");
			const early = await execute(suiteRid, "status", { executionId });
			expect(early.data.status).toBe("RUNNING");
			const canceled = await execute(suiteRid, "cancel", { executionId });
			expect(canceled.data.canceled).toBe(true);
			const done = await waitFor(suiteRid, executionId);
			expect(done.status).toBe("CANCELED");
			expect(done.finishedTestCases).toBeLessThan(6);
		} finally {
			await removeProvider("evals-slow");
			slow.stop();
		}
	});

	test("scores regex, numeric tolerance and json schema evaluators", async () => {
		const suiteRid = await createSuite(
			[
				{
					type: "static",
					static: {
						id: "ok",
						displayName: "ok",
						providedParameterValues: {
							text: typed('{"name":"ada","age":36}'),
							expected: typed("36"),
						},
					},
				},
				{
					type: "static",
					static: {
						id: "bad",
						displayName: "bad",
						providedParameterValues: {
							text: typed('{"name":7}'),
							expected: typed("36"),
						},
					},
				},
			],
			echoTarget,
			[
				{ id: "rx", type: "regex", pattern: "^\\{.*\\}$" },
				{
					id: "schema",
					type: "jsonSchema",
					schema: {
						type: "object",
						required: ["name", "age"],
						properties: { name: { type: "string" }, age: { type: "integer" } },
					},
				},
			],
		);
		const started = await execute(suiteRid, "run", {});
		const executionId = started.data.executionId as string;
		await waitFor(suiteRid, executionId);
		const cases = await execute(suiteRid, "testCases", { executionId });
		const [ok, bad] = cases.data.testCaseExecutionResults;
		expect(ok.metricScores).toEqual({ rx: 1, schema: 1 });
		expect(bad.metricScores).toEqual({ rx: 1, schema: 0 });
		expect(bad.outcomeCategory).toBe("FAILED");

		const numericSuite = await createSuite(
			[
				{
					type: "static",
					static: {
						id: "near",
						displayName: "near",
						providedParameterValues: { text: typed("10.04"), expected: typed("10") },
					},
				},
				{
					type: "static",
					static: {
						id: "far",
						displayName: "far",
						providedParameterValues: { text: typed("11"), expected: typed("10") },
					},
				},
			],
			echoTarget,
			[{ id: "num", type: "numericTolerance", tolerance: 0.05 }],
		);
		const numeric = await execute(numericSuite, "run", {});
		const numericId = numeric.data.executionId as string;
		const numericStatus = await waitFor(numericSuite, numericId);
		expect(numericStatus.passRate).toBe(0.5);
	});

	test("runs an llm prompt target and a trained model target", async () => {
		const promptSuite = await createSuite(
			[testCase("p1", "hello", "hello", 1)],
			{
				type: "prompt",
				prompt: { model: modelApiName, template: "Say {{text}}" },
			},
			[{ id: "has", type: "contains" }],
		);
		const prompt = await execute(promptSuite, "run", {});
		const promptId = prompt.data.executionId as string;
		expect((await waitFor(promptSuite, promptId)).passRate).toBe(1);
		const promptCases = await execute(promptSuite, "testCases", {
			executionId: promptId,
		});
		expect(promptCases.data.testCaseExecutionResults[0].actual).toBe(
			"Fake claude says: Say hello",
		);

		const rows = Array.from({ length: 20 }, (_, i) => [i, 3 * i + 2]);
		const modelCase = (id: string, x: number, y: number) => ({
			type: "static",
			static: {
				id,
				displayName: id,
				providedParameterValues: { x: typed(x), expected: typed(y) },
			},
		});
		const modelSuite = await createSuite(
			[modelCase("m1", 5, 17), modelCase("m2", 7, 100)],
			{
				type: "model",
				model: {
					training: {
						task: "regression",
						columns: ["x", "y"],
						rows,
						options: { target: "y", features: ["x"] },
					},
				},
			},
			[{ id: "tol", type: "numericTolerance", tolerance: 0.5 }],
		);
		const model = await execute(modelSuite, "run", {});
		const modelId = model.data.executionId as string;
		expect((await waitFor(modelSuite, modelId)).passRate).toBe(0.5);
		const modelCases = await execute(modelSuite, "testCases", {
			executionId: modelId,
		});
		expect(modelCases.data.testCaseExecutionResults[0].actual).toBeCloseTo(17, 3);
	});

	test("records target errors as errored cases", async () => {
		const suiteRid = await createSuite(
			[testCase("e1", "x", "x", 1)],
			{
				type: "function",
				function: {
					ridAndVersion: {
						functionRid: "ri.function-registry.main.function.missing",
						functionVersion: "1.0.0",
					},
				},
			},
			[{ id: "exact", type: "exactMatch" }],
		);
		const started = await execute(suiteRid, "run", {});
		const executionId = started.data.executionId as string;
		const status = await waitFor(suiteRid, executionId);
		expect(status.status).toBe("SUCCEEDED");
		expect(status.passRate).toBe(0);
		const cases = await execute(suiteRid, "testCases", { executionId });
		const [result] = cases.data.testCaseExecutionResults;
		expect(result.outcomeCategory).toBe("ERRORED");
		expect(result.error).toContain("FunctionNotFound");
		expect(result.score).toBe(0);
	});
});
