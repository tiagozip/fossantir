import { AccessDeniedError, assertAccess, authorize, inOrganization, READ, WRITE } from "../lib/access";
import { endpointNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { persistentMap } from "../lib/persistent-state";
import { streamByView } from "../lib/streams";
import {
	defineJob,
	jobsForDataset,
	jobStatus,
	listJobs,
	loadJobs,
	removeJob,
	resumeJobs,
	startJob,
	stopJob,
} from "../lib/stream-transforms";
import {
	defineMaterialization,
	listMaterializations,
	materializationStatus,
	type MaterializeSpec,
	removeMaterialization,
	resumeMaterializations,
	startMaterialization,
	stopMaterialization,
} from "../lib/stream-materialize";
import { filesOf, now, type Resource, resources, txnsOf } from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import { runs } from "./job-tracker";

type Run = ReturnType<typeof runs>[number];

const prefix = "/stream-worker/api";
const flinkUiPrefix = "/stream-worker/flink-ui";

type LogicDependency = {
	datasetRid: string;
	branch: string;
	logicVersion: string;
	jobProfile: string | null;
	inMem: boolean;
	objectsInActions: boolean;
	extraStreamingTimeseries: boolean;
	dependencies: unknown[];
	updatedAt: string;
};

const { map: logicDependencies, save: saveLogicDependencies } = await persistentMap<string, LogicDependency>("stream-worker", "logic-dependencies");

const badRequest = (errorName: string, parameters: Record<string, unknown>) =>
	json(
		{
			errorCode: "INVALID_ARGUMENT",
			errorName,
			errorInstanceId: crypto.randomUUID(),
			parameters,
		},
		{ status: 400 },
	);

const notFound = (errorName: string, parameters: Record<string, unknown>) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName,
			errorInstanceId: crypto.randomUUID(),
			parameters,
		},
		{ status: 404 },
	);

const octetStream = (content: string | Uint8Array) =>
	new Response(
		typeof content === "string" ? new TextEncoder().encode(content) : content,
		{
			status: 200,
			headers: { "content-type": "application/octet-stream" },
		},
	);

const findDataset = (datasetRid: string): Resource | undefined =>
	resources.find(
		(resource): resource is Resource =>
			resource.type === "dataset" && resource.rid === datasetRid,
	);

const viewDataset = (viewRid: unknown) =>
	typeof viewRid === "string" ? streamByView(viewRid)?.datasetRid : undefined;

const assertViews = async (views: unknown[], operation: string) => {
	for (const view of views) {
		const datasetRid = viewDataset(view);
		if (datasetRid) await assertAccess(datasetRid, operation);
	}
};

const readableViews = async (views: unknown[]) => {
	for (const view of views) {
		const datasetRid = viewDataset(view);
		if (datasetRid && !(await authorize(datasetRid, READ)).allowed) return false;
	}
	return true;
};

const assertJobAccess = async (spec: Record<string, any> | undefined) => {
	if (!spec) return;
	await assertViews([spec.source, spec.join?.right], READ);
	await assertViews([spec.sink], WRITE);
};

const assertMaterializationAccess = async (
	spec: Record<string, any> | undefined,
) => {
	if (!spec) return;
	await assertViews([spec.source], READ);
	if (typeof spec.datasetRid === "string")
		await assertAccess(spec.datasetRid, WRITE);
};

const assertRunAccess = async (run: Run | undefined) => {
	if (run) await assertAccess(run.datasetRid, READ);
	return run;
};

const findRun = (runRid: string) =>
	runs().find(
		(run) =>
			run.jobId === runRid ||
			run.buildId === runRid ||
			`ri.stream-worker.main.run.${run.jobId.split(".").at(-1)}` === runRid ||
			`ri.stream-worker.main.worker.${run.jobId.split(".").at(-1)}` === runRid,
	);

const podBaseFor = (jobId: string) =>
	`stream-worker-${jobId.split(".").at(-1) ?? "0"}-0`;

