import { kvGet, kvSet } from "../db";
import { execute } from "../query/executor";
import { limit, scan } from "../query/plan";
import { predict, type TrainedModel } from "./model-training";
import { me, resources } from "./store";

export type Objective = {
	rid: string;
	name: string;
	summary: string;
	description: string;
	status: "ACTIVE" | "ARCHIVED";
	parentRid: string;
	createdBy: string;
	createdAt: string;
	updatedAt: string;
};

type EngineState = {
	objectives: Objective[];
	configs: Array<[string, ObjectiveConfig]>;
	checks: ObjectiveCheck[];
	submissions: Submission[];
};
const stored = await kvGet<EngineState>("foundryml", "objective-engine");
export const objectives: Objective[] = stored?.objectives ?? [];

export const objectiveByRid = (rid: string) =>
	objectives.find((objective) => objective.rid === rid);

export const createObjective = (input: {
	name: string;
	summary?: string;
	description?: string;
	parentRid: string;
}) => {
	const now = new Date().toISOString();
	const rid = `ri.foundry-ml.main.modeling-objective.${crypto.randomUUID()}`;
	const objective: Objective = {
		rid,
		name: input.name,
		summary: input.summary ?? "",
		description: input.description ?? "",
		status: "ACTIVE",
		parentRid: input.parentRid,
		createdBy: me.id,
		createdAt: now,
		updatedAt: now,
	};
	objectives.push(objective);
	resources.push({
		rid,
		name: input.name,
		type: "modeling-objective",
		parent: input.parentRid,
		createdBy: me.id,
		createdAt: now,
		updatedAt: now,
		description: input.summary ?? undefined,
	});
	return objective;
};

export const objectiveMetadata = (objective: Objective) => ({
	objectiveRid: objective.rid,
	status: objective.status,
	summary: objective.summary,
});

export type ObjectiveTask = "regression" | "classification";
export type ObjectiveMetric = "rmse" | "r2" | "accuracy" | "f1" | "auc";
export type SubmissionStatus =
	| "PENDING"
	| "EVALUATING"
	| "PASSED"
	| "FAILED"
	| "ERRORED";

export type ObjectiveConfig = {
	task: ObjectiveTask;
	metric: ObjectiveMetric;
	evaluationDatasetRid: string;
	targetColumn: string;
	positiveLabel?: string;
};

export type CheckComparator = "GT" | "GTE" | "LT" | "LTE" | "EQ";

export type ObjectiveCheck = {
	rid: string;
	objectiveRid: string;
	name: string;
	metric?: ObjectiveMetric;
	comparator?: CheckComparator;
	threshold?: number;
	isDisabled?: boolean;
	createdAt: string;
};

export type CheckResult = {
	checkRid: string;
	name: string;
	metric: ObjectiveMetric;
	comparator: CheckComparator;
	threshold: number;
	value: number | null;
	passed: boolean;
};

export type Submission = {
	rid: string;
	objectiveRid: string;
	name: string;
	modelRid: string;
	modelVersionRid: string;
	status: SubmissionStatus;
	archived: boolean;
	metrics: Record<string, number>;
	checkResults: CheckResult[];
	rowsEvaluated: number;
	rowsSkipped: number;
	error: string | null;
	createdBy: string;
	createdAt: string;
	updatedAt: string;
	evaluatedAt: string | null;
};

export class ObjectiveError extends Error {
	constructor(
		readonly code: string,
		message: string,
	) {
		super(message);
	}
}

export const metricsOfTask: Record<ObjectiveTask, ObjectiveMetric[]> = {
	regression: ["rmse", "r2"],
	classification: ["accuracy", "f1", "auc"],
};

export const higherIsBetter = (metric: ObjectiveMetric) => metric !== "rmse";

export const configs = new Map<string, ObjectiveConfig>(stored?.configs ?? []);
export const checks: ObjectiveCheck[] = stored?.checks ?? [];
export const submissions: Submission[] = stored?.submissions ?? [];
export const saveObjectiveEngine = () => kvSet("foundryml", "objective-engine", {
	objectives,
	configs: [...configs.entries()],
	checks,
	submissions,
});

