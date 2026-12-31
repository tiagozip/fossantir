import {
	type BuildRun,
	buildRuns,
	canceledRids,
	inputDatasetsOf,
} from "../lib/build-runs";
import { visibilityFor } from "../lib/access";
import { resourceNotFound } from "../lib/conjure";
import type { DataFile, Resource } from "../lib/store";
import { filesOf, me, resources, transactions, txnsOf } from "../lib/store";
import { json, type Service } from "../router";
import { scheduleRunForBuild } from "./scheduler";

type Run = {
	buildId: string;
	jobId: string;
	datasetRid: string;
	inputDatasetRids: string[];
	branch: string;
	status: BuildRun["status"];
	startedTime: string;
	finishedTime: string;
	transactionRid: string;
};

const latestCommitted = (datasetRid: string, branch: string, before: string) =>
	txnsOf(datasetRid)
		.filter(
			(t) =>
				t.status === "COMMITTED" &&
				t.branchId === branch &&
				Date.parse(t.startedAt) <= Date.parse(before),
		)
		.at(-1)?.rid;

const seeded = (): Run[] =>
	resources
		.filter((r): r is Resource => r.type === "dataset")
		.flatMap((ds) => {
			const txn = txnsOf(ds.rid)
				.filter((t) => t.status === "COMMITTED")
				.at(-1);
			if (!txn) return [];
			const buildId = `ri.foundry.main.build.${ds.name}-seed`;
			const jobId = `ri.foundry.main.job.${ds.name}-seed`;
			return [
				{
					buildId,
					jobId,
					datasetRid: ds.rid,
					inputDatasetRids: inputDatasetsOf(ds.rid),
					branch: txn.branchId,
					status:
						canceledRids.includes(buildId) || canceledRids.includes(jobId)
							? "CANCELED"
							: "SUCCEEDED",
					startedTime: txn.startedAt,
					finishedTime: txn.closedAt ?? txn.startedAt,
					transactionRid: txn.rid,
				},
			];
		});

export const runs = (): Run[] => [
	...seeded(),
	...buildRuns.map((run) => ({
		buildId: run.buildRid,
		jobId: run.jobRid,
		datasetRid: run.datasetRid,
		inputDatasetRids: inputDatasetsOf(run.datasetRid),
		branch: run.branch,
		status:
			canceledRids.includes(run.buildRid) || canceledRids.includes(run.jobRid)
				? ("CANCELED" as const)
				: run.status,
		startedTime: run.startedAt,
		finishedTime: run.finishedAt,
		transactionRid:
			run.transactionRid ??
			txnsOf(run.datasetRid).find(
				(t) =>
					t.branchId === run.branch &&
					Math.abs(Date.parse(t.startedAt) - Date.parse(run.startedAt)) < 5000,
			)?.rid ??
			latestCommitted(run.datasetRid, run.branch, run.finishedAt || run.startedAt) ??
			"",
	})),
];

const datasetDetail = (run: Run) => ({
	datasetRid: run.datasetRid,
	branchId: run.branch,
	securedProperties: {
		name:
			resources.find((resource) => resource.rid === run.datasetRid)?.name ??
			run.datasetRid,
		hidden: false,
	},
});

const jobDetail = (run: Run) => ({
	jobId: run.jobId,
	jobSpecId: `${run.jobId}:spec`,
	buildId: run.buildId,
	status: run.status,
	jobStatus: run.status,
	branchId: run.branch,
	userId: me.id,
	user: me.displayName,
	jobType: "SNAPSHOT",
	submittedTime: run.startedTime,
	outputDatasets: [datasetDetail(run)],
	outputTransactions: [{ datasetRid: run.datasetRid, transactionRid: run.transactionRid }],
	securedProperties: { jobType: "SNAPSHOT", transformType: "SNAPSHOT" },
	jobAttempts: [],
	transformType: "SNAPSHOT",
	scheduleId: scheduleRunForBuild(run.buildId)?.scheduleRid ?? null,
	inputDatasetRids: run.inputDatasetRids,
	outputDatasetRids: [run.datasetRid],
	startedTime: run.startedTime,
	finishedTime: run.finishedTime,
	queuedTime: run.startedTime,
});