const streamingMetrics = (datasetRid: string) => {
	const transforms = jobsForDataset(datasetRid);
	return {
		lag: transforms.reduce((sum, job) => sum + job.lag, 0),
		recordsIn: transforms.reduce((sum, job) => sum + job.recordsIn, 0),
		recordsOut: transforms.reduce((sum, job) => sum + job.recordsOut, 0),
		transforms,
	};
};

let resumed: Promise<void> | undefined;
const ensureLoaded = () => {
	resumed ??= Promise.all([resumeJobs(), resumeMaterializations()]).then(
		() => undefined,
	);
	return resumed;
};

const clusterSummary = (run: ReturnType<typeof runs>[number]) => {
	const podName = podBaseFor(run.jobId);
	const running = run.status === "RUNNING";
	return {
		runRid: run.jobId,
		buildRid: run.buildId,
		datasetRid: run.datasetRid,
		branch: run.branch,
		status: run.status,
		startedTime: run.startedTime,
		finishedTime: run.finishedTime,
		jobManager: {
			podName: `${podName}-jm`,
			status: running ? "RUNNING" : "FINISHED",
		},
		taskManagers: [
			{
				podName,
				status: running ? "RUNNING" : "FINISHED",
				slotsTotal: 4,
				slotsAvailable: running ? 2 : 4,
			},
		],
		pods: [`${podName}-jm`, podName],
		...streamingMetrics(run.datasetRid),
	};
};

const defaultLogicDependency = (
	dataset: Resource,
	branch: string,
): LogicDependency => ({
	datasetRid: dataset.rid,
	branch,
	logicVersion: "0.0.0",
	jobProfile: null,
	inMem: false,
	objectsInActions: false,
	extraStreamingTimeseries: false,
	dependencies: [],
	updatedAt: dataset.updatedAt,
});

const applyLogicUpdate = async (
	entry: Record<string, unknown>,
): Promise<LogicDependency | Response> => {
	const datasetRid =
		typeof entry.datasetRid === "string" ? entry.datasetRid.trim() : "";
	if (!datasetRid)
		return badRequest("StreamWorker:InvalidArgument", { field: "datasetRid" });
	const dataset = findDataset(datasetRid);
	if (!dataset) return notFound("StreamWorker:DatasetNotFound", { datasetRid });
	const branch =
		typeof entry.branch === "string" && entry.branch.trim()
			? entry.branch.trim()
			: typeof entry.branchId === "string" && entry.branchId.trim()
				? entry.branchId.trim()
				: "master";
	const key = `${datasetRid}:${branch}`;
	const existing =
		logicDependencies.get(key) ?? defaultLogicDependency(dataset, branch);
	const updated: LogicDependency = {
		datasetRid,
		branch,
		logicVersion:
			typeof entry.logicVersion === "string" && entry.logicVersion.trim()
				? entry.logicVersion.trim()
				: existing.logicVersion,
		jobProfile:
			typeof entry.jobProfile === "string"
				? entry.jobProfile
				: existing.jobProfile,
		inMem: typeof entry.inMem === "boolean" ? entry.inMem : existing.inMem,
		objectsInActions:
			typeof entry.objectsInActions === "boolean"
				? entry.objectsInActions
				: existing.objectsInActions,
		extraStreamingTimeseries:
			typeof entry.extraStreamingTimeseries === "boolean"
				? entry.extraStreamingTimeseries
				: existing.extraStreamingTimeseries,
		dependencies: Array.isArray(entry.dependencies)
			? entry.dependencies
			: existing.dependencies,
		updatedAt: now(),
	};
	logicDependencies.set(key, updated);
	await saveLogicDependencies();
	return updated;
};