const allowedTransitions: Record<SubmissionStatus, SubmissionStatus[]> = {
	PENDING: ["EVALUATING"],
	EVALUATING: ["PASSED", "FAILED", "ERRORED"],
	PASSED: ["EVALUATING"],
	FAILED: ["EVALUATING"],
	ERRORED: ["EVALUATING"],
};

export const transition = (
	submission: Submission,
	status: SubmissionStatus,
) => {
	if (submission.archived)
		throw new ObjectiveError(
			"SubmissionArchived",
			"archived submissions cannot change status",
		);
	if (!allowedTransitions[submission.status].includes(status))
		throw new ObjectiveError(
			"InvalidTransition",
			`a ${submission.status} submission cannot become ${status}`,
		);
	submission.status = status;
	submission.updatedAt = new Date().toISOString();
};

export const setConfig = (objectiveRid: string, input: ObjectiveConfig) => {
	if (!objectiveByRid(objectiveRid))
		throw new ObjectiveError("ObjectiveNotFound", "unknown objective");
	if (!metricsOfTask[input.task])
		throw new ObjectiveError("InvalidConfig", `unknown task ${input.task}`);
	if (!metricsOfTask[input.task].includes(input.metric))
		throw new ObjectiveError(
			"InvalidConfig",
			`${input.metric} is not a ${input.task} metric`,
		);
	if (!input.evaluationDatasetRid || !input.targetColumn)
		throw new ObjectiveError(
			"InvalidConfig",
			"an evaluation dataset and target column are required",
		);
	configs.set(objectiveRid, input);
	return input;
};

export const addCheck = (
	objectiveRid: string,
	input: {
		name?: string;
		metric: ObjectiveMetric;
		comparator?: CheckComparator;
		threshold: number;
	},
) => {
	if (!objectiveByRid(objectiveRid))
		throw new ObjectiveError("ObjectiveNotFound", "unknown objective");
	const config = configs.get(objectiveRid);
	if (config && !metricsOfTask[config.task].includes(input.metric))
		throw new ObjectiveError(
			"InvalidCheck",
			`${input.metric} is not a ${config.task} metric`,
		);
	if (typeof input.threshold !== "number" || !Number.isFinite(input.threshold))
		throw new ObjectiveError("InvalidCheck", "the threshold must be a number");
	const check: ObjectiveCheck = {
		rid: `ri.foundry-ml.main.objective-check.${crypto.randomUUID()}`,
		objectiveRid,
		name: input.name ?? `${input.metric} threshold`,
		metric: input.metric,
		comparator:
			input.comparator ?? (higherIsBetter(input.metric) ? "GTE" : "LTE"),
		threshold: input.threshold,
		createdAt: new Date().toISOString(),
	};
	checks.push(check);
	return check;
};

export const addApprovalCheck = (objectiveRid: string, name: string) => {
	const check: ObjectiveCheck = {
		rid: `ri.foundry-ml.main.objective-check.${crypto.randomUUID()}`,
		objectiveRid,
		name,
		createdAt: new Date().toISOString(),
	};
	checks.push(check);
	return check;
};

export const checksOf = (objectiveRid: string) =>
	checks.filter((check) => check.objectiveRid === objectiveRid);

export const submissionByRid = (objectiveRid: string, rid: string) =>
	submissions.find(
		(submission) =>
			submission.rid === rid && submission.objectiveRid === objectiveRid,
	);

