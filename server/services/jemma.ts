import {
	authorize,
	governedRid,
	READ,
	requireWriteOn,
	WRITE,
} from "../lib/access";
import { currentUser } from "../lib/current-user";
import { persistentMap } from "../lib/persistent-state";
import { type Issue, type JobType, normalizeType, runChecks } from "../lib/ci-checks";
import { filesAt, shortRef } from "../lib/code-repo";
import { me, now } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

type Build = {
	rid: string;
	createdBy: string;
	createdAt: string;
	request: Record<string, unknown>;
};
const { map: builds, save: saveBuilds } = await persistentMap<string, Build>(
	"jemma",
	"builds",
);
const { map: statuses, save: saveStatuses } = await persistentMap<string, string>(
	"jemma",
	"statuses",
);

type Step = {
	name: string;
	stepStatus: string;
	log: string;
	issues: Issue[];
};
type Job = {
	rid: string;
	buildRid: string;
	name: string;
	type: JobType;
	createdAt: string;
	startedAt: string;
	finishedAt: string;
	status: string;
	steps: Step[];
	requestedType?: string;
	parameters?: Record<string, unknown>;
};
const { map: jobs, save: saveJobs } = await persistentMap<string, Job>(
	"jemma",
	"jobs",
);

const jobsOf = (buildRid: string) => {
	const found = [...jobs.values()].filter((job) => job.buildRid === buildRid);
	if (found.length > 0) return found;
	const at = builds.get(buildRid)?.createdAt ?? now();
	return [
		{
			rid: `ri.jemma.main.job.${buildRid.split(".").pop()}`,
			buildRid,
			name: "build-job",
			type: "Build" as JobType,
			createdAt: at,
			startedAt: at,
			finishedAt: at,
			status: statuses.get(buildRid) ?? "SUCCESS",
			steps: [],
		},
	];
};

const clientStatus = (status: string) => (status === "SUCCESS" ? "SUCCEEDED" : status);

const publicJob = (job: Job) => ({
	...job,
	type: job.requestedType ?? job.type,
	parameters: job.parameters ?? {},
	status: clientStatus(job.status),
	completedAt: job.finishedAt || null,
	steps: job.steps.map(({ name, stepStatus }) => ({ name, stepStatus })),
});

const jobSpecs = (request: Record<string, unknown>) => {
	const raw = [request.jobs, request.jobSpecs, request.jobNames].find(
		(value) => Array.isArray(value) && value.length > 0,
	) as unknown[] | undefined;
	if (!raw) return [{ name: "build-job", type: "Build" as JobType }];
	const specs: { name: string; type: JobType; requestedType?: string; parameters?: Record<string, unknown> }[] = [];
	for (const item of raw) {
		const entry =
			typeof item === "string"
				? { name: item, type: undefined }
				: (item as { name?: unknown; type?: unknown; jobType?: unknown; parameters?: unknown });
		if (!entry || typeof entry.name !== "string" || !entry.name) continue;
		const type =
			normalizeType((entry as { type?: unknown }).type) ??
			normalizeType((entry as { jobType?: unknown }).jobType) ??
			normalizeType(entry.name) ??
			"Checks";
		const { parameters } = entry as { parameters?: unknown };
		specs.push({
			name: entry.name,
			type,
			...(typeof entry.type === "string" ? { requestedType: entry.type } : {}),
			...(parameters && typeof parameters === "object" && !Array.isArray(parameters) ? { parameters: parameters as Record<string, unknown> } : {}),
		});
	}
	return specs.length > 0 ? specs : [{ name: "build-job", type: "Build" as JobType }];
};

const TERMINAL = new Set(["SUCCESS", "FAILED", "CANCELED"]);
const MAX_ACTIVE = 2;
const queue: string[] = [];
const controllers = new Map<string, AbortController>();
const finished = new Map<string, PromiseWithResolvers<void>>();
let active = 0;

const overall = (list: Job[]) => {
	if (list.some((job) => job.status === "FAILED")) return "FAILED";
	if (list.some((job) => job.status === "CANCELED")) return "CANCELED";
	if (list.some((job) => !TERMINAL.has(job.status))) return "RUNNING";
	return "SUCCESS";
};

