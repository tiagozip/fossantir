import { kvGet, kvWriter } from "../db";
import { WRITE } from "../lib/access";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { assertJobAccess, buildAccessible, jobAccessible } from "../lib/spark-job-access";
import { type ReporterStage, reporterJob, reporterResources } from "../lib/spark-reporter-store";
import { json, type Service } from "../router";
import { jobResponse } from "./_spark-reporter-jobs";
import { planResponse } from "./_spark-reporter-plans";
import { runs } from "./job-tracker";

type Run = ReturnType<typeof runs>[number];

export const sparkVersion = "3.5.0-fossantir";

export type SparkEnvironment = {
	javaVersion: string;
	scalaVersion: string;
	sparkProperties: Record<string, string>;
};

export type SparkJob = {
	jobId: number;
	name: string;
	submittedAt: string;
	completedAt?: string;
	stageIds: number[];
	status: "RUNNING" | "SUCCEEDED" | "FAILED";
};

export type SparkStage = {
	stageId: number;
	attemptId: number;
	name: string;
	status: "ACTIVE" | "COMPLETE" | "FAILED" | "PENDING";
	submittedAt?: string;
	completedAt?: string;
};

export type SparkTask = {
	taskId: number;
	stageId: number;
	attemptId: number;
	executorId: string;
	host: string;
	status: "RUNNING" | "SUCCESS" | "FAILED" | "KILLED";
	launchedAt: string;
	durationMs: number;
	inputBytes?: number;
	shuffleReadBytes?: number;
	shuffleWriteBytes?: number;
};

export type SparkSqlExecution = {
	id: number;
	description: string;
	status: "RUNNING" | "COMPLETED" | "FAILED";
	submittedAt: string;
	durationMs: number;
	jobIds: number[];
};

export type SparkRunReport = {
	applicationId: string;
	name: string;
	user: string;
	sparkVersion: string;
	completed: boolean;
	startedAt: string;
	finishedAt?: string;
	environment: SparkEnvironment;
	jobs: SparkJob[];
	stages: SparkStage[];
	tasks: SparkTask[];
	sql: SparkSqlExecution[];
};

const UNSET_TIME = "1970-01-01T00:00:00.000Z";

const text = (value: unknown, fallback = "") =>
	typeof value === "string" ? value : fallback;

const list = <T>(value: unknown): T[] => (Array.isArray(value) ? value : []);

const span = (start: string, end?: string) =>
	end ? Math.max(0, Date.parse(end) - Date.parse(start)) : 0;

const countWhere = <T>(items: T[], predicate: (item: T) => boolean) =>
	items.filter(predicate).length;

const sumOf = <T>(items: T[], pick: (item: T) => number | undefined) =>
	items.reduce((total, item) => total + (pick(item) ?? 0), 0);

const earliest = (times: string[]) =>
	times.reduce<string | undefined>(
		(min, time) => (min === undefined || Date.parse(time) < Date.parse(min) ? time : min),
		undefined,
	);

const environmentOf = (value: unknown): SparkEnvironment => {
	const env = (value ?? {}) as Partial<SparkEnvironment>;
	return {
		javaVersion: text(env.javaVersion),
		scalaVersion: text(env.scalaVersion),
		sparkProperties: env.sparkProperties ?? {},
	};
};

export const parseSparkRun = (body: unknown): SparkRunReport | undefined => {
	const raw = (body ?? {}) as Record<string, unknown>;
	const applicationId = text(raw.applicationId);
	const startedAt = text(raw.startedAt);
	if (!applicationId || !startedAt) return undefined;
	const finishedAt = text(raw.finishedAt) || undefined;
	return {
		applicationId,
		name: text(raw.name, applicationId),
		user: text(raw.user),
		sparkVersion: text(raw.sparkVersion, sparkVersion),
		completed: raw.completed === true,
		startedAt,
		finishedAt,
		environment: environmentOf(raw.environment),
		jobs: list<SparkJob>(raw.jobs),
		stages: list<SparkStage>(raw.stages),
		tasks: list<SparkTask>(raw.tasks),
		sql: list<SparkSqlExecution>(raw.sql),
	};
};