export const createSubmission = (
	objectiveRid: string,
	input: { name?: string; modelRid?: string; modelVersionRid: string },
) => {
	if (!objectiveByRid(objectiveRid))
		throw new ObjectiveError("ObjectiveNotFound", "unknown objective");
	if (!input.modelVersionRid)
		throw new ObjectiveError(
			"InvalidSubmission",
			"a model version is required",
		);
	const now = new Date().toISOString();
	const submission: Submission = {
		rid: `ri.foundry-ml.main.submission.${crypto.randomUUID()}`,
		objectiveRid,
		name: input.name ?? input.modelVersionRid,
		modelRid: input.modelRid ?? "",
		modelVersionRid: input.modelVersionRid,
		status: "PENDING",
		archived: false,
		metrics: {},
		checkResults: [],
		rowsEvaluated: 0,
		rowsSkipped: 0,
		error: null,
		createdBy: me.id,
		createdAt: now,
		updatedAt: now,
		evaluatedAt: null,
	};
	submissions.push(submission);
	return submission;
};

export const archiveSubmission = (submission: Submission) => {
	if (submission.status === "EVALUATING")
		throw new ObjectiveError(
			"InvalidTransition",
			"a submission cannot be archived while it is evaluating",
		);
	submission.archived = true;
	submission.updatedAt = new Date().toISOString();
};

export const removeSubmission = (submission: Submission) => {
	const index = submissions.indexOf(submission);
	if (index >= 0) submissions.splice(index, 1);
};

const artifacts = new Map<string, TrainedModel>();

export const registerModelArtifact = (
	modelVersionRid: string,
	model: TrainedModel,
) => {
	artifacts.set(modelVersionRid, model);
};

export type Predictor = (
	modelRid: string,
	modelVersionRid: string,
	row: Record<string, unknown>,
) => Promise<unknown>;

const asNumber = (value: unknown) => {
	const parsed = typeof value === "number" ? value : Number(value);
	return Number.isFinite(parsed) ? parsed : null;
};

const regressionMetrics = (actual: number[], predicted: number[]) => {
	const n = actual.length;
	const mean = actual.reduce((sum, v) => sum + v, 0) / n;
	const ssRes = actual.reduce((sum, v, i) => sum + (v - predicted[i]) ** 2, 0);
	const ssTot = actual.reduce((sum, v) => sum + (v - mean) ** 2, 0);
	return {
		rmse: Math.sqrt(ssRes / n),
		r2: ssTot === 0 ? (ssRes === 0 ? 1 : 0) : 1 - ssRes / ssTot,
	};
};

const f1Macro = (actual: string[], predicted: string[]) => {
	const labels = [...new Set([...actual, ...predicted])];
	const scores = labels.map((label) => {
		let tp = 0;
		let fp = 0;
		let fn = 0;
		for (let i = 0; i < actual.length; i++) {
			const isActual = actual[i] === label;
			const isPredicted = predicted[i] === label;
			if (isActual && isPredicted) tp++;
			else if (isPredicted) fp++;
			else if (isActual) fn++;
		}
		return tp === 0 ? 0 : (2 * tp) / (2 * tp + fp + fn);
	});
	return scores.reduce((sum, v) => sum + v, 0) / scores.length;
};

const auc = (actual: string[], predicted: string[], positive: string) => {
	const scored = actual
		.map((label, i) => ({
			positive: label === positive,
			score: predicted[i] === positive ? 1 : 0,
		}))
		.sort((a, b) => a.score - b.score);
	const positives = scored.filter((item) => item.positive).length;
	const negatives = scored.length - positives;
	if (positives === 0 || negatives === 0)
		throw new ObjectiveError(
			"InvalidEvaluation",
			"auc needs both classes in the evaluation dataset",
		);
	let rankSum = 0;
	let index = 0;
	while (index < scored.length) {
		let end = index;
		while (
			end + 1 < scored.length &&
			scored[end + 1].score === scored[index].score
		)
			end++;
		const rank = (index + end + 2) / 2;
		for (let i = index; i <= end; i++) if (scored[i].positive) rankSum += rank;
		index = end + 1;
	}
	return (
		(rankSum - (positives * (positives + 1)) / 2) / (positives * negatives)
	);
};

