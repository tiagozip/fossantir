import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { conjureRequest } from "./helpers/conjure-request";

const configService = "/foundry-ml/api";
const runService = configService;

const objectiveRid = `ri.foundry-ml.main.objective.${crypto.randomUUID()}`;
const call = async (
	base: string,
	template: string,
	body: unknown,
	params: Record<string, string> = {},
) => {
	const path = template.replace(/\{([^}]+)\}/g, (_, name) =>
		encodeURIComponent(params[name] ?? objectiveRid),
	);
	return conjureRequest("POST", `${base}${path}`, body);
};

test("versioned evaluation runs compute and persist real metrics", async () => {
	const version = await (
		await call(
			configService,
			"/evaluations/v1/objective/{objectiveRid}/configuration",
			{ task: "regression", metric: "rmse" },
		)
	).json();
	expect(
		(
			await call(
				runService,
				"/evaluations/run/v1/objective/{objectiveRid}/evaluation/{versionId}/run",
				{},
				{ versionId: "invalid" },
			)
		).status,
	).toBe(400);
	const params = { versionId: String(version.versionMetadata.versionId) };
	const body = { actual: [1, 3], predicted: [2, 4] };
	const evaluate = await call(
		runService,
		"/evaluations/run/v1/objective/{objectiveRid}/evaluation/{versionId}/run",
		body,
		params,
	);
	expect(evaluate.status).toBe(200);
	const evaluation = await evaluate.json();
	expect(evaluation.metrics.rmse).toBe(1);
	const metric = await call(
		runService,
		"/evaluations/run/v1/objective/{objectiveRid}/evaluation/{versionId}/run-metrics",
		{ actual: [1, 3], predicted: [1, 3] },
		params,
	);
	expect(metric.status).toBe(200);
	const result = await metric.json();
	expect(result.metrics.rmse).toBe(0);
	expect(result.runRid).not.toBe(evaluation.runRid);
	expect(
		(
			await call(
				runService,
				"/evaluations/run/v1/objective/{objectiveRid}/evaluation/{versionId}/run-metrics",
				{ actual: [1], predicted: [] },
				params,
			)
		).status,
	).toBe(400);
	const stored = await kvGet<
		Array<{ runRid: string; metrics: Record<string, number> }>
	>("foundryml-evaluation-runs", "runs");
	expect(
		stored?.find((run) => run.runRid === evaluation.runRid)?.metrics.rmse,
	).toBe(1);
	expect(stored?.find((run) => run.runRid === result.runRid)).toMatchObject({
		objectiveRid,
		versionId: version.versionMetadata.versionId,
		kind: "metrics",
		status: "SUCCEEDED",
		metrics: { rmse: 0 },
	});
	const classification = await (
		await call(
			configService,
			"/evaluations/v1/objective/{objectiveRid}/configuration",
			{ task: "classification", metric: "accuracy" },
		)
	).json();
	const classified = await call(
		runService,
		"/evaluations/run/v1/objective/{objectiveRid}/evaluation/{versionId}/run",
		{
			actual: ["yes", "no", "yes", "no"],
			predicted: ["yes", "no", "no", "no"],
		},
		{ versionId: String(classification.versionMetadata.versionId) },
	);
	expect(classified.status).toBe(200);
	expect((await classified.json()).metrics.accuracy).toBe(0.75);
	const oldVersion = await call(
		runService,
		"/evaluations/run/v1/objective/{objectiveRid}/evaluation/{versionId}/run-metrics",
		body,
		params,
	);
	expect(oldVersion.status).toBe(200);
	expect((await oldVersion.json()).metrics.rmse).toBe(1);
	expect(
		(
			await call(
				runService,
				"/evaluations/run/v1/objective/{objectiveRid}/evaluation/{versionId}/run",
				body,
				{
					versionId: String(version.versionMetadata.versionId),
					objectiveRid: `${objectiveRid}-missing`,
				},
			)
		).status,
	).toBe(400);
});

test("pipeline batch validates locators and persists a queued request", async () => {
	const data = await (
		await call(
			configService,
			"/evaluations/v1/objective/{objectiveRid}/evaluation-data",
			{ dataset: "dataset-one" },
		)
	).json();
	const inference = {
		submissionRid: "submission-a",
		evaluationDataConfigId: data.evaluationDataConfigId,
	};
	const metrics = {
		...inference,
		objectiveEvaluatorLocator: { id: "eval", version: 1 },
	};
	await call(
		configService,
		"/evaluations/v1/objective/{objectiveRid}/evaluation-pipelines/inference/batchGet",
		{ locators: [inference] },
	);
	await call(
		configService,
		"/evaluations/v1/objective/{objectiveRid}/evaluation-pipelines/metrics/batchGet",
		{ locators: [metrics] },
	);
	const path =
		"/evaluations/run/v1/objective/{objectiveRid}/evaluation/pipeline/run/batch";
	const input = {
		inferencePipelineLocators: [inference],
		metricsPipelineLocators: [metrics],
	};
	const response = await call(runService, path, input);
	expect(response.status).toBe(200);
	const run = await response.json();
	expect(run.status).toBe("QUEUED");
	expect(run.request).toEqual(input);
	const stored = await kvGet<Array<{ runRid: string; request: unknown }>>(
		"foundryml-evaluation-runs",
		"runs",
	);
	expect(stored?.find((entry) => entry.runRid === run.runRid)).toMatchObject({
		objectiveRid,
		kind: "pipeline-batch",
		status: "QUEUED",
		request: input,
	});
	expect(
		(
			await call(runService, path, {
				inferencePipelineLocators: [{ ...inference, submissionRid: "unknown" }],
			})
		).status,
	).toBe(400);
	expect(
		(
			await call(runService, path, {
				metricsPipelineLocators: [{ ...metrics, submissionRid: "unknown" }],
			})
		).status,
	).toBe(400);
	expect(
		(
			await call(runService, path, input, {
				objectiveRid: `${objectiveRid}-missing`,
			})
		).status,
	).toBe(400);
	const afterInvalid = await kvGet<Array<{ runRid: string }>>(
		"foundryml-evaluation-runs",
		"runs",
	);
	expect(afterInvalid).toHaveLength(stored?.length ?? 0);
});