const buildDetail = (run: Run) => ({
	buildId: run.buildId,
	buildRid: run.buildId,
	jobs: [jobDetail(run)],
	outputDatasets: [datasetDetail(run)],
	inputDatasetRids: run.inputDatasetRids,
	restrictedJobCount: 0,
	buildStatus: run.status,
	branchId: run.branch,
	userId: me.id,
	user: me.displayName,
	scheduleId: scheduleRunForBuild(run.buildId)?.scheduleRid ?? null,
	datasetRids: [run.datasetRid],
	jobIds: [run.jobId],
	jobCount: 1,
	startedTime: run.startedTime,
	finishedTime: run.finishedTime,
	queuedTime: run.startedTime,
});

const strings = (v: unknown): string[] =>
	Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

export const visibleRuns = async (): Promise<Run[]> => {
	const visible = await visibilityFor();
	return runs().filter((run) => visible(run.datasetRid));
};

const matchJobs = (pool: Run[], filter: Record<string, unknown> | undefined) => {
	const outputs = strings(filter?.outputDatasetRids);
	const inputs = strings(filter?.inputDatasetRids);
	const branches = strings(filter?.branchIds);
	const statuses = strings(filter?.statuses);
	const buildIds = strings(filter?.buildIds);
	const users = strings(filter?.userIds);
	const txns = strings(filter?.transactionRids);
	return pool.filter(
		(r) =>
			(typeof filter?.minStartTime !== "string" || r.startedTime >= filter.minStartTime) &&
			(typeof filter?.maxStartTime !== "string" || r.startedTime <= filter.maxStartTime) &&
			(!outputs.length || outputs.includes(r.datasetRid)) &&
			(!inputs.length ||
				inputs.some((inputRid) => r.inputDatasetRids.includes(inputRid))) &&
			(!branches.length || branches.includes(r.branch)) &&
			(!statuses.length || statuses.includes(r.status)) &&
			(!buildIds.length || buildIds.includes(r.buildId)) &&
			(!users.length || users.includes(me.id)) &&
			(!txns.length || txns.includes(r.transactionRid)),
	);
};

const matchBuilds = (pool: Run[], filter: Record<string, unknown> | undefined) => {
	const datasets = [
		...strings(filter?.datasetRids),
		...strings(filter?.jobDatasetRids),
	];
	const inputs = [
		...strings(filter?.inputDatasetRids),
		...strings(filter?.buildInputRids),
	];
	const branches = strings(filter?.branchIds);
	const excludedBranches = strings(filter?.excludedBranchIds);
	const excludedUsers = strings(filter?.excludedUserIds);
	const statuses = strings(filter?.buildStatuses);
	const buildIds = strings(filter?.buildIds);
	const users = strings(filter?.userIds);
	const scheduleIds = strings(filter?.scheduleIds);
	return pool.filter((r) => {
		const scheduleId = scheduleRunForBuild(r.buildId)?.scheduleRid;
		return (
			!excludedBranches.includes(r.branch) &&
			!excludedUsers.includes(me.id) &&
			(!datasets.length || datasets.includes(r.datasetRid)) &&
			(!inputs.length ||
				inputs.some((inputRid) => r.inputDatasetRids.includes(inputRid))) &&
			(!branches.length || branches.includes(r.branch)) &&
			(!statuses.length || statuses.includes(r.status)) &&
			(!buildIds.length || buildIds.includes(r.buildId)) &&
			(!users.length || users.includes(me.id)) &&
			(!scheduleIds.length ||
				(scheduleId !== undefined && scheduleIds.includes(scheduleId)))
		);
	});
};

const matchBuildFilter = (pool: Run[], filter: Record<string, unknown> | undefined) => {
	const nested = Array.isArray(filter?.filters)
		? (filter.filters as Array<Record<string, unknown>>)
		: Array.isArray((filter?.or as { filters?: unknown } | undefined)?.filters)
			? (((filter?.or as { filters: Array<Record<string, unknown>> }).filters) ?? [])
			: undefined;
	if (!nested) return matchBuilds(pool, (filter?.filter as Record<string, unknown> | undefined) ?? filter);
	const seen = new Set<string>();
	const out: Run[] = [];
	for (const entry of nested) {
		for (const run of matchBuildFilter(pool, entry)) {
			if (seen.has(run.buildId)) continue;
			seen.add(run.buildId);
			out.push(run);
		}
	}
	return out;
};