const buildStatusOf = (rid: string) => statuses.get(rid) ?? overall(jobsOf(rid));

const persist = async () => {
	await Promise.all([saveJobs(), saveStatuses()]);
};

const finish = async (rid: string) => {
	statuses.set(rid, overall(jobsOf(rid)));
	await persist();
	controllers.delete(rid);
	finished.get(rid)?.resolve();
	finished.delete(rid);
};

const runBuild = async (build: Build) => {
	const controller = controllers.get(build.rid) ?? new AbortController();
	controllers.set(build.rid, controller);
	const repositoryRid = build.request.repositoryRid;
	const files =
		typeof repositoryRid === "string"
			? filesAt(
					repositoryRid,
					String(build.request.commitHash ?? build.request.ref ?? "HEAD"),
				)
			: new Map<string, string>();
	for (const job of jobsOf(build.rid)) {
		if (job.status !== "WAITING_FOR_RESOURCES") continue;
		if (controller.signal.aborted) break;
		job.status = "RUNNING";
		job.startedAt = now();
		await saveJobs();
		const result = await runChecks(files, job.type, controller.signal);
		job.finishedAt = now();
		job.steps = result.steps;
		job.status = controller.signal.aborted ? "CANCELED" : result.status;
		await saveJobs();
	}
	for (const job of jobsOf(build.rid)) {
		if (TERMINAL.has(job.status)) continue;
		job.status = "CANCELED";
		job.finishedAt = now();
	}
	await finish(build.rid);
};

const pump = () => {
	while (active < MAX_ACTIVE && queue.length > 0) {
		const rid = queue.shift() as string;
		const build = builds.get(rid);
		if (!build) continue;
		active++;
		runBuild(build)
			.catch(async (error) => {
				for (const job of jobsOf(rid)) {
					if (TERMINAL.has(job.status)) continue;
					job.status = "FAILED";
					job.finishedAt = now();
					job.steps.push({
						name: "runner",
						stepStatus: "FAILED",
						log: String(error),
						issues: [],
					});
				}
				await finish(rid);
			})
			.finally(() => {
				active--;
				pump();
			});
	}
};

const enqueue = (build: Build) => {
	const uuid = build.rid.split(".").pop();
	const createdAt = now();
	for (const [index, spec] of jobSpecs(build.request).entries()) {
		const rid = `ri.jemma.main.job.${uuid}-${index}`;
		jobs.set(rid, {
			rid,
			buildRid: build.rid,
			...spec,
			createdAt,
			startedAt: createdAt,
			finishedAt: "",
			status: "WAITING_FOR_RESOURCES",
			steps: [],
		});
	}
	finished.set(build.rid, Promise.withResolvers<void>());
	controllers.set(build.rid, new AbortController());
	queue.push(build.rid);
	pump();
};

const abort = async (rid: string) => {
	if (TERMINAL.has(buildStatusOf(rid))) return;
	const queued = queue.indexOf(rid);
	if (queued >= 0) queue.splice(queued, 1);
	controllers.get(rid)?.abort();
	if (queued < 0 && controllers.has(rid)) {
		await settled(rid);
		return;
	}
	for (const job of jobsOf(rid)) {
		if (TERMINAL.has(job.status)) continue;
		job.status = "CANCELED";
		job.finishedAt = now();
	}
	await finish(rid);
};

for (const job of jobs.values()) {
	if (TERMINAL.has(job.status)) continue;
	job.status = "CANCELED";
	job.finishedAt = job.finishedAt || now();
	statuses.set(job.buildRid, "CANCELED");
}

export const settled = async (buildRid: string) => {
	await finished.get(buildRid)?.promise;
};

export const buildsForRef = (repositoryRid: string, ref: string) =>
	[...builds.values()]
		.filter(
			(build) =>
				build.request.repositoryRid === repositoryRid &&
				shortRef(String(build.request.ref ?? "HEAD")) === shortRef(ref),
		)
		.reverse()
		.map((build) => ({
			build,
			status: buildStatusOf(build.rid),
			jobs: jobsOf(build.rid),
		}));

const jobStatusReports = (list: Job[]) =>
	Object.fromEntries(
		list.map((job) => [
			job.rid,
			{ jobRid: job.rid, jobStatus: clientStatus(job.status), jobCustomMetadata: {} },
		]),
	);