const PREFIX = "/spark-reporter/api";
const JOB_RID_SEGMENTS = 4;

const locatorOf = (jobId: string) => jobId.startsWith("ri.")
	? jobId.split(".").slice(JOB_RID_SEGMENTS).join(".")
	: jobId;

const runFor = (key: string): Run | undefined =>
	runs().find((run) => {
		const locator = locatorOf(run.jobId);
		return key === locator || key.startsWith(`${locator}.`);
	});

const reportsStore = new Map<string, SparkRunReport>();

for (const report of (await kvGet<SparkRunReport[]>("spark-reporter", "applications")) ?? []) {
	reportsStore.set(report.applicationId, report);
}

const saveReports = kvWriter("spark-reporter", "applications", () => [
	...reportsStore.values(),
]);

export const sparkReports = (): SparkRunReport[] => [...reportsStore.values()];

export const recordSparkRun = (report: SparkRunReport) => {
	reportsStore.set(report.applicationId, report);
	return saveReports();
};

const jobView = (report: SparkRunReport, job: SparkJob) => {
	const tasks = report.tasks.filter((task) => job.stageIds.includes(task.stageId));
	const stages = report.stages.filter((stage) => job.stageIds.includes(stage.stageId));
	const completed = countWhere(tasks, (task) => task.status === "SUCCESS");
	return {
		jobId: job.jobId,
		name: job.name,
		description: job.name,
		submissionTime: job.submittedAt,
		completionTime: job.completedAt,
		stageIds: job.stageIds,
		status: job.status,
		numTasks: tasks.length,
		numActiveTasks: countWhere(tasks, (task) => task.status === "RUNNING"),
		numCompletedTasks: completed,
		numSkippedTasks: 0,
		numFailedTasks: countWhere(tasks, (task) => task.status === "FAILED"),
		numKilledTasks: countWhere(tasks, (task) => task.status === "KILLED"),
		numCompletedIndices: completed,
		numActiveStages: countWhere(stages, (stage) => stage.status === "ACTIVE"),
		numCompletedStages: countWhere(stages, (stage) => stage.status === "COMPLETE"),
		numSkippedStages: 0,
		numFailedStages: countWhere(stages, (stage) => stage.status === "FAILED"),
		killedTasksSummary: {},
	};
};

const stageView = (report: SparkRunReport, stage: SparkStage) => {
	const tasks = report.tasks.filter(
		(task) => task.stageId === stage.stageId && task.attemptId === stage.attemptId,
	);
	return {
		status: stage.status,
		stageId: stage.stageId,
		attemptId: stage.attemptId,
		numTasks: tasks.length,
		numActiveTasks: countWhere(tasks, (task) => task.status === "RUNNING"),
		numCompleteTasks: countWhere(tasks, (task) => task.status === "SUCCESS"),
		numFailedTasks: countWhere(tasks, (task) => task.status === "FAILED"),
		numKilledTasks: countWhere(tasks, (task) => task.status === "KILLED"),
		submissionTime: stage.submittedAt,
		firstTaskLaunchedTime: earliest(tasks.map((task) => task.launchedAt)),
		completionTime: stage.completedAt,
		executorRunTime: sumOf(tasks, (task) => task.durationMs),
		inputBytes: sumOf(tasks, (task) => task.inputBytes),
		outputBytes: 0,
		shuffleReadBytes: sumOf(tasks, (task) => task.shuffleReadBytes),
		shuffleWriteBytes: sumOf(tasks, (task) => task.shuffleWriteBytes),
		name: stage.name,
		description: stage.name,
		details: "",
		schedulingPool: "default",
		rddIds: [],
		accumulatorUpdates: [],
		killedTasksSummary: {},
		resourceProfileId: 0,
	};
};