const sortedBuilds = (list: Run[], sort?: { type?: string; direction?: string }) => {
	if (!sort?.type) return list;
	const direction = sort.direction === "ASCENDING" ? 1 : -1;
	return [...list].sort((a, b) => {
		const diff =
			sort.type === "BY_FINISHED_TIME"
				? Date.parse(a.finishedTime) - Date.parse(b.finishedTime)
				: Date.parse(a.startedTime) - Date.parse(b.startedTime);
		return direction * (diff || a.buildId.localeCompare(b.buildId));
	});
};
const limited = <T>(list: T[], limit: unknown) =>
	typeof limit === "number" && limit > 0 ? list.slice(0, limit) : list;

const durationSec = (run: Run) =>
	Math.max(
		1,
		Math.round(
			(Date.parse(run.finishedTime) - Date.parse(run.startedTime)) / 1000,
		) || 5,
	);

const statsForRun = (pool: Run[], run: Run, maxDataPoints = 10) => {
	const d = durationSec(run);
	const specId = `${run.jobId}:spec`;
	const history = pool
		.filter((r) => r.datasetRid === run.datasetRid)
		.slice(-maxDataPoints)
		.map((r) => ({
			buildId: r.buildId,
			jobId: r.jobId,
			startedTime: r.startedTime,
			finishedTime: r.finishedTime,
			duration: durationSec(r),
		}));
	return {
		estimatedDuration: d,
		typicalDuration: d,
		dataPoints: history,
		jobStats: {
			[specId]: {
				typicalDuration: d,
				estimatedDuration: d,
				dataPoints: history,
			},
			[run.jobId]: {
				typicalDuration: d,
				estimatedDuration: d,
				dataPoints: history,
			},
		},
	};
};

const notFound = (id: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "JobTracker:BuildNotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { buildId: id },
		},
		{ status: 404 },
	);

const defaultLogContent = (
	datasetRid: string,
	transactionRid: string,
	logType = "DRIVER",
) => {
	const run =
		runs().find(
			(r) => r.datasetRid === datasetRid && r.transactionRid === transactionRid,
		) ?? runs().find((r) => r.datasetRid === datasetRid);
	const txn =
		txnsOf(datasetRid).find((t) => t.rid === transactionRid) ??
		txnsOf(datasetRid).at(-1);
	const dsName =
		resources.find((r) => r.rid === datasetRid)?.name ?? datasetRid;
	const dataFiles = filesOf(datasetRid).filter(
		(f) =>
			f.transactionRid === (txn?.rid ?? transactionRid) &&
			!f.path.startsWith("_/_logs/"),
	);
	const rowCount = dataFiles.reduce(
		(sum, f) =>
			sum + Math.max(0, f.content.split("\n").filter(Boolean).length - 1),
		0,
	);
	const byteCount = dataFiles.reduce((sum, f) => sum + f.sizeBytes, 0);
	const started =
		run?.startedTime ?? txn?.startedAt ?? "2026-11-01T09:00:00.000Z";
	const finished =
		run?.finishedTime ?? txn?.closedAt ?? txn?.startedAt ?? started;
	const branch = run?.branch ?? txn?.branchId ?? "master";
	const status = run?.status ?? "SUCCEEDED";
	if (logType === "DATA_INGESTION") {
		return [
			`INFO  [${started}] foundry.data.ingestion.IngestionWorker: Starting data ingestion for ${dsName} (${datasetRid})`,
			`INFO  [${started}] foundry.data.ingestion.IngestionWorker: Transaction ${transactionRid} on branch ${branch}`,
			`INFO  [${finished}] foundry.data.ingestion.IngestionWorker: Ingested ${dataFiles.length} file(s) (${byteCount} bytes, ${rowCount} rows) with status ${status}`,
			"",
		].join("\n");
	}
	return [
		`INFO  [${started}] foundry.transforms.driver.SparkDriver: Starting build ${run?.buildId ?? "build"} job ${run?.jobId ?? "job"}`,
		`INFO  [${started}] foundry.transforms.driver.SparkDriver: Target dataset ${dsName} (${datasetRid}) branch=${branch} transaction=${transactionRid}`,
		`INFO  [${started}] foundry.transforms.driver.SparkDriver: Executing SNAPSHOT transform on ${dataFiles.length} output file(s)`,
		`INFO  [${finished}] foundry.transforms.driver.SparkDriver: Wrote ${rowCount} rows (${byteCount} bytes) to ${dsName}`,
		`INFO  [${finished}] foundry.transforms.driver.SparkDriver: Job finished with status ${status}`,
		"",
	].join("\n");
};

