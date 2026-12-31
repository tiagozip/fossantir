import { expect, test } from "bun:test";
import { buildRuns } from "../lib/build-runs";
import sparkReporter, {
	parseSparkRun,
	recordSparkRun,
	type SparkRunReport,
} from "../services/spark-reporter";
import type { Ctx } from "../router";
import sparkUi from "../services/spark-ui";

const applicationId = "ri.foundry.main.build.spark-ui-test-run";

const report: SparkRunReport = {
	applicationId,
	name: "spark-ui-test-job",
	user: "tester",
	sparkVersion: "3.5.0-fossantir",
	completed: true,
	startedAt: "2026-11-25T10:00:00.000Z",
	finishedAt: "2026-11-25T10:00:10.000Z",
	environment: {
		javaVersion: "17.0.9",
		scalaVersion: "2.12.18",
		sparkProperties: { "spark.app.name": "spark-ui-test-job" },
	},
	jobs: [
		{
			jobId: 0,
			name: "count at Transform.scala",
			submittedAt: "2026-11-25T10:00:01.000Z",
			completedAt: "2026-11-25T10:00:09.000Z",
			stageIds: [0, 1],
			status: "SUCCEEDED",
		},
	],
	stages: [
		{
			stageId: 0,
			attemptId: 0,
			name: "scan",
			status: "COMPLETE",
			submittedAt: "2026-11-25T10:00:01.000Z",
			completedAt: "2026-11-25T10:00:04.000Z",
		},
		{
			stageId: 1,
			attemptId: 0,
			name: "aggregate",
			status: "COMPLETE",
			submittedAt: "2026-11-25T10:00:04.000Z",
			completedAt: "2026-11-25T10:00:09.000Z",
		},
	],
	tasks: [
		{
			taskId: 0,
			stageId: 0,
			attemptId: 0,
			executorId: "1",
			host: "10.0.0.1:7337",
			status: "SUCCESS",
			launchedAt: "2026-11-25T10:00:01.100Z",
			durationMs: 1200,
			inputBytes: 4096,
		},
		{
			taskId: 1,
			stageId: 0,
			attemptId: 0,
			executorId: "2",
			host: "10.0.0.2:7337",
			status: "FAILED",
			launchedAt: "2026-11-25T10:00:01.200Z",
			durationMs: 300,
		},
		{
			taskId: 2,
			stageId: 1,
			attemptId: 0,
			executorId: "1",
			host: "10.0.0.1:7337",
			status: "SUCCESS",
			launchedAt: "2026-11-25T10:00:04.100Z",
			durationMs: 2500,
			shuffleReadBytes: 2048,
			shuffleWriteBytes: 512,
		},
	],
	sql: [
		{
			id: 7,
			description: "select count(*) from orders",
			status: "COMPLETED",
			submittedAt: "2026-11-25T10:00:00.900Z",
			durationMs: 8100,
			jobIds: [0],
		},
	],
};

const call = async (
	service: { handle: (ctx: Ctx) => unknown },
	path: string,
	method = "GET",
	payload?: unknown,
) => {
	const url = new URL(`http://localhost${path}`);
	const response = (await service.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	})) as Response | undefined;
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return { status: response.status, data: await response.json() };
};

const api = (suffix: string) =>
	`/spark-ui/api/v1/applications/${encodeURIComponent(applicationId)}${suffix}`;

test("recording a run makes it listed and retrievable as a Spark application", async () => {
	await recordSparkRun(report);
	const listed = await call(sparkUi, "/spark-ui/api/v1/applications");
	expect(listed.status).toBe(200);
	const app = listed.data.find((entry: { id: string }) => entry.id === applicationId);
	expect(app).toEqual({
		id: applicationId,
		name: "spark-ui-test-job",
		attempts: [
			{
				startTime: "2026-11-25T10:00:00.000Z",
				endTime: "2026-11-25T10:00:10.000Z",
				lastUpdated: "2026-11-25T10:00:10.000Z",
				duration: 10000,
				sparkUser: "tester",
				completed: true,
				appSparkVersion: "3.5.0-fossantir",
				startTimeEpoch: Date.parse("2026-11-25T10:00:00.000Z"),
				endTimeEpoch: Date.parse("2026-11-25T10:00:10.000Z"),
				lastUpdatedEpoch: Date.parse("2026-11-25T10:00:10.000Z"),
			},
		],
	});
	const single = await call(sparkUi, api(""));
	expect(single.status).toBe(200);
	expect(single.data.id).toBe(applicationId);
});

test("jobs, stages and executors are derived from the posted task summaries", async () => {
	const jobs = await call(sparkUi, api("/jobs"));
	expect(jobs.data).toHaveLength(1);
	expect(jobs.data[0]).toMatchObject({
		jobId: 0,
		status: "SUCCEEDED",
		submissionTime: "2026-11-25T10:00:01.000Z",
		stageIds: [0, 1],
		numTasks: 3,
		numCompletedTasks: 2,
		numFailedTasks: 1,
		numCompletedStages: 2,
		numFailedStages: 0,
	});

	const stages = await call(sparkUi, api("/stages"));
	expect(stages.data).toHaveLength(2);
	expect(stages.data[0]).toMatchObject({
		stageId: 0,
		attemptId: 0,
		name: "scan",
		status: "COMPLETE",
		numTasks: 2,
		numCompleteTasks: 1,
		numFailedTasks: 1,
		executorRunTime: 1500,
		inputBytes: 4096,
		firstTaskLaunchedTime: "2026-11-25T10:00:01.100Z",
	});
	expect(stages.data[1]).toMatchObject({
		stageId: 1,
		numTasks: 1,
		shuffleReadBytes: 2048,
		shuffleWriteBytes: 512,
	});

	const executors = await call(sparkUi, api("/executors"));
	expect(executors.data.map((executor: { id: string }) => executor.id)).toEqual([
		"1",
		"2",
	]);
	expect(executors.data[0]).toMatchObject({
		id: "1",
		hostPort: "10.0.0.1:7337",
		totalTasks: 2,
		completedTasks: 2,
		totalDuration: 3700,
		isActive: false,
		addTime: "2026-11-25T10:00:01.100Z",
	});
});