const executorViews = (report: SparkRunReport) => {
	const byExecutor = new Map<string, SparkTask[]>();
	for (const task of report.tasks) {
		byExecutor.set(task.executorId, [...(byExecutor.get(task.executorId) ?? []), task]);
	}
	return [...byExecutor].map(([id, tasks]) => ({
		id,
		hostPort: tasks[0]?.host ?? "",
		isActive: !report.completed,
		rddBlocks: 0,
		memoryUsed: 0,
		diskUsed: 0,
		totalCores: 0,
		maxTasks: 0,
		activeTasks: countWhere(tasks, (task) => task.status === "RUNNING"),
		failedTasks: countWhere(tasks, (task) => task.status === "FAILED"),
		completedTasks: countWhere(tasks, (task) => task.status === "SUCCESS"),
		totalTasks: tasks.length,
		totalDuration: sumOf(tasks, (task) => task.durationMs),
		totalGCTime: 0,
		totalInputBytes: sumOf(tasks, (task) => task.inputBytes),
		totalShuffleRead: sumOf(tasks, (task) => task.shuffleReadBytes),
		totalShuffleWrite: sumOf(tasks, (task) => task.shuffleWriteBytes),
		isBlacklisted: false,
		maxMemory: 0,
		addTime: earliest(tasks.map((task) => task.launchedAt)) ?? report.startedAt,
		removeTime: report.completed ? report.finishedAt : undefined,
		executorLogs: {},
		attributes: {},
		resources: {},
		resourceProfileId: 0,
		isExcluded: false,
		excludedInStages: [],
	}));
};

const sqlView = (report: SparkRunReport) => {
	const statusOfJob = new Map(report.jobs.map((job) => [job.jobId, job.status]));
	const idsWith = (ids: number[], status: SparkJob["status"]) =>
		ids.filter((id) => statusOfJob.get(id) === status);
	return report.sql.map((execution) => ({
		id: execution.id,
		status: execution.status,
		description: execution.description,
		planDescription: "",
		submissionTime: execution.submittedAt,
		duration: execution.durationMs,
		runningJobIds: idsWith(execution.jobIds, "RUNNING"),
		successJobIds: idsWith(execution.jobIds, "SUCCEEDED"),
		failedJobIds: idsWith(execution.jobIds, "FAILED"),
		nodes: [],
		edges: [],
	}));
};

export const sparkApplicationViews = (report: SparkRunReport) => ({
	info: {
		id: report.applicationId,
		name: report.name,
		attempts: [
			{
				startTime: report.startedAt,
				endTime: report.finishedAt ?? UNSET_TIME,
				lastUpdated: report.finishedAt ?? report.startedAt,
				duration: span(report.startedAt, report.finishedAt),
				sparkUser: report.user,
				completed: report.completed,
				appSparkVersion: report.sparkVersion,
				startTimeEpoch: Date.parse(report.startedAt),
				endTimeEpoch: report.finishedAt ? Date.parse(report.finishedAt) : 0,
				lastUpdatedEpoch: Date.parse(report.finishedAt ?? report.startedAt),
			},
		],
	},
	jobs: report.jobs.map((job) => jobView(report, job)),
	stages: report.stages.map((stage) => stageView(report, stage)),
	executors: executorViews(report),
	environment: {
		runtime: {
			javaVersion: report.environment.javaVersion,
			javaHome: "",
			scalaVersion: report.environment.scalaVersion,
		},
		sparkProperties: Object.entries(report.environment.sparkProperties),
		hadoopProperties: [],
		systemProperties: [],
		metricsProperties: [],
		classpathEntries: [],
		resourceProfiles: [],
	},
	sql: sqlView(report),
});

const pageSize = 50;

const progressFor = async (key: string) => {
	const id = locatorOf(key);
	if (!(await jobAccessible(id))) return undefined;
	const job = await reporterJob(id);
	const run = runFor(id);
	if (!job && !run) return undefined;
	return {
		jobGroupMetadata: {
			jobId: run?.jobId ?? id,
			resourceChannel: null,
			...job?.metadata,
			...(job?.started !== undefined && {started:job.started}),
			...(job?.finished !== undefined && {finished:job.finished}),
			...(job?.owningRid && {owningRid:job.owningRid}),
			...(job?.transactions !== undefined && {transactions:job.transactions}),
		},
		jobGroupProgress: {
			isProgressComplete: job?.isFinished ?? (run !== undefined && ["SUCCEEDED", "FAILED", "CANCELED"].includes(run.status)),
			stageProgress: job?.stages ?? {},
		},
	};
};