export const driverLogFiles = (
	datasetRid: string,
	transactionRid: string,
): DataFile[] => {
	const txn = txnsOf(datasetRid).find((t) => t.rid === transactionRid);
	if (!txn) return [];
	const content = defaultLogContent(datasetRid, transactionRid, "DRIVER");
	return [
		{
			path: `_/_logs/_${transactionRid}/driver/_driver.log`,
			datasetRid,
			transactionRid,
			sizeBytes: Buffer.byteLength(content),
			content,
		},
	];
};

const svc: Service = {
	name: "job-tracker",
	prefix: "/job-tracker/api",
	handle: async ({ path, url, method, body, req: httpRequest }) => {
		const rest = path.slice("/job-tracker/api".length);
		const parts = rest.split("/").filter(Boolean).map(decodeURIComponent);
		const [area, a, b] = parts;
		const pool = await visibleRuns();

		if (area === "builds") {
			if (method === "POST" && !a) {
				const req = (await body()) as {
					buildFilter?: Record<string, unknown>;
					limit?: number;
				};
				return json({
					buildDetails: limited(
						matchBuilds(pool, req?.buildFilter).map(buildDetail),
						req?.limit,
					),
					nextPageToken: null,
				});
			}
			if (method === "POST" && (a === "bulk" || a === "bulkV2")) {
				const req = (await body()) as
					| { buildFilters?: Record<string, Record<string, unknown>> }
					| Array<Record<string, unknown>>;
				if (Array.isArray(req))
					return json(
						req.map((request) => {
							const matched = sortedBuilds(
								matchBuildFilter(pool, request.buildFilter as Record<string, unknown> | undefined),
								request.sort as { type?: string; direction?: string } | undefined,
							);
							return {
								buildCount: matched.length,
								buildDetails: limited(matched.map(buildDetail), request.limit),
								nextPageToken: null,
							};
						}),
					);
				const filters = req?.buildFilters ?? {};
				return json(
					Object.fromEntries(
						Object.entries(filters).map(([k, f]) => {
							const matched = matchBuildFilter(pool, f?.buildFilter as Record<string, unknown> | undefined ?? f);
							return [
								k,
								{
									buildCount: matched.length,
									buildDetails: matched.map(buildDetail),
									nextPageToken: null,
								},
							];
						}),
					),
				);
			}
			if (method === "POST" && a === "summary") {
				const req = (await body()) as { buildFilter?: Record<string, unknown> };
				const list = matchBuilds(pool, req?.buildFilter);
				return json({
					buildCount: list.length,
					succeededCount: list.filter((r) => r.status === "SUCCEEDED").length,
					failedCount: list.filter((r) => r.status === "FAILED").length,
					runningCount: list.filter((r) => r.status === "RUNNING").length,
					canceledCount: list.filter((r) => r.status === "CANCELED").length,
					buildDetails: list.map(buildDetail),
					builds: list.map(buildDetail),
				});
			}
			if (method === "GET" && a) {
				const run = pool.find((r) => r.buildId === a);
				return run ? json(buildDetail(run)) : notFound(a);
			}
			return undefined;
		}

		if (area === "jobs") {
			if (method === "POST" && !a) {
				const req = (await body()) as {
					jobFilter?: Record<string, unknown>;
					limit?: number;
				};
				return json({
					jobDetails: limited(
						matchJobs(pool, req?.jobFilter)
							.sort((left, right) => right.startedTime.localeCompare(left.startedTime))
							.map(jobDetail),
						req?.limit,
					),
					nextPageToken: null,
				});
			}
			if (
				method === "POST" &&
				(a === "mostRecentJobsForDatasets" ||
					a === "mostRecentJobsForDatasetsV2")
			) {
				const req = (await body()) as
					| {
							datasetRids?: string[];
							outputDatasetRids?: string[];
							datasetRidsAndBranches?: Array<{
								datasetRid?: string;
								branchId?: string;
							}>;
					  }
					| string[];
				const rids = Array.isArray(req)
					? strings(req)
					: [
							...strings(req?.datasetRids),
							...strings(req?.outputDatasetRids),
							...(req?.datasetRidsAndBranches ?? []).flatMap(
								(x) => x.datasetRid ?? [],
							),
						];
				const filter = Array.isArray(req) ? {} : req;
				const status = httpRequest.headers.get("Job-Status");
				const all = matchJobs(pool, {
					...filter,
					...(status ? { statuses: [status] } : {}),
				}).sort((left, right) => right.startedTime.localeCompare(left.startedTime));
				const picked = rids.flatMap((rid) => {
					const branches = Array.isArray(req)
						? []
						: (req?.datasetRidsAndBranches ?? [])
								.filter((item) => item.datasetRid === rid && item.branchId)
								.map((item) => item.branchId);
					return all.find((run) => run.datasetRid === rid && (!branches.length || branches.includes(run.branch))) ?? [];
				});
				return json(
					Object.fromEntries(picked.map((r) => [r.datasetRid, jobDetail(r)])),
				);
			}
			if (method === "GET" && a === "allJobTypes")
				return json([...new Set(transactions.map((transaction) => transaction.type))].sort());
			if (method === "GET" && a === "allTransformTypes")
				return json([...new Set(pool.map((run) => jobDetail(run).transformType))].sort());
			if (method === "POST" && a === "driverLog") {
				const req = (await body()) as {
					datasetRid?: string;
					transactionRid?: string;
					fileRange?: { min?: number; max?: number };
					logType?: "DRIVER" | "DATA_INGESTION";
				};
				const datasetRid = req?.datasetRid ?? "";
				const transactionRid = req?.transactionRid ?? "";
				const logType = req?.logType ?? "DRIVER";
				const suffix =
					logType === "DATA_INGESTION" ? "_data-ingestion.log" : "_driver.log";
				const stored = filesOf(datasetRid).find(
					(f) =>
						f.transactionRid === transactionRid &&
						f.path.startsWith(`_/_logs/_${transactionRid}/`) &&
						f.path.endsWith(suffix),
				);
				if (!stored && !txnsOf(datasetRid).some((txn) => txn.rid === transactionRid))
					return resourceNotFound("JobTracker:DriverLogNotFound", { datasetRid, transactionRid });
				const content =
					stored?.content ??
					defaultLogContent(datasetRid, transactionRid, logType);
				const bytes = Buffer.from(content, "utf8");
				const min = Math.max(0, Number(req?.fileRange?.min ?? 0));
				const max =
					typeof req?.fileRange?.max === "number"
						? Math.max(min, Math.min(bytes.byteLength, req.fileRange.max + 1))
						: bytes.byteLength;
				return new Response(bytes.subarray(min, max), {
					headers: { "content-type": "application/octet-stream" },
				});
			}
			return undefined;
		}

		if (rest === "/metrics/builds" && method === "POST") {
			const request = await body();
			const stats = new Map<string, { total: number }>();
			for (const run of matchBuildFilter(pool, request?.buildFilter)) {
				const key = request?.bucket?.type === "statusBucket" ? run.status : run.datasetRid;
				stats.set(key, { total: (stats.get(key)?.total ?? 0) + 1 });
			}
			return json({ stats: Object.fromEntries(stats) });
		}

		if (area === "metrics" && method === "POST" && a === "jobs") {
			const req = (await body()) as { jobFilter?: Record<string, unknown> };
			const stats: Record<string, { total: number }> = {};
			for (const run of matchJobs(pool, req?.jobFilter))
				stats[run.datasetRid] = {
					total: (stats[run.datasetRid]?.total ?? 0) + 1,
				};
			return json({ stats });
		}

		if (area === "stats" && method === "GET" && a === "builds" && b) {
			const max = Math.max(
				1,
				Number(url.searchParams.get("maxDataPoints")) || 10,
			);
			const found = pool.find((r) => r.buildId === b);
			if (!found)
				return json({ dataPoints: [], jobStats: {} });
			return json(statsForRun(pool, found, max));
		}
		if (area === "stats" && method === "GET" && a === "jobs" && b) {
			const max = Math.max(
				1,
				Number(url.searchParams.get("maxDataPoints")) || 10,
			);
			const found = pool.find(
				(r) => r.jobId === b || `${r.jobId}:spec` === b,
			);
			if (!found)
				return json({
					typicalDuration: 5,
					estimatedDuration: 5,
					dataPoints: [],
					jobStats: {},
				});
			return json(statsForRun(pool, found, max));
		}
		if (area === "stats" && method === "POST" && a === "jobs" && !b) {
			const max = Math.max(
				1,
				Number(url.searchParams.get("maxDataPoints")) || 10,
			);
			const req = (await body()) as
				| string[]
				| { jobIds?: string[]; jobSpecIds?: string[] };
			const ids = Array.isArray(req)
				? strings(req)
				: [...strings(req?.jobIds), ...strings(req?.jobSpecIds)];
			const all = pool;
			const targets = ids.length ? ids : all.map((r) => r.jobId);
			const jobStats: Record<string, unknown> = {};
			for (const id of targets) {
				const found = all.find((r) => r.jobId === id || `${r.jobId}:spec` === id);
				if (!found) continue;
				const s = statsForRun(pool, found, max);
				jobStats[id] = {
					typicalDuration: s.typicalDuration,
					estimatedDuration: s.estimatedDuration,
					dataPoints: s.dataPoints,
				};
			}
			return json({ jobStats });
		}

		return undefined;
	},
};

