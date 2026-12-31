import { kvGet, kvSet } from "../db";
import { readabilityFor } from "../lib/access";
import { byRid, type Resource, resources } from "../lib/store";
import { json, type Service } from "../router";
import { runs } from "./job-tracker";

const PREFIX = "/transforms-worker/api";
const QUEUE_PREFIX = "ri.resource-policy-manager.main.resource-queue.";
const JOB_RID_SEGMENTS = 4;
const MAX_VCPUS = 64;
const VCPUS_PER_JOB = 2;

type Run = ReturnType<typeof runs>[number];

type QueueJob = {
	jobRid: string;
	status: "QUEUED" | "LAUNCHING" | "RUNNING";
	computeResources: { vCpus: number; vGpus: number };
};

type QueueState = {
	queueRid: string;
	maximumResources: { vCpus: number; vGpus: number };
	usedResources: { vCpus: number; vGpus: number };
	runningJobs: QueueJob[];
	queuedJobs: QueueJob[];
};

const MODULE_VERSIONS: Record<string, string[]> = {
	"spark-module": ["3.5.0-fossantir", "3.4.2-fossantir", "3.3.4-fossantir"],
	"magritte-build1": ["1.42.0", "1.41.0", "3.5.0-fossantir"],
	"magritte-build2": ["2.18.0", "2.17.0", "3.5.0-fossantir"],
};

const namespace = "transforms-worker";

const versionsForModule = async (moduleType: string): Promise<string[]> => {
	const stored = await kvGet<Record<string, string[]>>(namespace, "module-versions");
	const map = stored ?? MODULE_VERSIONS;
	if (!stored) await kvSet(namespace, "module-versions", map);
	return map[moduleType] ?? map["spark-module"];
};

const stripAttemptSuffix = (jobRid: string): string => {
	const withoutColon = jobRid.replace(/:run:\d+$/, "").replace(/[:.]spec$/, "");
	const parts = withoutColon.split(".");
	if (parts.length > JOB_RID_SEGMENTS + 1 && /^\d+$/.test(parts.at(-1) ?? "")) {
		return parts.slice(0, -1).join(".");
	}
	return withoutColon;
};

const readableRuns = async (): Promise<Run[]> => {
	const readable = await readabilityFor();
	return runs().filter((run) => readable(run.datasetRid));
};

const findRunForJob = (jobRid: string, candidates: Run[]): Run | undefined => {
	const normalized = stripAttemptSuffix(jobRid);
	const locator = normalized.split(".").slice(JOB_RID_SEGMENTS).join(".");
	return candidates.find((run) => {
		if (run.jobId === jobRid || run.jobId === normalized) return true;
		const runLocator = run.jobId.split(".").slice(JOB_RID_SEGMENTS).join(".");
		return Boolean(locator && runLocator === locator);
	});
};

const scopeResourceForDataset = (datasetRid: string): Resource | undefined => {
	const dataset = byRid(datasetRid);
	if (!dataset) return undefined;
	if (dataset.parentRid) {
		const parent = byRid(dataset.parentRid);
		if (parent) return parent;
	}
	return dataset;
};

const datasetRidsInScope = (scope: Resource): Set<string> => {
	if (scope.type === "dataset") return new Set([scope.rid]);
	const matching = resources
		.filter((r) => r.type === "dataset" && r.parentRid === scope.rid)
		.map((r) => r.rid);
	if (matching.length > 0) return new Set(matching);
	return new Set(
		resources.filter((r) => r.type === "dataset").map((r) => r.rid),
	);
};

const toQueueJob = (
	run: Run,
	status: "QUEUED" | "LAUNCHING" | "RUNNING",
): QueueJob => ({
	jobRid: run.jobId,
	status,
	computeResources: { vCpus: VCPUS_PER_JOB, vGpus: 0 },
});

const buildQueueState = (queueRid: string, scopedRuns: Run[]): QueueState => {
	const runningJobs = scopedRuns
		.filter((run) => run.status === "RUNNING")
		.map((run) => toQueueJob(run, "RUNNING"));
	const queuedJobs = scopedRuns
		.filter((run) => run.status === "WAITING")
		.map((run) => toQueueJob(run, "QUEUED"));
	return {
		queueRid,
		maximumResources: { vCpus: MAX_VCPUS, vGpus: 0 },
		usedResources: { vCpus: runningJobs.length * VCPUS_PER_JOB, vGpus: 0 },
		runningJobs,
		queuedJobs,
	};
};

const resolveQueueResource = (rawQueueRid: string): Resource | undefined => {
	if (rawQueueRid.startsWith(QUEUE_PREFIX)) {
		return byRid(rawQueueRid.slice(QUEUE_PREFIX.length));
	}
	return byRid(rawQueueRid);
};

const queueNotFound = (queueRid: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { queueRid },
		},
		{ status: 404 },
	);

const notFound = (path: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { path },
		},
		{ status: 404 },
	);

