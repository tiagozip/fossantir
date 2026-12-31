import { invalidArgument } from "../lib/conjure";
import { evaluationPipelineOf } from "../lib/evaluation-pipelines";
import { computeMetrics, type ObjectiveMetric, type ObjectiveTask } from "../lib/objectives";
import { persistentArray } from "../lib/persistent-state";
import { type Ctx, json, type Service } from "../router";
import { evaluationConfigOf } from "./foundryml-evaluation-config";

type Run = {
	runRid: string;
	objectiveRid: string;
	versionId: number | null;
	kind: "evaluation" | "metrics" | "pipeline-batch";
	status: "SUCCEEDED" | "QUEUED";
	metrics: Record<string, number>;
	request: unknown;
	createdAt: string;
};
const prefix = "/foundry-ml/api/evaluations/run/v1/objective";
const { values: runs, save } = await persistentArray<Run>("foundryml-evaluation-runs", "runs");
const configOf = (stored: unknown) => {
	const config = (stored ?? {}) as { task?: ObjectiveTask; metric?: ObjectiveMetric; evaluationType?: string; evaluationDatasetRid?: string; targetColumn?: string };
	const task: ObjectiveTask = config.task ?? (config.evaluationType === "REGRESSION" ? "regression" : "classification");
	const metric: ObjectiveMetric = config.metric ?? (task === "regression" ? "rmse" : "accuracy");
	return { task, metric, evaluationDatasetRid: config.evaluationDatasetRid ?? "", targetColumn: config.targetColumn ?? "" };
};
const create = async (input: Omit<Run, "runRid" | "createdAt">) => {
	const run = { ...input, runRid: `ri.foundry-ml.main.evaluation-run.${crypto.randomUUID()}`, createdAt: new Date().toISOString() };
	runs.push(run);
	await save();
	return run;
};
const metricRun = async (objectiveRid: string, versionId: number, kind: "evaluation" | "metrics", body: { actual?: unknown[]; predicted?: unknown[] }) => {
	if (!Array.isArray(body.actual) || !Array.isArray(body.predicted) || body.actual.length !== body.predicted.length || !body.actual.length)
		return invalidArgument();
	const version = evaluationConfigOf(objectiveRid, versionId);
	if (!version) return invalidArgument();
	const config = configOf(version.config);
	if (config.task !== "regression" && config.task !== "classification") return invalidArgument();
	try {
		const metrics = computeMetrics(config, body.actual, body.predicted);
		return json(await create({ objectiveRid, versionId, kind, status: "SUCCEEDED", metrics, request: body }));
	} catch {
		return invalidArgument();
	}
};
const handle = async ({ path, method, body }: Ctx) => {
	if (method !== "POST") return undefined;
	const match = /^\/([^/]+)\/evaluation\/(?:pipeline\/run\/batch|([^/]+)\/(run-metrics|run))$/.exec(path.slice(prefix.length));
	if (!match) return undefined;
	const [, encodedObjectiveRid, version, action] = match;
	const objectiveRid = decodeURIComponent(encodedObjectiveRid);
	const input = (await body()) ?? {};
	if (version === undefined) {
		const inference = Array.isArray(input.inferencePipelineLocators) ? input.inferencePipelineLocators : [];
		const metrics = Array.isArray(input.metricsPipelineLocators) ? input.metricsPipelineLocators : [];
		if (!inference.length && !metrics.length) return invalidArgument();
		for (const locator of inference) if (!evaluationPipelineOf(objectiveRid, "inference", locator)) return invalidArgument();
		for (const locator of metrics) if (!evaluationPipelineOf(objectiveRid, "metrics", locator)) return invalidArgument();
		return json(await create({ objectiveRid, versionId: null, kind: "pipeline-batch", status: "QUEUED", metrics: {}, request: input }));
	}
	const versionId = Number(decodeURIComponent(version));
	if (!Number.isSafeInteger(versionId) || versionId < 1) return invalidArgument();
	return metricRun(objectiveRid, versionId, action === "run" ? "evaluation" : "metrics", input);
};

export default { name: "foundryml-evaluation-runs", prefix, handle } satisfies Service;