test("environment and sql routes return Spark-shaped JSON", async () => {
	const environment = await call(sparkUi, api("/environment"));
	expect(environment.data.runtime).toEqual({
		javaVersion: "17.0.9",
		javaHome: "",
		scalaVersion: "2.12.18",
	});
	expect(environment.data.sparkProperties).toEqual([
		["spark.app.name", "spark-ui-test-job"],
	]);
	expect(environment.data.classpathEntries).toEqual([]);

	const sql = await call(sparkUi, api("/sql"));
	expect(sql.data).toHaveLength(1);
	expect(sql.data[0]).toMatchObject({
		id: 7,
		status: "COMPLETED",
		description: "select count(*) from orders",
		submissionTime: "2026-11-25T10:00:00.900Z",
		duration: 8100,
		runningJobIds: [],
		successJobIds: [0],
		failedJobIds: [],
	});
});

test("an unknown application returns the Conjure 404", async () => {
	const response = await call(
		sparkUi,
		"/spark-ui/api/v1/applications/no-such-app",
	);
	expect(response.status).toBe(404);
	expect(response.data).toMatchObject({
		errorCode: "NOT_FOUND",
		errorName: "SparkUi:ApplicationNotFound",
		parameters: { applicationId: "no-such-app" },
	});
	const jobs = await call(sparkUi, "/spark-ui/api/v1/applications/no-such-app/jobs");
	expect(jobs.status).toBe(404);
});

test("the status filter splits running and completed applications", async () => {
	await recordSparkRun({
		...report,
		applicationId: "ri.foundry.main.build.spark-ui-running",
		name: "still-going",
		completed: false,
		finishedAt: undefined,
	});
	const running = await call(
		sparkUi,
		"/spark-ui/api/v1/applications?status=running",
	);
	const ids = running.data.map((entry: { id: string }) => entry.id);
	expect(ids).toContain("ri.foundry.main.build.spark-ui-running");
	expect(ids).not.toContain(applicationId);
	const completed = await call(
		sparkUi,
		"/spark-ui/api/v1/applications?status=completed",
	);
	expect(
		completed.data.map((entry: { id: string }) => entry.id),
	).toContain(applicationId);
});

test("applications are derived from build runs that have no posted summary", async () => {
	const run = {
		buildRid: "ri.foundry.main.build.spark-ui-build-only",
		jobRid: "ri.foundry.main.job.spark-ui-build-only",
		datasetRid: "ri.foundry.main.dataset.spark-ui-build-only",
		branch: "master",
		status: "SUCCEEDED" as const,
		startedAt: "2026-11-25T12:00:00.000Z",
		finishedAt: "2026-11-25T12:00:05.000Z",
	};
	buildRuns.push(run);
	try {
		const single = await call(
			sparkUi,
			`/spark-ui/api/v1/applications/${run.buildRid}`,
		);
		expect(single.status).toBe(200);
		expect(single.data).toMatchObject({
			id: run.buildRid,
			name: run.jobRid,
			attempts: [{ completed: true, duration: 5000, sparkUser: "" }],
		});
		const jobs = await call(sparkUi, `/spark-ui/api/v1/applications/${run.buildRid}/jobs`);
		expect(jobs.data).toEqual([]);
	} finally {
		buildRuns.splice(buildRuns.indexOf(run), 1);
	}
});

test("the reporter accepts a posted run and rejects one without an application id", async () => {
	const posted = await call(
		sparkReporter,
		"/spark-reporter/api/spark/applications",
		"POST",
		{ ...report, applicationId: "ri.foundry.main.build.spark-ui-posted" },
	);
	expect(posted.status).toBe(201);
	expect(posted.data).toEqual({
		applicationId: "ri.foundry.main.build.spark-ui-posted",
	});
	const fetched = await call(
		sparkUi,
		"/spark-ui/api/v1/applications/ri.foundry.main.build.spark-ui-posted/stages",
	);
	expect(fetched.data).toHaveLength(2);

	const rejected = await call(
		sparkReporter,
		"/spark-reporter/api/spark/applications",
		"POST",
		{ name: "no id" },
	);
	expect(rejected.status).toBe(400);
	expect(rejected.data.errorName).toBe("SparkReporter:InvalidApplication");
});

test("parseSparkRun fills defaults for optional lists", () => {
	const parsed = parseSparkRun({
		applicationId: "minimal",
		startedAt: "2026-11-25T10:00:00.000Z",
	});
	expect(parsed).toMatchObject({
		applicationId: "minimal",
		name: "minimal",
		completed: false,
		jobs: [],
		stages: [],
		tasks: [],
		sql: [],
		environment: { javaVersion: "", scalaVersion: "", sparkProperties: {} },
	});
	expect(parseSparkRun({ applicationId: "missing-start" })).toBeUndefined();
});