export const computeMetrics = (
	config: ObjectiveConfig,
	actual: unknown[],
	predicted: unknown[],
) => {
	if (config.task === "regression") {
		const a = actual.map(asNumber);
		const p = predicted.map(asNumber);
		if (a.some((v) => v === null) || p.some((v) => v === null))
			throw new ObjectiveError(
				"InvalidEvaluation",
				"regression needs numeric targets and predictions",
			);
		return regressionMetrics(a as number[], p as number[]);
	}
	const a = actual.map(String);
	const p = predicted.map(String);
	const positive = config.positiveLabel ?? [...new Set(a)].sort().at(-1) ?? "";
	const result: Record<string, number> = {
		accuracy: a.filter((label, i) => label === p[i]).length / a.length,
		f1: f1Macro(a, p),
	};
	if (new Set(a).size > 1 && a.includes(positive))
		result.auc = auc(a, p, positive);
	return result;
};

const comparisons: Record<
	CheckComparator,
	(value: number, threshold: number) => boolean
> = {
	GT: (value, threshold) => value > threshold,
	GTE: (value, threshold) => value >= threshold,
	LT: (value, threshold) => value < threshold,
	LTE: (value, threshold) => value <= threshold,
	EQ: (value, threshold) => value === threshold,
};

const checkResultsOf = (
	objectiveRid: string,
	metrics: Record<string, number>,
): CheckResult[] =>
	checksOf(objectiveRid).flatMap(
		({ rid, name, metric, comparator, threshold, isDisabled }) => {
			if (isDisabled || !metric || !comparator || threshold === undefined)
				return [];
			const value = metrics[metric] ?? null;
			return [
				{
					checkRid: rid,
					name,
					metric,
					comparator,
					threshold,
					value,
					passed: value !== null && comparisons[comparator](value, threshold),
				},
			];
		},
	);

export const evaluateSubmission = async (
	submission: Submission,
	fallback?: Predictor,
) => {
	const config = configs.get(submission.objectiveRid);
	transition(submission, "EVALUATING");
	submission.error = null;
	try {
		if (!config)
			throw new ObjectiveError(
				"InvalidConfig",
				"the objective has no evaluation configuration",
			);
		const result = await execute(
			limit(scan(config.evaluationDatasetRid), 100_000),
		);
		const columns = result.columns.map((column) => column.name);
		if (!columns.includes(config.targetColumn))
			throw new ObjectiveError(
				"InvalidConfig",
				`the evaluation dataset has no ${config.targetColumn} column`,
			);
		const artifact = artifacts.get(submission.modelVersionRid);
		if (!artifact && !fallback)
			throw new ObjectiveError(
				"ModelNotFound",
				`no model artifact for ${submission.modelVersionRid}`,
			);
		const kept: unknown[] = [];
		const predictions: unknown[] = [];
		for (const row of result.rows as unknown[][]) {
			const record = Object.fromEntries(
				columns.map((name, i) => [name, row[i]]),
			);
			try {
				predictions.push(
					artifact
						? predict(artifact, record)
						: await fallback?.(
								submission.modelRid,
								submission.modelVersionRid,
								record,
							),
				);
				kept.push(record[config.targetColumn]);
			} catch {}
		}
		if (!kept.length)
			throw new ObjectiveError(
				"InvalidEvaluation",
				"the model could not score any evaluation row",
			);
		submission.metrics = computeMetrics(config, kept, predictions);
		submission.rowsEvaluated = kept.length;
		submission.rowsSkipped = result.rows.length - kept.length;
		submission.checkResults = checkResultsOf(
			submission.objectiveRid,
			submission.metrics,
		);
		submission.evaluatedAt = new Date().toISOString();
		transition(
			submission,
			submission.checkResults.every((item) => item.passed)
				? "PASSED"
				: "FAILED",
		);
	} catch (error) {
		submission.error = error instanceof Error ? error.message : String(error);
		submission.metrics = {};
		submission.checkResults = [];
		transition(submission, "ERRORED");
	}
	return submission;
};

