import { type BuildRun, buildRuns } from "../lib/build-runs";
import { buildAccessible } from "../lib/spark-job-access";
import { type Ctx, json, type Service } from "../router";
import {
	type SparkRunReport,
	sparkApplicationViews,
	sparkReports,
	sparkVersion,
} from "./spark-reporter";

const prefix = "/spark-ui";
const API = "/api/v1";
const SUBRESOURCES = ["jobs", "stages", "executors", "environment", "sql"];
const UNFINISHED = ["RUNNING", "WAITING"];

const reportOfBuild = (run: BuildRun): SparkRunReport => ({
	applicationId: run.buildRid,
	name: run.jobRid,
	user: "",
	sparkVersion,
	completed: !UNFINISHED.includes(run.status),
	startedAt: run.startedAt,
	finishedAt: run.finishedAt || undefined,
	environment: { javaVersion: "", scalaVersion: "", sparkProperties: {} },
	jobs: [],
	stages: [],
	tasks: [],
	sql: [],
});

const applications = (): SparkRunReport[] => {
	const byId = new Map(
		buildRuns.map((run) => [run.buildRid, reportOfBuild(run)] as const),
	);
	for (const report of sparkReports()) byId.set(report.applicationId, report);
	return [...byId.values()];
};

const notFound = (applicationId: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "SparkUi:ApplicationNotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { applicationId },
		},
		{ status: 404 },
	);

const applicationList = async (ctx: Ctx) => {
	const status = ctx.url.searchParams.get("status");
	const candidates = applications().filter((report) => {
		if (status === "running") return !report.completed;
		if (status === "completed") return report.completed;
		return true;
	});
	const visible = await Promise.all(candidates.map((report) => buildAccessible(report.applicationId)));
	return candidates.filter((_, index) => visible[index]).map((report) => sparkApplicationViews(report).info);
};

const applicationRoute = async (path: string) => {
	const match = path.match(/^\/api\/v1\/applications\/([^/]+)(?:\/([^/]+))?$/);
	if (!match) return undefined;
	const applicationId = decodeURIComponent(match[1] ?? "");
	const report = applications().find(
		(candidate) => candidate.applicationId === applicationId,
	);
	if (!report || !(await buildAccessible(applicationId))) return notFound(applicationId);
	const views = sparkApplicationViews(report);
	const resource = match[2];
	if (resource === undefined) return json(views.info);
	if (!SUBRESOURCES.includes(resource)) return undefined;
	return json(views[resource as keyof typeof views]);
};

export default {
	name: "sparkUi",
	prefix,
	async handle(ctx: Ctx) {
		if (ctx.method !== "GET") return undefined;
		const path = ctx.path.slice(prefix.length).replace(/\/$/, "");
		if (path === `${API}/applications`) return json(await applicationList(ctx));
		return applicationRoute(path);
	},
} satisfies Service;