const svc: Service = {
	name: "transformsWorkerApi",
	prefix: PREFIX,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(PREFIX.length).replace(/\/+$/, "");

		if (!rest && method === "GET") {
			return json({ values: [], nextPageToken: null });
		}

		if (rest === "/job-status/resource-constraints-mode" && method === "GET") {
			const stored = await kvGet<string>(namespace, "resource-constraints-mode");
			if (!stored) await kvSet(namespace, "resource-constraints-mode", "RESOURCE_QUEUES");
			return json(stored ?? "RESOURCE_QUEUES");
		}

		const queueByJob = rest.match(/^\/job-status\/queue-state\/v2\/([^/]+)$/);
		if (queueByJob && method === "GET") {
			const jobRid = decodeURIComponent(queueByJob[1]);
			const visible = await readableRuns();
			const run = findRunForJob(jobRid, visible);
			if (!run) {
				return json({ isSupported: false, queueState: null });
			}
			const scope = scopeResourceForDataset(run.datasetRid);
			const scopeRid = scope?.rid ?? run.datasetRid;
			const allowedDatasets = scope
				? datasetRidsInScope(scope)
				: new Set([run.datasetRid]);
			const scopedRuns = visible.filter((candidate) =>
				allowedDatasets.has(candidate.datasetRid),
			);
			const queueState = buildQueueState(
				`${QUEUE_PREFIX}${scopeRid}`,
				scopedRuns,
			);
			return json({ isSupported: true, queueState });
		}

		const queueByRid = rest.match(
			/^\/job-status\/queue-state\/queue-rid\/([^/]+)$/,
		);
		if (queueByRid && method === "GET") {
			const rawQueueRid = decodeURIComponent(queueByRid[1]);
			const visible = await readableRuns();
			if (
				rawQueueRid === "default" ||
				rawQueueRid === `${QUEUE_PREFIX}default`
			) {
				const queueState = buildQueueState(`${QUEUE_PREFIX}default`, visible);
				return json({ ...queueState, isSupported: true, queueState });
			}
			const scope = resolveQueueResource(rawQueueRid);
			if (!scope) return queueNotFound(rawQueueRid);
			if (!(await readabilityFor())(scope.rid)) return queueNotFound(rawQueueRid);
			const allowedDatasets = datasetRidsInScope(scope);
			const scopedRuns = visible.filter((candidate) =>
				allowedDatasets.has(candidate.datasetRid),
			);
			const queueState = buildQueueState(
				`${QUEUE_PREFIX}${scope.rid}`,
				scopedRuns,
			);
			return json({ ...queueState, isSupported: true, queueState });
		}

		const moduleVersions = rest.match(
			/^\/adjudication-info\/module-versions\/([^/]+)$/,
		);
		if (moduleVersions && method === "GET") {
			const moduleType = decodeURIComponent(moduleVersions[1]);
			const runnableVersions = await versionsForModule(moduleType);
			return json({
				moduleType,
				defaultVersion: runnableVersions[0],
				latestVersion: runnableVersions[0],
				runnableVersions,
			});
		}

		if (rest === "/adjudication-info/successful-versions" && method === "POST") {
			const payload = (await body()) as
				| {
						jobRid?: string;
						jobId?: string;
						jobSpecRid?: string;
						datasetRid?: string;
						branch?: string;
						moduleType?: string;
						jobRids?: string[];
				  }
				| string[]
				| null;
			const reqObj =
				payload && typeof payload === "object" && !Array.isArray(payload)
					? payload
					: {};
			const moduleType =
				typeof reqObj.moduleType === "string" && reqObj.moduleType
					? reqObj.moduleType
					: "spark-module";
			const runnableVersions = await versionsForModule(moduleType);
			const requestedJobRids = Array.isArray(payload)
				? payload.filter((x): x is string => typeof x === "string")
				: Array.isArray(reqObj.jobRids)
					? reqObj.jobRids.filter((x): x is string => typeof x === "string")
					: [reqObj.jobRid ?? reqObj.jobId ?? reqObj.jobSpecRid].filter(
							(x): x is string => typeof x === "string" && x.length > 0,
						);

			const visible = await readableRuns();
			const matchedRun = requestedJobRids
				.map((requested) => findRunForJob(requested, visible))
				.find((r): r is Run => Boolean(r));
			const hasUnmatchedJobFilter =
				requestedJobRids.length > 0 && !matchedRun && !reqObj.datasetRid;
			const targetDatasetRid = reqObj.datasetRid ?? matchedRun?.datasetRid;
			const targetBranch = reqObj.branch ?? matchedRun?.branch;

			const succeededRuns = hasUnmatchedJobFilter
				? []
				: visible.filter(
						(r) =>
							r.status === "SUCCEEDED" &&
							(!targetDatasetRid || r.datasetRid === targetDatasetRid) &&
							(!targetBranch || r.branch === targetBranch),
					);

			return json({
				jobRid: matchedRun?.jobId ?? requestedJobRids[0] ?? null,
				moduleType,
				successfulVersions:
					succeededRuns.length > 0 ? [runnableVersions[0]] : [],
				runnableVersions,
				versions: succeededRuns.map((r) => ({
					jobRid: r.jobId,
					buildRid: r.buildId,
					datasetRid: r.datasetRid,
					branch: r.branch,
					moduleType,
					moduleVersion: runnableVersions[0],
					finishedAt: r.finishedTime,
				})),
			});
		}

		return notFound(path);
	},
};

export default svc;