const levelProgress = (stages: Record<string, ReporterStage[]>) => Object.fromEntries(
	Object.entries(stages).map(([stage, attempts]) => [stage, attempts.at(-1)]),
);

const batch = async (body: unknown, lookup: (id: string) => Promise<unknown>) => {
	const ids = [...new Set(list<unknown>(body).filter((id): id is string => typeof id === "string"))];
	const entries = await Promise.all(ids.map(async id => [id, await lookup(id)] as const));
	return json(Object.fromEntries(entries.filter(([, value]) => value !== undefined)));
};

const svc: Service = {
	name: "spark-reporter",
	prefix: PREFIX,
	handle: async (ctx) => {
		const {path, method, body, url} = ctx;
		const rest = path.slice(PREFIX.length);

		if (rest === "/progress/jobs/batch" && method === "POST") {
			return batch(await body(), async id => {
				const found = await progressFor(id);
				if (!found) return undefined;
				const {isProgressComplete, stageProgress} = found.jobGroupProgress;
				return {isProgressComplete, progress:levelProgress(stageProgress)};
			});
		}
		if (rest === "/batch" && method === "POST") {
			return batch(await body(), async id => {
				const found = await progressFor(id);
				if (!found || Object.keys(found.jobGroupProgress.stageProgress).length <= pageSize) return found;
				return {...found, jobGroupProgress:{isProgressComplete:false, stageProgress:{}}};
			});
		}
		if (rest === "/resources/batch" && method === "POST") {
			return batch(await body(), async id => {
				if (!(await jobAccessible(locatorOf(id)))) return undefined;
				const job = await reporterJob(locatorOf(id));
				return job ? reporterResources(job) : undefined;
			});
		}

		if (rest === "/spark/applications" && method === "POST") {
			const report = parseSparkRun(await body());
			if (!report)
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "SparkReporter:InvalidApplication",
						errorInstanceId: crypto.randomUUID(),
						parameters: {},
					},
					{ status: 400 },
				);
			if (!(await buildAccessible(report.applicationId, WRITE)))
				return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, { status: 403 });
			await recordSparkRun(report);
			return json({ applicationId: report.applicationId }, { status: 201 });
		}

		const availability = rest.match(/^\/log-stream-availability\/([^/]+)$/);
		if (availability && method === "GET") {
			const id = locatorOf(decodeURIComponent(availability[1]));
			await assertJobAccess(id);
			const job = await reporterJob(id);
			return json(job?.moduleId || job?.moduleMetadata || runFor(id) ? "AVAILABLE" : "UNAVAILABLE");
		}

		const progress = rest.match(/^\/([^/]+)(\/progress)?$/);
		if (progress && method === "GET") {
			const key = progress[1];
			if (/%(?![0-9a-f]{2})/i.test(key)) return invalidArgument();
			const found = await progressFor(decodeURIComponent(key));
			if (!found) return resourceNotFound();
			if (!progress[2]) return json(found);
			const token = url.searchParams.get("pageToken");
			const entries = Object.entries(found.jobGroupProgress.stageProgress);
			const offset = token === null ? 0 : Number(token);
			if (!Number.isSafeInteger(offset) || offset < 0 || offset > entries.length) return invalidArgument();
			return json({
				stageProgress:Object.fromEntries(entries.slice(offset, offset + pageSize)),
				nextPageToken:offset + pageSize < entries.length ? String(offset + pageSize) : null,
			});
		}

		try {
			for (const segment of rest.split("/").filter(Boolean)) await assertJobAccess(locatorOf(decodeURIComponent(segment)), method === "GET" ? undefined : WRITE);
			return await planResponse(ctx, rest.slice(1), locatorOf) ?? await jobResponse(ctx, rest.slice(1), locatorOf);
		} catch (error) {
			if (error instanceof URIError) return invalidArgument();
			throw error;
		}
	},
};

export default svc;