const summary = (build: Build) => {
	const list = jobsOf(build.rid);
	return {
		build,
		buildStatus: clientStatus(buildStatusOf(build.rid)),
		allJobs: list.map(publicJob),
		allJobStatusReports: jobStatusReports(list),
	};
};

const mayAccess = async (build: Build | undefined, operation: string) => {
	if (!build) return false;
	const repositoryRid = build.request.repositoryRid;
	if (typeof repositoryRid === "string" && governedRid(repositoryRid))
		return (await authorize(repositoryRid, operation)).allowed;
	const user = currentUser();
	return user.isAdmin || build.createdBy === user.id;
};

const buildOfJob = (jobRid: string) => {
	const job = jobs.get(jobRid);
	return job ? builds.get(job.buildRid) : undefined;
};

const refMatches = (stored: unknown, wanted: string) =>
	typeof stored === "string" && shortRef(stored) === shortRef(wanted);

export default {
	name: "jemma",
	prefix: "/jemma/api",
	async handle(ctx: Ctx) {
		const path = ctx.path.slice("/jemma/api".length);
		const tests = path.match(/^\/tests\/([^/]+)$/);
		if (tests && ctx.method === "GET") {
			const rid = decodeURIComponent(tests[1]);
			const job = jobs.get(rid);
			if (!job || !(await mayAccess(buildOfJob(rid), READ))) return json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound", parameters: { jobRid: rid } }, 404);
			return json({ jobRid: rid, status: job.status, tests: job.steps.map((step) => ({ name: step.name, status: step.stepStatus, issues: step.issues, output: step.log })) });
		}
		if (ctx.method === "GET" && path === "/builds/graph") {
			const repositoryRid = ctx.url.searchParams.get("repositoryRid");
			const ref = ctx.url.searchParams.get("ref");
			const commitHash = ctx.url.searchParams.get("commitHash");
			const pageToken = ctx.url.searchParams.get("pageToken");
			const pageSizeStr = ctx.url.searchParams.get("pageSize");
			const pageSize = pageSizeStr ? Number.parseInt(pageSizeStr, 10) : 100;

			const values: Build[] = [];
			for (const build of builds.values())
				if (
					(!repositoryRid || build.request.repositoryRid === repositoryRid) &&
					(!ref || refMatches(build.request.ref, ref)) &&
					(!commitHash || build.request.commitHash === commitHash) &&
					(await mayAccess(build, READ))
				)
					values.push(build);

			values.reverse();
			const startBuildRid = ctx.url.searchParams.get("startBuildRid");
			const startIndex = startBuildRid ? values.findIndex((build) => build.rid === startBuildRid) : 0;
			if (startIndex < 0) return json({ errorCode: "NOT_FOUND", errorName: "BuildService:BuildNotFound", parameters: { buildRid: startBuildRid } }, { status: 404 });
			const start = startIndex + (pageToken ? Number.parseInt(pageToken, 10) : 0);
			const end = start + pageSize;
			const pageValues = values.slice(start, end);
			const nextPageToken = end < values.length ? (end - startIndex).toString() : null;

			const pageJobs = pageValues.flatMap((b) => jobsOf(b.rid));
			const jobStatus = Object.fromEntries(
				pageJobs.map((j) => [j.rid, clientStatus(j.status)]),
			);

			return json({
				values: pageValues,
				jobs: pageJobs.map(publicJob),
				jobStatus,
				nextPageToken,
			});
		}
		if (ctx.method === "GET" && path === "/builds/latest") {
			const repositoryRid = ctx.url.searchParams.get("repositoryRid");
			const ref = ctx.url.searchParams.get("ref");
			const candidates: Build[] = [];
			for (const build of builds.values())
				if (
					build.request.repositoryRid === repositoryRid &&
					(!ref || refMatches(build.request.ref, ref)) &&
					(await mayAccess(build, READ))
				)
					candidates.push(build);
			const latest = candidates.pop();
			if (!latest)
				return json(
					{ errorCode: "NOT_FOUND", errorName: "BuildService:BuildNotFound" },
					{ status: 404 },
				);
			return json(summary(latest));
		}
		if (ctx.method === "POST" && path === "/builds/batch/status-report") {
			const body = await ctx.body();
			const rids = Array.isArray(body) ? body : body?.buildRids;
			const reported: [string, unknown][] = [];
			for (const rid of Array.isArray(rids) ? rids : [])
				if (typeof rid === "string" && (await mayAccess(builds.get(rid), READ)))
					reported.push([
						rid,
						{ buildRid: rid, buildStatus: clientStatus(buildStatusOf(rid)), jobStatusReports: jobStatusReports(jobsOf(rid)) },
					]);
			return json({ buildStatusReports: Object.fromEntries(reported) });
		}
		if (ctx.method === "POST" && path === "/builds/batch/builds-for-jobs") {
			const body = (await ctx.body()) as { jobRids?: string[] } | string[];
			const rids = Array.isArray(body) ? body : body?.jobRids || [];
			const res: Record<string, Build> = {};
			for (const b of builds.values()) {
				if (!(await mayAccess(b, READ))) continue;
				for (const j of jobsOf(b.rid)) {
					if (rids.includes(j.rid)) res[j.rid] = b;
				}
			}
			return json({ buildRidsByJobRid: Object.fromEntries(Object.entries(res).map(([jobRid, build]) => [jobRid, build.rid])) });
		}
		if (ctx.method === "POST" && path === "/builds") {
			const request = await ctx.body();
			if (!request || typeof request !== "object" || Array.isArray(request)) {
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "BuildService:InvalidBuildRequest",
					},
					{ status: 400 },
				);
			}
			await requireWriteOn(request);
			const rid = `ri.jemma.main.build.${crypto.randomUUID()}`;
			const build = { rid, createdBy: me.id, createdAt: now(), request };
			builds.set(rid, build);
			enqueue(build);
			await Promise.all([saveBuilds(), saveJobs()]);
			if (ctx.url.searchParams.get("wait") === "true") await settled(rid);
			return json(summary(build));
		}
		const match =
			/^\/builds\/([^/]+)\/(full-summary|abort|code-scan-report|[^/]+\/logs)$/.exec(
				path,
			);
		if (!match) return undefined;
		const action = match[2];
		if (ctx.method !== (action === "abort" ? "POST" : "GET")) return undefined;

		const id = decodeURIComponent(match[1]);

		const isJobRid = id.startsWith("ri.jemma.main.job.");
		if (action === "code-scan-report") {
			if (!isJobRid)
				return json(
					{ errorCode: "NOT_FOUND", errorName: "BuildService:JobNotFound" },
					{ status: 404 },
				);
			if (!(await mayAccess(buildOfJob(id), READ)))
				return json(
					{ errorCode: "NOT_FOUND", errorName: "BuildService:JobNotFound" },
					{ status: 404 },
				);
			const issues = (jobs.get(id)?.steps ?? []).flatMap((step) => step.issues);
			return json({
				report: issues.length > 0 ? `${issues.length} issues found` : "No issues found",
				issues,
			});
		}
		if (action.endsWith("/logs")) {
			const job = (await mayAccess(buildOfJob(id), READ)) ? jobs.get(id) : undefined;
			const stepNumber = action.slice(0, -"/logs".length);
			const step = /^\d+$/.test(stepNumber) ? job?.steps[Number(stepNumber)] : undefined;
			if (!step)
				return json(
					{ errorCode: "NOT_FOUND", errorName: "BuildService:JobNotFound" },
					{ status: 404 },
				);
			return new Response(step.log, {
				headers: { "content-type": "application/octet-stream" },
			});
		}

		const buildRid = id;
		const found = builds.get(buildRid);
		const build = (await mayAccess(found, action === "abort" ? WRITE : READ))
			? found
			: undefined;
		if (!build || (action !== "full-summary" && action !== "abort")) {
			return json(
				{
					errorCode: "NOT_FOUND",
					errorName:
						action === "full-summary" || action === "abort"
							? "BuildService:BuildNotFound"
							: "BuildService:JobNotFound",
				},
				{ status: 404 },
			);
		}
		if (action === "abort") {
			await abort(buildRid);
			return new Response(null, { status: 204 });
		}

		return json(summary(build));
	},
} satisfies Service;