export const leaderboard = (
	objectiveRid: string,
	options: { passingOnly?: boolean; metric?: ObjectiveMetric } = {},
) => {
	const metric = options.metric ?? configs.get(objectiveRid)?.metric;
	if (!metric) return [];
	const direction = higherIsBetter(metric) ? -1 : 1;
	return submissions
		.filter(
			(submission) =>
				submission.objectiveRid === objectiveRid &&
				!submission.archived &&
				(submission.status === "PASSED" ||
					(submission.status === "FAILED" && !options.passingOnly)) &&
				metric in submission.metrics,
		)
		.sort(
			(a, b) =>
				direction * (a.metrics[metric] - b.metrics[metric]) ||
				a.createdAt.localeCompare(b.createdAt),
		)
		.map((submission, index) => ({
			rank: index + 1,
			metric,
			value: submission.metrics[metric],
			submission,
		}));
};

export type SubmissionQuery = {
	text?: string;
	exactMatch?: boolean;
	statuses?: SubmissionStatus[];
	modelRid?: string;
	passed?: boolean;
	createdBy?: string;
	dateFromInclusive?: string;
	dateToInclusive?: string;
	includeArchived?: boolean;
	sortBy?: "createdAt" | "name" | ObjectiveMetric;
	descending?: boolean;
	pageSize?: number;
	pageToken?: string;
	matches?: (submission: Submission) => boolean;
};

const pageOf = <T>(
	matches: T[],
	pageSize: number | undefined,
	pageToken: string | undefined,
	fallbackSize: number,
	maxSize: number,
) => {
	const size = Math.min(Math.max(pageSize ?? fallbackSize, 1), maxSize);
	const offset = Math.max(Number(pageToken ?? 0) || 0, 0);
	const end = offset + size;
	return {
		total: matches.length,
		values: matches.slice(offset, end),
		nextPageToken: end < matches.length ? String(end) : null,
	};
};

export const searchSubmissions = (
	objectiveRid: string,
	query: SubmissionQuery,
) => {
	const text = query.text?.toLowerCase() ?? "";
	const sortBy = query.sortBy ?? "createdAt";
	const matches = submissions
		.filter(
			(submission) =>
				submission.objectiveRid === objectiveRid &&
				(query.includeArchived || !submission.archived) &&
				(!query.matches || query.matches(submission)) &&
				(text === "" || (query.exactMatch
					? submission.name.toLowerCase() === text
					: submission.name.toLowerCase().includes(text))) &&
				(!query.statuses?.length ||
					query.statuses.includes(submission.status)) &&
				(!query.modelRid || submission.modelRid === query.modelRid) &&
				(query.passed === undefined ||
					(submission.status === "PASSED") === query.passed) &&
				(!query.createdBy || submission.createdBy === query.createdBy) &&
				(!query.dateFromInclusive ||
					submission.createdAt >= query.dateFromInclusive) &&
				(!query.dateToInclusive ||
					submission.createdAt <= query.dateToInclusive),
		)
		.sort((a, b) => {
			if (sortBy === "name") return a.name.localeCompare(b.name);
			if (sortBy === "createdAt") return a.createdAt.localeCompare(b.createdAt);
			return (
				(a.metrics[sortBy] ?? Number.POSITIVE_INFINITY) -
					(b.metrics[sortBy] ?? Number.POSITIVE_INFINITY) || 0
			);
		});
	if (query.descending) matches.reverse();
	return pageOf(matches, query.pageSize, query.pageToken, 50, 500);
};

export type ObjectiveQuery = {
	text?: string;
	status?: "ACTIVE" | "ARCHIVED";
	pageSize?: number;
	pageToken?: string;
};

export const searchObjectives = (query: ObjectiveQuery) => {
	const text = query.text?.toLowerCase() ?? "";
	const matches = objectives.filter(
		(objective) =>
			objective.status === (query.status ?? "ACTIVE") &&
			(text === "" || objective.name.toLowerCase().includes(text)),
	);
	return pageOf(matches, query.pageSize, query.pageToken, 200, 200);
};