export const flinkUi: Service = {
	name: "foundry-stream-worker-flink-ui",
	prefix: flinkUiPrefix,
	async handle(ctx: Ctx) {
		if (ctx.method !== "GET") return undefined;
		await loadJobs();
		const sub = ctx.path.slice(flinkUiPrefix.length).replace(/\/$/, "");
		const match = sub.match(/^\/([^/]+)(?:\/(.*))?$/);
		if (!match) return endpointNotFound("StreamWorker", ctx.method, ctx.path);
		const jobRid = decodeURIComponent(match[1]);
		const run = await assertRunAccess(findRun(jobRid));
		if (!run) return notFound("StreamWorker:WorkerNotFound", { jobRid });
		const running = run.status === "RUNNING";
		return json({
			jobRid: run.jobId,
			buildRid: run.buildId,
			datasetRid: run.datasetRid,
			branch: run.branch,
			status: run.status,
			taskmanagers: 1,
			slotsTotal: 4,
			slotsAvailable: running ? 2 : 4,
			jobsRunning: running ? 1 : 0,
			jobsFinished: running ? 0 : 1,
			jobsCancelled: 0,
			jobsFailed: run.status === "FAILED" ? 1 : 0,
			...streamingMetrics(run.datasetRid),
		});
	},
};

export default {
	name: "foundry-stream-worker",
	prefix,
	async handle(ctx: Ctx) {
		await ensureLoaded();
		const raw = ctx.path.slice(prefix.length).replace(/\/$/, "");
		const sub =
			raw === "/stream-worker"
				? ""
				: raw.startsWith("/stream-worker/")
					? raw.slice("/stream-worker".length)
					: raw;

		if (sub === "/materializations" || sub.startsWith("/materializations/")) {
			const [id, action] = sub.split("/").slice(2).map(decodeURIComponent);
			try {
				if (!id && ctx.method === "GET") {
					const all = await listMaterializations();
					const values = [];
					for (const item of all) {
						if (!item) continue;
						const allowed =
							(await readableViews([item.source])) &&
							(await authorize(item.datasetRid, READ)).allowed;
						if (allowed) values.push(item);
					}
					return json({ values });
				}
				if (!id && (ctx.method === "POST" || ctx.method === "PUT")) {
					const body = await ctx.body();
					await assertMaterializationAccess(body);
					const existing = body?.id
						? await materializationStatus(String(body.id))
						: undefined;
					await assertMaterializationAccess(existing);
					return json(await defineMaterialization(body));
				}
				if (id)
					await assertMaterializationAccess(await materializationStatus(id));
				if (id && !action && ctx.method === "DELETE")
					return (await removeMaterialization(id))
						? json({})
						: notFound("StreamWorker:MaterializationNotFound", { id });
				if (id && action === "start" && ctx.method === "POST")
					return json(await startMaterialization(id));
				if (id && action === "stop" && ctx.method === "POST")
					return json(await stopMaterialization(id));
				if (id && action === "status" && ctx.method === "GET") {
					const status = await materializationStatus(id);
					return status
						? json(status)
						: notFound("StreamWorker:MaterializationNotFound", { id });
				}
			} catch (error) {
				if (error instanceof AccessDeniedError) {
					if (
						id &&
						error.decision.resource === id &&
						error.decision.reason === "role"
					) {
						const { map } = await persistentMap<string, MaterializeSpec>(
							"stream-materializations",
							"specs",
						);
						const spec = map.get(id);
						const source = viewDataset(spec?.source);
						const user = currentUser();
						if (
							spec &&
							(!inOrganization(user, spec.datasetRid) ||
								(source && !inOrganization(user, source)))
						)
							return notFound("StreamWorker:MaterializationNotFound", { id });
					}
					throw error;
				}
				const message = error instanceof Error ? error.message : String(error);
				return message === "materialization not found"
					? notFound("StreamWorker:MaterializationNotFound", { id })
					: badRequest("StreamWorker:InvalidMaterialization", { message });
			}
			return endpointNotFound("StreamWorker", ctx.method, ctx.path);
		}
		if (sub === "/transforms" || sub.startsWith("/transforms/")) {
			const parts = sub.split("/").slice(2).map(decodeURIComponent);
			const [id, action] = parts;
			try {
				if (!id && ctx.method === "GET") {
					const values = [];
					for (const item of await listJobs()) {
						const allowed =
							(await readableViews([item.source])) &&
							(await readableViews([item.sink]));
						if (allowed) values.push(item);
					}
					return json({ values });
				}
				if (!id && (ctx.method === "POST" || ctx.method === "PUT")) {
					const body = await ctx.body();
					await assertJobAccess(body);
					await loadJobs();
					const existing = body?.id ? jobStatus(String(body.id)) : undefined;
					await assertJobAccess(existing);
					return json(await defineJob(body));
				}
				if (id) {
					await loadJobs();
					await assertJobAccess(jobStatus(id));
				}
				if (id && !action && ctx.method === "DELETE")
					return (await removeJob(id))
						? json({})
						: notFound("StreamWorker:TransformNotFound", { id });
				if (id && action === "start" && ctx.method === "POST")
					return json(await startJob(id));
				if (id && action === "stop" && ctx.method === "POST")
					return json(await stopJob(id));
				if (id && action === "status" && ctx.method === "GET") {
					const status = (await listJobs()).find((job) => job.id === id);
					return status
						? json(status)
						: notFound("StreamWorker:TransformNotFound", { id });
				}
			} catch (error) {
				if (error instanceof AccessDeniedError) throw error;
				const message = error instanceof Error ? error.message : String(error);
				return message === "job not found"
					? notFound("StreamWorker:TransformNotFound", { id })
					: badRequest("StreamWorker:InvalidTransform", { message });
			}
			return endpointNotFound("StreamWorker", ctx.method, ctx.path);
		}

		if (ctx.method === "GET" && !sub) {
			const values = [];
			for (const run of runs())
				if ((await authorize(run.datasetRid, READ)).allowed)
					values.push(clusterSummary(run));
			return json({
				values,
				nextPageToken: null,
			});
		}

		if (ctx.method === "POST" && sub === "/updateLogicDependencies") {
			const body = (await ctx.body()) as Record<string, unknown> | unknown[];
			if (Array.isArray(body)) {
				if (!body.length)
					return badRequest("StreamWorker:InvalidArgument", {
						field: "updates",
					});
				const updated: LogicDependency[] = [];
				for (const item of body) {
					if (!item || typeof item !== "object")
						return badRequest("StreamWorker:InvalidArgument", {
							field: "updates",
						});
					const res = await applyLogicUpdate(item as Record<string, unknown>);
					if (res instanceof Response) return res;
					updated.push(res);
				}
				return json({ updated });
			}
			if (!body || typeof body !== "object")
				return badRequest("StreamWorker:InvalidArgument", { field: "body" });
			if (Array.isArray(body.updates)) {
				if (!body.updates.length)
					return badRequest("StreamWorker:InvalidArgument", {
						field: "updates",
					});
				const updated: LogicDependency[] = [];
				for (const item of body.updates) {
					if (!item || typeof item !== "object")
						return badRequest("StreamWorker:InvalidArgument", {
							field: "updates",
						});
					const res = await applyLogicUpdate(item as Record<string, unknown>);
					if (res instanceof Response) return res;
					updated.push(res);
				}
				return json({ updated });
			}
			const res = await applyLogicUpdate(body);
			if (res instanceof Response) return res;
			return json(res);
		}

		if (ctx.method !== "GET") return undefined;

		const hangingMatch = sub.match(
			/^\/datasets\/([^/]+)\/branches\/([^/]+)\/job\/transactions\/hanging$/,
		);
		if (hangingMatch) {
			const datasetRid = decodeURIComponent(hangingMatch[1]);
			const branch = decodeURIComponent(hangingMatch[2]);
			const dataset = findDataset(datasetRid);
			if (!dataset)
				return notFound("StreamWorker:DatasetNotFound", { datasetRid });
			const openTxns = txnsOf(datasetRid)
				.filter((txn) => txn.branchId === branch && txn.status === "OPEN")
				.map((txn) => ({
					transactionRid: txn.rid,
					datasetRid: txn.datasetRid,
					branch: txn.branchId,
					status: txn.status,
					startedAt: txn.startedAt,
				}));
			return json({
				hangingTransactions: openTxns,
				hangingTransactionsByDatasetRid: {
					[datasetRid]: {
						metadata: {
							hangingTransactions: openTxns,
						},
					},
				},
			});
		}

		const logicMatch = sub.match(
			/^\/([^/]+)\/branches\/([^/]+)\/getLogicDependency$/,
		);
		if (logicMatch) {
			const datasetRid = decodeURIComponent(logicMatch[1]);
			const branch = decodeURIComponent(logicMatch[2]);
			const dataset = findDataset(datasetRid);
			if (!dataset)
				return notFound("StreamWorker:DatasetNotFound", { datasetRid });
			const record =
				logicDependencies.get(`${datasetRid}:${branch}`) ??
				defaultLogicDependency(dataset, branch);
			return json(record);
		}

		const summaryMatch = sub.match(/^\/([^/]+)\/summary$/);
		if (summaryMatch) {
			const runRid = decodeURIComponent(summaryMatch[1]);
			const run = await assertRunAccess(findRun(runRid));
			if (!run) return notFound("StreamWorker:WorkerNotFound", { runRid });
			return json(clusterSummary(run));
		}

		const diagMatch = sub.match(
			/^\/([^/]+)\/([^/]+)\/(threaddump|heaphistogram|heapdump|jfr)$/,
		);
		if (diagMatch) {
			const runRid = decodeURIComponent(diagMatch[1]);
			const podName = decodeURIComponent(diagMatch[2]);
			const kind = diagMatch[3];
			if (!podName.trim())
				return badRequest("StreamWorker:InvalidArgument", { field: "podName" });
			const run = await assertRunAccess(findRun(runRid));
			if (!run) return notFound("StreamWorker:WorkerNotFound", { runRid });
			if (kind === "threaddump") {
				return octetStream(
					`Full thread dump OpenJDK 64-Bit Server VM for ${run.jobId} (${podName}):\n\n"flink-main" #1 prio=5 os_prio=0 tid=0x00007f0000001000 nid=0x1 runnable\n   local run state: ${run.status}, branch: ${run.branch}, dataset: ${run.datasetRid}\n`,
				);
			}
			if (kind === "heaphistogram") {
				const dataFiles = filesOf(run.datasetRid).filter((file) => file.transactionRid === run.transactionRid);
				const bytes = dataFiles.reduce((sum, file) => sum + file.sizeBytes, 0);
				return octetStream(
					` num     #instances         #bytes  class name (local dataset buffers)\n-------------------------------------------------------\n   1: ${dataFiles.length} ${bytes} dataset-file\nTotal ${dataFiles.length} ${bytes}\n`,
				);
			}
			if (kind === "heapdump") {
				const snapshot = { datasetRid: run.datasetRid, transactionRid: run.transactionRid, files: filesOf(run.datasetRid).filter((file) => file.transactionRid === run.transactionRid).map(({path, sizeBytes}) => ({path, sizeBytes})) };
				return octetStream(`JAVA PROFILE 1.0.2\0${run.jobId}:${podName}\n${JSON.stringify(snapshot)}`);
			}
			const rawDuration = ctx.url.searchParams.get("durationMillis");
			if (rawDuration !== null) {
				const durationMillis = Number(rawDuration);
				if (!Number.isFinite(durationMillis) || durationMillis <= 0)
					return badRequest("StreamWorker:InvalidArgument", {
						field: "durationMillis",
					});
			}
			const settings = ctx.url.searchParams.get("settings") ?? "default";
			return octetStream(
				`FLR\0${run.jobId}:${podName}:${settings}:${rawDuration ?? "1000"}\n`,
			);
		}

		const rid = raw.includes("ri.");
		return rid
			? notFound("StreamWorker:WorkerNotFound", { path: ctx.path })
			: endpointNotFound("StreamWorker", ctx.method, ctx.path);
	},
} satisfies Service;