export default svc;

export const jobTrackerResolvers = (
	metadata: (resource: Resource) => unknown,
	user: () => unknown,
) => {
	const outputMetadata = (resource: Resource) => {
		const value = metadata(resource);
		return value && typeof value === "object"
			? Object.assign(value, {
					statusInfo: { __typename: "PromotedResourceStatus" },
				})
			: value;
	};
	const branchMetadata = (resource: Resource, branch: string) => ({
		__typename: "BranchMetadata",
		_id: `${resource.rid}:${branch}`,
		name: branch,
		openUrl: `/workspace/dataset/preview/${resource.rid}/${branch}`,
		resourceType: { __typename: "ResourceType", iconName: "git-branch" },
	});
	const syncWorkerDetails = (resource: Resource, branch: string) => ({
		__typename: "AuthoringWorkerDetails",
		sync: {
			__typename: "Sync",
			_id: `${resource.rid}:${branch}:sync`,
			outputRid: resource.rid,
			datasetBranch: {
				__typename: "DatasetBranch",
				_id: `${resource.rid}:${branch}`,
				metadata: branchMetadata(resource, branch),
				dataset: {
					__typename: "Dataset",
					_id: resource.rid,
					metadata: outputMetadata(resource),
				},
			},
		},
	});
	const scheduleRunOf = (buildId: string) =>
		scheduleRunForBuild(buildId) ?? null;
	const runStagesOf = (run: Run) => {
		const startMs = Date.parse(run.startedTime) || Date.now();
		const finishMs = Math.max(
			startMs + 4000,
			Date.parse(run.finishedTime) || startMs + 5000,
		);
		const span = finishMs - startMs;
		const t0 = new Date(startMs).toISOString();
		const t1 = new Date(startMs + Math.round(span * 0.15)).toISOString();
		const t2 = new Date(startMs + Math.round(span * 0.35)).toISOString();
		const t3 = new Date(startMs + Math.round(span * 0.85)).toISOString();
		return [
			{
				__typename: "CommonBuildJobRunStage",
				startedAt: t0,
				status: "QUEUED",
				commonStatus: "QUEUED",
			},
			{
				__typename: "TransformsBuildJobRunStage",
				startedAt: t1,
				status: "INITIALIZING_MODULE",
				transformStatus: "INITIALIZING_MODULE",
			},
			{
				__typename: "TransformsBuildJobRunStage",
				startedAt: t2,
				status: "RUNNING",
				transformStatus: "RUNNING",
			},
			{
				__typename: "TransformsBuildJobRunStage",
				startedAt: t3,
				status: "COMMITTING_TRANSACTIONS",
				transformStatus: "COMMITTING_TRANSACTIONS",
			},
		];
	};
	const reports = (pool: Run[]) =>
		pool
			.map((run) => {
				const resource = resources.find((item) => item.rid === run.datasetRid);
				if (!resource) return undefined;
				const output = {
					__typename: "JobOutput",
					rid: resource.rid,
					name: resource.name,
					resource: outputMetadata(resource),
					branchName: run.branch,
					branch: branchMetadata(resource, run.branch),
				};
				const outputs = {
					__typename: "JobOutputPage",
					values: [output],
					totalNumberOfResults: 1,
					nextPageToken: null,
				};
				const repoRid = `ri.stemma.main.repository.${resource.name}-transforms`;
				const job = {
					__typename: "JobReport",
					_id: run.jobId,
					rid: run.jobId,
					status: run.status,
					started: { time: run.startedTime, user: user() },
					startedAt: run.startedTime,
					executionStartedAt: run.startedTime,
					finishedAt: run.finishedTime,
					outputs,
					runs: [
						{
							__typename: "BuildJobRun",
							_id: `${run.jobId}:run:0`,
							stages: runStagesOf(run),
							telemetrySession: null,
						},
					],
					suggestedConfiguration: null,
					incrementalV2Resolution: null,
					moduleVersionUsed: null,
					jobSpec: {
						__typename: "JobSpec",
						_id: `${run.jobId}:spec`,
						rid: `${run.jobId}:spec`,
						typicalBuildDurationSeconds: durationSec(run),
						rawValue: {
							jobType: "SNAPSHOT",
							inputDatasets: run.inputDatasetRids,
							outputDatasets: [resource.rid],
						},
						workerDetails: {
							...syncWorkerDetails(resource, run.branch),
							file: {
								__typename: "RepositoryFile",
								_id: `${repoRid}:transforms/${resource.name}.py`,
								path: `transforms/${resource.name}.py`,
								commit: {
									__typename: "RepositoryCommit",
									_id: `${repoRid}:HEAD`,
									hash: "a1b2c3d4e5f60123456789abcdef0123456789ab",
								},
								repository: {
									__typename: "Repository",
									_id: repoRid,
									rid: repoRid,
								},
							},
						},
					},
					build: {
						__typename: "BuildReport",
						_id: run.buildId,
						rid: run.buildId,
					},
				};
				return {
					__typename: "BuildReport",
					_id: run.buildId,
					rid: run.buildId,
					status: run.status,
					started: { time: run.startedTime, user: user() },
					finishedAt: run.finishedTime,
					scheduleRun: scheduleRunOf(run.buildId),
					outputs,
					jobs: [job],
					permissions: {
						canCancel: run.status !== "CANCELED",
						canRerun: true,
					},
				};
			})
			.filter((report) => report !== undefined);
	return {
		job: async (args: Record<string, unknown>) =>
			reports(await visibleRuns())
				.flatMap((report) => report.jobs)
				.find((job) => job.rid === args.rid) ?? null,
		jobTypes: () => ["SNAPSHOT"],
		transformTypes: () => ["SNAPSHOT"],
		build: async (args: Record<string, unknown>) =>
			reports(await visibleRuns()).find((report) => report.rid === args.buildRid) ?? null,
		buildsV2: async (args: Record<string, unknown>) => {
			const filters = Array.isArray(args.filter) ? args.filter : [];
			const rows = reports(await visibleRuns()).filter(
				(report) =>
					!filters.length ||
					filters.some((filter) => {
						const output = report.outputs.values[0];
						return (
							(!strings(filter.userIds).length ||
								strings(filter.userIds).includes(me.id)) &&
							(!strings(filter.buildStatuses).length ||
								strings(filter.buildStatuses).includes(report.status)) &&
							(!strings(filter.buildRids).length ||
								strings(filter.buildRids).includes(report.rid)) &&
							(!strings(filter.scheduleRids).length ||
								("scheduleRid" in report.scheduleRun &&
									strings(filter.scheduleRids).includes(
										report.scheduleRun.scheduleRid,
									))) &&
							(!strings(filter.excludedScheduleRids).length ||
								!("scheduleRid" in report.scheduleRun) ||
								!strings(filter.excludedScheduleRids).includes(
									report.scheduleRun.scheduleRid,
								)) &&
							(!strings(filter.outputRids).length ||
								strings(filter.outputRids).includes(output.rid)) &&
							(!strings(filter.jobOutputRids).length ||
								strings(filter.jobOutputRids).includes(output.rid)) &&
							(!strings(filter.branches).length ||
								strings(filter.branches).includes(output.branchName)) &&
							!strings(filter.excludedBranches).includes(output.branchName) &&
							(!strings(filter.jobTypes).length ||
								strings(filter.jobTypes).includes("SNAPSHOT")) &&
							!strings(filter.excludedJobTypes).includes("SNAPSHOT") &&
							(!strings(filter.transformTypes).length ||
								strings(filter.transformTypes).includes("SNAPSHOT")) &&
							!strings(filter.excludedTransformTypes).includes("SNAPSHOT") &&
							(!strings(filter.buildInputRids).length ||
								strings(filter.buildInputRids).some((inputRid) =>
									report.jobs[0]?.jobSpec.rawValue.inputDatasets.includes(
										inputRid,
									),
								)) &&
							(!filter.minStartTime ||
								Date.parse(report.started.time) >=
									Date.parse(filter.minStartTime)) &&
							(!filter.maxStartTime ||
								Date.parse(report.started.time) <=
									Date.parse(filter.maxStartTime)) &&
							(!filter.minFinishTime ||
								Date.parse(report.finishedAt) >=
									Date.parse(filter.minFinishTime)) &&
							(!filter.maxFinishTime ||
								Date.parse(report.finishedAt) <=
									Date.parse(filter.maxFinishTime))
						);
					}),
			);
			rows.sort((a, b) => {
				const value =
					args.sortType === "BY_DURATION"
						? Date.parse(a.finishedAt) -
							Date.parse(a.started.time) -
							(Date.parse(b.finishedAt) - Date.parse(b.started.time))
						: args.sortType === "BY_FINISHED_TIME"
							? Date.parse(a.finishedAt) - Date.parse(b.finishedAt)
							: Date.parse(a.started.time) - Date.parse(b.started.time);
				return (
					(args.sortDirection === "ASCENDING" ? 1 : -1) *
					(value || a.rid.localeCompare(b.rid))
				);
			});
			const offset = Math.max(0, Number(args.pageToken) || 0);
			const size = Math.min(1000, Math.max(1, Number(args.pageSize) || 30));
			return {
				__typename: "BuildReportPage",
				values: rows.slice(offset, offset + size),
				nextPageToken:
					offset + size < rows.length ? String(offset + size) : null,
			};
		},
		jobs: async (args: Record<string, unknown>) => {
			const filter = args.filter as Record<string, unknown> | undefined;
			const jobRids = strings(filter?.jobRids);
			const jobOutputRids = strings(filter?.jobOutputRids);
			const pool = await visibleRuns();
			return {
				__typename: "JobReportPage",
				results: reports(pool)
					.flatMap((report) => report.jobs)
					.filter(
						(job) =>
							(!jobRids.length || jobRids.includes(job.rid)) &&
							(!jobOutputRids.length ||
								job.outputs.values.some((output) =>
									jobOutputRids.includes(output.rid),
								)),
					),
				nextPageToken: null,
			};
		},
	};
};
