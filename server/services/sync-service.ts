import { demoData } from "../lib/demo-data";
import { kvGet, kvWriter } from "../db";
import { authorize, deniedResponse, READ, readabilityFor, WRITE } from "../lib/access";
import { nextRunTimes, validateCron, validTimeZone } from "../lib/cron";
import { currentUser, fallbackUser, userContext, type CurrentUser } from "../lib/current-user";
import { exportSnapshot, parseExportTarget } from "../lib/dataset-export";
import {
	branchesOf,
	files,
	fileData,
	filesOf,
	isDataset,
	notifyTransactionCommit,
	resources,
	scheduleFlush,
	transactions,
	txnsOf,
} from "../lib/store";
import { type Ctx, json, type Service } from "../router";

type SyncKey = {
	datasetRid: string;
	branchId: string;
	targetName: string;
};

type SyncMode = "SNAPSHOT" | "INCREMENTAL";

type Schedule = {
	cronExpression?: string;
	timeZone?: string;
	intervalSeconds?: number;
};

type RetryPolicy = {
	maxAttempts: number;
	initialDelayMs: number;
	maxDelayMs: number;
};

type SyncJob = {
	jobRid: string;
	datasetRid: string;
	branchId: string;
	targetName: string;
	status: "SUCCESS" | "FAILURE" | "RUNNING" | "ABORTED";
	startTime: string;
	stopTime: string;
	transactionRange: {
		startTransactionRid: string | null;
		endTransactionRid: string | null;
	};
	outputTransactionRid?: string | null;
	syncRecord: {
		tableName: string;
		error?: { message: string; exceptionClass: string };
	};
	errorMessage?: string;
	mode: SyncMode;
	trigger: "MANUAL" | "SCHEDULE" | "RETRY";
	attempt: number;
	filesCopied: number;
	rowsCopied: number;
	bytesCopied: number;
	durationMs: number;
};

type SyncState = {
	status: "IDLE" | "PENDING_SYNC" | "SYNCING";
	mode?: SyncMode;
	paused?: boolean;
	watermarkTransactionRid?: string | null;
	nextRunAt?: string | null;
	retryAt?: string | null;
	attempt?: number;
	syncProperties: Record<string, unknown>;
	outputRid?: string | null;
	actor?: CurrentUser;
	lastSync?: SyncJob;
	lastSuccessfulSync?: SyncJob;
};

type Sync = {
	syncKey: SyncKey;
	syncState: SyncState;
};

const normalizeSync = (sync: Sync): Sync => ({
	...sync,
	syncState: {
		...sync.syncState,
		status:
			sync.syncState.status === "SYNCING"
				? "IDLE"
				: (sync.syncState.status ?? "IDLE"),
		mode: sync.syncState.mode ?? "SNAPSHOT",
		paused: sync.syncState.paused ?? false,
		watermarkTransactionRid: sync.syncState.watermarkTransactionRid ?? null,
		nextRunAt: sync.syncState.nextRunAt ?? null,
		retryAt: sync.syncState.retryAt ?? null,
		attempt: sync.syncState.attempt ?? 0,
		syncProperties: sync.syncState.syncProperties ?? {},
		outputRid: sync.syncState.outputRid ?? null,
		lastSync: sync.syncState.lastSync,
		lastSuccessfulSync: sync.syncState.lastSuccessfulSync,
	},
});

const syncs = new Map<string, Sync>(
	((await kvGet<Sync[]>("sync-service", "syncs")) ?? []).map((sync) => [
		`${sync.syncKey.datasetRid}|${sync.syncKey.branchId}|${sync.syncKey.targetName}`,
		normalizeSync(sync),
	]),
);

const jobs = new Map<string, SyncJob>(
	((await kvGet<SyncJob[]>("sync-service", "jobs")) ?? []).map((job) => [
		job.jobRid,
		job,
	]),
);

const saveSyncs = kvWriter("sync-service", "syncs", () => [...syncs.values()]);
const saveJobs = kvWriter("sync-service", "jobs", () => [...jobs.values()]);

const keyOf = (datasetRid: string, branchId: string, targetName: string) =>
	`${datasetRid}|${branchId}|${targetName}`;

let clock = () => Date.now();

export const setSyncClock = (next: () => number) => {
	clock = next;
};

const now = () => new Date(clock()).toISOString();

const running = new Set<string>();
const abortChecks = new Map<string, Promise<void>>();

const defaultRetry: RetryPolicy = {
	maxAttempts: 3,
	initialDelayMs: 1000,
	maxDelayMs: 3600000,
};

const conjureError = (
	status: number,
	errorName: string,
	parameters: Record<string, unknown>,
) =>
	json(
		{
			errorCode:
				status === 404
					? "NOT_FOUND"
					: status === 409
						? "CONFLICT"
						: "INVALID_ARGUMENT",
			errorName,
			errorInstanceId: crypto.randomUUID(),
			parameters,
		},
		{ status },
	);

const datasetNotFound = (datasetRid: string) =>
	conjureError(404, "SyncService:DatasetNotFound", { datasetRid });

const branchNotFound = (datasetRid: string, branchId: string) =>
	conjureError(404, "SyncService:BranchNotFound", { datasetRid, branchId });

const guard = async (datasetRid: string, operation: string) => {
	const decision = await authorize(datasetRid, operation);
	return decision.allowed ? undefined : deniedResponse(decision);
};

const actorOf = ({ sessionId: _session, tokenId: _token, ...user }: CurrentUser): CurrentUser => user;

const publicSync = (sync: Sync): Sync => {
	if (!sync.syncState.actor) return sync;
	const { actor, ...syncState } = sync.syncState;
	return { ...sync, syncState: { ...syncState, actor: actorOf(actor) } };
};

const syncNotFound = (datasetRid: string, branchId: string, targetName: string) =>
	conjureError(404, "SyncService:SyncNotFound", {
		datasetRid,
		branchId,
		targetName,
	});

const outputRidFrom = (body: Record<string, unknown>) => {
	const nested = body.syncState as Record<string, unknown> | undefined;
	const properties = body.syncProperties as Record<string, unknown> | undefined;
	const spec = properties?.syncSpec as Record<string, unknown> | undefined;
	const candidates = [
		body.outputRid,
		nested?.outputRid,
		properties?.outputRid,
		spec?.outputRid,
	];
	return candidates.find(
		(value): value is string => typeof value === "string" && value.length > 0,
	);
};

const latestCommitted = (datasetRid: string, branchId: string) =>
	txnsOf(datasetRid)
		.filter(
			(transaction) =>
				transaction.branchId === branchId && transaction.status === "COMMITTED",
		)
		.at(-1);

const visibleFiles = (datasetRid: string, branchId: string) => {
	const committed = txnsOf(datasetRid).filter(
		(transaction) =>
			transaction.branchId === branchId && transaction.status === "COMMITTED",
	);
	const snapshot = committed.findLastIndex(
		(transaction) => transaction.type === "SNAPSHOT",
	);
	const visibleTransactions = snapshot < 0 ? committed : committed.slice(snapshot);
	return [
		...new Map(
			visibleTransactions
				.flatMap((transaction) =>
					filesOf(datasetRid).filter(
						(file) => file.transactionRid === transaction.rid,
					),
				)
				.map((file) => [file.path, file]),
		).values(),
	];
};

const asRecord = (value: unknown) =>
	value && typeof value === "object" ? (value as Record<string, unknown>) : {};

const scheduleOf = (sync: Sync): Schedule | null => {
	const schedule = asRecord(asRecord(sync.syncState.syncProperties).schedule);
	if (typeof schedule.cronExpression === "string")
		return {
			cronExpression: schedule.cronExpression,
			timeZone:
				typeof schedule.timeZone === "string" ? schedule.timeZone : "UTC",
		};
	if (typeof schedule.intervalSeconds === "number")
		return { intervalSeconds: schedule.intervalSeconds };
	return null;
};

const retryOf = (sync: Sync): RetryPolicy => {
	const retry = asRecord(asRecord(sync.syncState.syncProperties).retry);
	const nonNegative = (value: unknown, fallback: number) =>
		typeof value === "number" && value >= 0 ? value : fallback;
	return {
		maxAttempts: Math.max(
			1,
			nonNegative(retry.maxAttempts, defaultRetry.maxAttempts),
		),
		initialDelayMs: nonNegative(retry.initialDelayMs, defaultRetry.initialDelayMs),
		maxDelayMs: nonNegative(retry.maxDelayMs, defaultRetry.maxDelayMs),
	};
};

const nextScheduled = (sync: Sync, from: number) => {
	const schedule = scheduleOf(sync);
	if (!schedule) return null;
	if (schedule.cronExpression)
		return (
			nextRunTimes(
				schedule.cronExpression,
				schedule.timeZone ?? "UTC",
				1,
				new Date(from),
			)[0]?.toISOString() ?? null
		);
	return new Date(from + (schedule.intervalSeconds ?? 0) * 1000).toISOString();
};

const rawTarget = (body: Record<string, unknown>) =>
	body.externalTarget ?? asRecord(asRecord(body.syncProperties).syncSpec).externalTarget ?? asRecord(body.syncSpec).externalTarget;

const validateConfiguration = (body: Record<string, unknown>) => {
	const external = rawTarget(body);
	if (external !== undefined && external !== null) {
		if (!parseExportTarget(external))
			return "externalTarget must be a postgres target with a secret reference, schema and table";
		if (body.mode === "INCREMENTAL")
			return "externalTarget only supports SNAPSHOT mode";
	}
	if (
		body.mode !== undefined &&
		body.mode !== "SNAPSHOT" &&
		body.mode !== "INCREMENTAL"
	)
		return "mode must be SNAPSHOT or INCREMENTAL";
	if (body.schedule !== undefined && body.schedule !== null) {
		const schedule = asRecord(body.schedule);
		if (typeof schedule.cronExpression === "string") {
			const problem = validateCron(schedule.cronExpression);
			if (problem) return problem;
			if (
				typeof schedule.timeZone === "string" &&
				!validTimeZone(schedule.timeZone)
			)
				return "Unknown time zone";
		} else if (
			typeof schedule.intervalSeconds !== "number" ||
			!(schedule.intervalSeconds >= 1)
		)
			return "schedule needs a cronExpression or an intervalSeconds of at least 1";
	}
	if (body.retry !== undefined && body.retry !== null) {
		const retry = asRecord(body.retry);
		for (const field of ["maxAttempts", "initialDelayMs", "maxDelayMs"])
			if (
				retry[field] !== undefined &&
				(typeof retry[field] !== "number" || (retry[field] as number) < 0)
			)
				return `retry.${field} must be a non-negative number`;
	}
	return undefined;
};

const committedOf = (datasetRid: string, branchId: string) =>
	txnsOf(datasetRid).filter(
		(transaction) =>
			transaction.branchId === branchId && transaction.status === "COMMITTED",
	);

const planCopy = (sync: Sync) => {
	const { datasetRid, branchId } = sync.syncKey;
	const committed = committedOf(datasetRid, branchId);
	const end = committed.at(-1)?.rid ?? null;
	const watermark = sync.syncState.watermarkTransactionRid ?? null;
	const watermarkIndex = watermark
		? committed.findIndex((transaction) => transaction.rid === watermark)
		: -1;
	if (sync.syncState.mode !== "INCREMENTAL" || watermarkIndex < 0)
		return {
			type: "SNAPSHOT" as const,
			files: visibleFiles(datasetRid, branchId),
			start: null,
			end,
		};
	const pending = committed.slice(watermarkIndex + 1);
	if (!pending.length)
		return { type: "APPEND" as const, files: [], start: watermark, end };
	if (pending.some((transaction) => transaction.type === "SNAPSHOT"))
		return {
			type: "SNAPSHOT" as const,
			files: visibleFiles(datasetRid, branchId),
			start: pending[0].rid,
			end,
		};
	const pendingRids = new Set(pending.map((transaction) => transaction.rid));
	return {
		type: "APPEND" as const,
		files: [
			...new Map(
				filesOf(datasetRid)
					.filter((file) => pendingRids.has(file.transactionRid))
					.map((file) => [file.path, file]),
			).values(),
		],
		start: pending[0].rid,
		end,
	};
};

const countRows = (path: string, data: string | Uint8Array) => {
	const text = typeof data === "string" ? data : new TextDecoder().decode(data);
	const lines = text.split("\n").filter((line) => line.length > 0).length;
	return path.toLowerCase().endsWith(".csv") ? Math.max(0, lines - 1) : lines;
};

const copyToOutput = async (sync: Sync) => {
	const copy = planCopy(sync);
	const external = parseExportTarget(rawTarget(sync.syncState.syncProperties));
	if (external) {
		const actor = sync.syncState.actor ?? fallbackUser;
		const exported = await userContext.run(actor, () =>
			exportSnapshot(sync.syncKey.datasetRid, sync.syncKey.branchId, external),
		);
		return { ...copy, ...exported, transactionRid: null };
	}
	const outputRid = sync.syncState.outputRid;
	const totals = { filesCopied: 0, rowsCopied: 0, bytesCopied: 0 };
	if (!outputRid) return { ...copy, ...totals, transactionRid: null };
	if (!isDataset(outputRid))
		throw new Error(`output dataset ${outputRid} does not exist`);
	const outputBranch = branchesOf(outputRid).find(
		(branch) => branch.id === sync.syncKey.branchId,
	);
	if (!outputBranch)
		throw new Error(
			`output dataset ${outputRid} has no branch ${sync.syncKey.branchId}`,
		);
	if (copy.type === "APPEND" && !copy.files.length)
		return { ...copy, ...totals, transactionRid: null };

	const timestamp = now();
	const transactionRid = `ri.foundry.main.transaction.${crypto.randomUUID()}`;
	transactions.push({
		rid: transactionRid,
		datasetRid: outputRid,
		branchId: sync.syncKey.branchId,
		status: "COMMITTED",
		type: copy.type,
		startedAt: timestamp,
		closedAt: timestamp,
	});
	for (const file of copy.files) {
		files.push({
			datasetRid: outputRid,
			transactionRid,
			path: file.path,
			sizeBytes: file.sizeBytes,
			content: file.content,
			...(file.bytes ? { bytes: file.bytes } : {}),
		});
		totals.filesCopied += 1;
		totals.bytesCopied += file.sizeBytes;
		totals.rowsCopied += countRows(file.path, fileData(file));
	}
	const output = resources.find((resource) => resource.rid === outputRid);
	if (output) output.updatedAt = timestamp;
	notifyTransactionCommit(outputRid);
	scheduleFlush();
	return { ...copy, ...totals, transactionRid };
};

const runSync = async (
	sync: Sync,
	trigger: SyncJob["trigger"] = "MANUAL",
): Promise<SyncJob | null> => {
	const { datasetRid, branchId, targetName } = sync.syncKey;
	const key = keyOf(datasetRid, branchId, targetName);
	if (running.has(key)) return null;
	running.add(key);
	const started = clock();
	const attempt = (sync.syncState.attempt ?? 0) + 1;
	try {
		sync.syncState.status = "SYNCING";
		sync.syncState.retryAt = null;
		const base = {
			jobRid: `ri.foundry-sync.main.job.${crypto.randomUUID()}`,
			datasetRid,
			branchId,
			targetName,
			startTime: new Date(started).toISOString(),
			mode: sync.syncState.mode ?? "SNAPSHOT",
			trigger,
			attempt,
		};
		const pending: SyncJob = {
			...base, status: "RUNNING", stopTime: "",
			transactionRange: { startTransactionRid: sync.syncState.watermarkTransactionRid ?? null, endTransactionRid: null },
			syncRecord: { tableName: tableNameFor(sync) },
			filesCopied: 0, rowsCopied: 0, bytesCopied: 0, durationMs: 0,
		};
		jobs.set(pending.jobRid, pending);
		await Promise.all([saveSyncs(), saveJobs()]);
		await abortChecks.get(pending.jobRid);
		if (pending.status === "ABORTED") return pending;
		let job: SyncJob;
		try {
			const result = await copyToOutput(sync);
			job = {
				...base,
				status: "SUCCESS",
				stopTime: now(),
				transactionRange: {
					startTransactionRid: result.start,
					endTransactionRid: result.end,
				},
				outputTransactionRid: result.transactionRid,
				syncRecord: { tableName: tableNameFor(sync) },
				filesCopied: result.filesCopied,
				rowsCopied: result.rowsCopied,
				bytesCopied: result.bytesCopied,
				durationMs: clock() - started,
			};
			sync.syncState.watermarkTransactionRid = result.end;
			sync.syncState.attempt = 0;
			sync.syncState.lastSuccessfulSync = job;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			job = {
				...base,
				status: "FAILURE",
				stopTime: now(),
				transactionRange: {
					startTransactionRid: sync.syncState.watermarkTransactionRid ?? null,
					endTransactionRid: null,
				},
				outputTransactionRid: null,
				syncRecord: {
					tableName: tableNameFor(sync),
					error: { message, exceptionClass: "SyncError" },
				},
				errorMessage: message,
				filesCopied: 0,
				rowsCopied: 0,
				bytesCopied: 0,
				durationMs: clock() - started,
			};
			const policy = retryOf(sync);
			if (attempt < policy.maxAttempts) {
				sync.syncState.attempt = attempt;
				sync.syncState.retryAt = new Date(
					clock() +
						Math.min(policy.maxDelayMs, policy.initialDelayMs * 2 ** (attempt - 1)),
				).toISOString();
			} else {
				sync.syncState.attempt = 0;
			}
		}
		jobs.set(job.jobRid, job);
		sync.syncState.status = "IDLE";
		sync.syncState.lastSync = job;
		if (trigger !== "RETRY")
			sync.syncState.nextRunAt = nextScheduled(sync, clock());
		await Promise.all([saveSyncs(), saveJobs()]);
		return job;
	} finally {
		running.delete(key);
	}
};

export const tickSyncs = async () => {
	const at = clock();
	const started: SyncJob[] = [];
	for (const sync of [...syncs.values()]) {
		if (sync.syncState.paused) continue;
		const { retryAt, nextRunAt } = sync.syncState;
		const trigger =
			retryAt && Date.parse(retryAt) <= at
				? "RETRY"
				: !retryAt && nextRunAt && Date.parse(nextRunAt) <= at
					? "SCHEDULE"
					: null;
		if (!trigger) continue;
		const job = await runSync(sync, trigger);
		if (job) started.push(job);
	}
	return started;
};

setInterval(() => {
	tickSyncs().catch(() => {});
}, 1000).unref();

const LIME_TARGET = "lime-target";

const stableIndexName = (datasetRid: string, branchId: string) =>
	`ri.foundry-sync-lime.main.index.${datasetRid.split(".").at(-1)}-${branchId}`;

const tableNameFor = (sync: Sync) => {
	const external = parseExportTarget(rawTarget(sync.syncState.syncProperties));
	if (external) return `${external.schema}.${external.table}`;
	return sync.syncKey.targetName === LIME_TARGET
		? stableIndexName(sync.syncKey.datasetRid, sync.syncKey.branchId)
		: (resources.find((resource) => resource.rid === sync.syncKey.datasetRid)
				?.name ?? sync.syncKey.datasetRid);
};

const seededJob = (sync: Sync): SyncJob | undefined => {
	const end = latestCommitted(sync.syncKey.datasetRid, sync.syncKey.branchId);
	if (!end) return undefined;
	const stopTime = end.closedAt ?? end.startedAt;
	return {
		jobRid: `ri.foundry-sync.main.job.${sync.syncKey.targetName}-${sync.syncKey.datasetRid.split(".").at(-1)}`,
		datasetRid: sync.syncKey.datasetRid,
		branchId: sync.syncKey.branchId,
		targetName: sync.syncKey.targetName,
		status: "SUCCESS",
		startTime: end.startedAt,
		stopTime,
		transactionRange: {
			startTransactionRid: end.rid,
			endTransactionRid: end.rid,
		},
		outputTransactionRid: null,
		syncRecord: { tableName: tableNameFor(sync) },
		mode: sync.syncState.mode ?? "SNAPSHOT",
		trigger: "MANUAL",
		attempt: 1,
		filesCopied: 0,
		rowsCopied: 0,
		bytesCopied: 0,
		durationMs: 0,
	};
};

const withSeededHistory = (sync: Sync): Sync => {
	if (sync.syncState.lastSync || sync.syncState.status !== "IDLE") return sync;
	const job = seededJob(sync);
	if (!job) return sync;
	return {
		...sync,
		syncState: { ...sync.syncState, lastSync: job, lastSuccessfulSync: job },
	};
};

const targets = [
	{
		targetName: "demo-target",
		targetDisplayName: "Demo Target",
		targetType: "REST",
	},
	{
		targetName: LIME_TARGET,
		targetDisplayName: "Lime",
		targetType: "lime",
	},
];

const demoSync = (): Sync => ({
	syncKey: {
		datasetRid: "ri.foundry.main.dataset.airports",
		branchId: "master",
		targetName: "demo-target",
	},
	syncState: {
		status: "IDLE",
		syncProperties: { syncSpec: { syncType: "REST" }, autoSync: true },
		outputRid: null,
	},
});

const limeSync = (datasetRid: string, branchId: string): Sync => ({
	syncKey: { datasetRid, branchId, targetName: LIME_TARGET },
	syncState: {
		status: "IDLE",
		syncProperties: {
			autoSync: true,
			syncSpec: {
				syncType: "lime",
				configurations: {
					targetName: LIME_TARGET,
					syncType: "lime",
					stableIndexName: stableIndexName(datasetRid, branchId),
				},
			},
		},
		outputRid: null,
	},
});

const withLimeConfigurations = (sync: Sync): Sync => {
	if (sync.syncKey.targetName !== LIME_TARGET) return sync;
	const properties = sync.syncState.syncProperties as Record<string, unknown>;
	const spec = (properties.syncSpec ?? {}) as Record<string, unknown>;
	const configurations = (spec.configurations ?? {}) as Record<string, unknown>;
	return {
		...sync,
		syncState: {
			...sync.syncState,
			syncProperties: {
				...properties,
				syncSpec: {
					...spec,
					syncType: spec.syncType ?? "lime",
					configurations: {
						targetName: LIME_TARGET,
						...configurations,
						syncType: configurations.syncType ?? "lime",
						stableIndexName:
							configurations.stableIndexName ??
							stableIndexName(sync.syncKey.datasetRid, sync.syncKey.branchId),
					},
				},
			},
		},
	};
};

const syncList = (datasetRid: string) => {
	const results = [...syncs.values()]
		.filter((sync) => sync.syncKey.datasetRid === datasetRid)
		.map((sync) => publicSync(withLimeConfigurations(sync)));
	if (
		demoData() &&
		datasetRid === "ri.foundry.main.dataset.airports" &&
		!results.some((sync) => sync.syncKey.targetName === "demo-target")
	) {
		results.push(demoSync());
	}
	if (
		datasetRid === "ri.foundry.main.dataset.airports" &&
		!results.some((sync) => sync.syncKey.targetName === LIME_TARGET)
	) {
		results.push(limeSync(datasetRid, "master"));
	}
	return results.map(withSeededHistory);
};

export default {
	name: "foundry-sync",
	prefix: "/foundry-sync/api",
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(this.prefix.length);

		if (path === "/targets/info" && ctx.method === "GET") {
			const datasetRid = ctx.url.searchParams.get("datasetRid");
			if (datasetRid && !isDataset(datasetRid)) return datasetNotFound(datasetRid);
			const readable = await readabilityFor();
			const configured = (datasetRid ? syncList(datasetRid) : [...syncs.values()]).filter((sync) => readable(sync.syncKey.datasetRid));
			const available = new Map(targets.map((target) => [target.targetName, target]));
			for (const { syncKey, syncState } of configured) {
				const { targetName } = syncKey;
				if (available.has(targetName)) continue;
				const spec = asRecord(syncState.syncProperties.syncSpec);
				available.set(targetName, {
					targetName,
					targetDisplayName: targetName,
					targetType: typeof spec.syncType === "string" ? spec.syncType : "REST",
				});
			}
			return json([...available.values()]);
		}

		if (path === "/sync2/datasets/syncs" && ctx.method === "POST") {
			const body = await ctx.body();
			if (!Array.isArray(body)) return json([]);
			const readable = await readabilityFor();
			return json(body.filter((datasetRid) => typeof datasetRid === "string" && readable(datasetRid)).flatMap((datasetRid) => syncList(datasetRid)));
		}

		const getMatch = /^\/sync2\/dataset\/([^/]+)\/syncs$/.exec(path);
		if (getMatch && ctx.method === "GET") {
			const datasetRid = decodeURIComponent(getMatch[1]);
			return json(syncList(datasetRid));
		}

		const outputMatch = /^\/sync2\/output\/([^/]+)\/info$/.exec(path);
		if (outputMatch && ctx.method === "GET") {
			const outputRid = decodeURIComponent(outputMatch[1]);
			const sync = [...syncs.values()].find(
				(sync) => sync.syncState.outputRid === outputRid,
			);
			if (!sync)
				return conjureError(404, "SyncService:OutputRidNotFound", { outputRid });
			const denied = await guard(sync.syncKey.datasetRid, READ);
			if (denied) return denied;
			return json(publicSync(withLimeConfigurations(sync)));
		}

		const match = /^\/sync2\/dataset\/([^/]+)\/branch\/([^/]+)\/target\/([^/]+)\/sync$/.exec(path);
		if (match) {
			const datasetRid = decodeURIComponent(match[1]);
			const branchId = decodeURIComponent(match[2]);
			const targetName = decodeURIComponent(match[3]);
			const key = keyOf(datasetRid, branchId, targetName);

			if (ctx.method === "DELETE") {
				const denied = await guard(datasetRid, WRITE);
				if (denied) return denied;
				if (running.has(key)) return conjureError(409, "SyncService:SyncAlreadyRunning", { datasetRid, branchId, targetName });
				if (!syncs.delete(key)) return syncNotFound(datasetRid, branchId, targetName);
				await saveSyncs();
				return new Response(null, { status: 204 });
			}

			if (ctx.method === "PUT" || ctx.method === "POST") {
				if (!isDataset(datasetRid)) return datasetNotFound(datasetRid);
				if (!branchesOf(datasetRid).some((branch) => branch.id === branchId)) {
					return branchNotFound(datasetRid, branchId);
				}

				const body = asRecord(await ctx.body());
				const problem = validateConfiguration(body);
				if (problem)
					return conjureError(400, "SyncService:InvalidSyncConfiguration", {
						message: problem,
					});
				if (rawTarget(body) !== undefined && rawTarget(body) !== null) {
					if (!currentUser().isAdmin)
						return json(
							{
								errorCode: "PERMISSION_DENIED",
								errorName: "Default:PermissionDenied",
							},
							403,
						);
					if (!(await authorize(datasetRid, READ)).allowed)
						return json(
							{
								errorCode: "PERMISSION_DENIED",
								errorName: "Default:PermissionDenied",
							},
							403,
						);
				}
				const previous = syncs.get(key)?.syncState;
				if (running.has(key)) return conjureError(409, "SyncService:SyncAlreadyRunning", { datasetRid, branchId, targetName });
				const properties = ctx.method === "POST" ? { ...previous?.syncProperties, ...body } : body;
				if (rawTarget(properties) && (properties.mode ?? previous?.mode) === "INCREMENTAL")
					return conjureError(400, "SyncService:InvalidSyncConfiguration", {
						message: "externalTarget only supports SNAPSHOT mode",
					});
				const sync: Sync = normalizeSync({
					syncKey: { datasetRid, branchId, targetName },
					syncState: {
						...(previous ?? { status: "IDLE" }),
						syncProperties: properties,
						actor: actorOf(currentUser()),
						mode:
							(body.mode as SyncMode | undefined) ??
							previous?.mode ??
							"SNAPSHOT",
						outputRid: outputRidFrom(body) ?? previous?.outputRid ?? null,
					},
				});
				sync.syncState.nextRunAt = nextScheduled(sync, clock());
				syncs.set(key, sync);
				await saveSyncs();
				return json(publicSync(withLimeConfigurations(sync)));
			}
		}

		const runMatch = /^\/runner\/dataset\/([^/]+)\/branch\/([^/]+)\/target\/([^/]+)\/run$/.exec(path);
		if (runMatch && ctx.method === "POST") {
			const datasetRid = decodeURIComponent(runMatch[1]);
			const branchId = decodeURIComponent(runMatch[2]);
			const targetName = decodeURIComponent(runMatch[3]);
			if (!isDataset(datasetRid)) return datasetNotFound(datasetRid);
			if (!branchesOf(datasetRid).some((branch) => branch.id === branchId)) {
				return branchNotFound(datasetRid, branchId);
			}
			const sync = syncs.get(keyOf(datasetRid, branchId, targetName));
			if (!sync) return syncNotFound(datasetRid, branchId, targetName);
			if (
				parseExportTarget(rawTarget(sync.syncState.syncProperties)) &&
				!(await authorize(datasetRid, READ)).allowed
			)
				return json(
					{
						errorCode: "PERMISSION_DENIED",
						errorName: "Default:PermissionDenied",
					},
					403,
				);
			const job = await runSync(sync);
			if (!job)
				return conjureError(409, "SyncService:SyncAlreadyRunning", {
					datasetRid,
					branchId,
					targetName,
				});
			return json(job);
		}

		const jobsMatch =
			/^\/runner\/dataset\/([^/]+)\/branch\/([^/]+)\/target\/([^/]+)\/jobs$/.exec(
				path,
			);
		if (jobsMatch && ctx.method === "GET") {
			const [datasetRid, branchId, targetName] = jobsMatch
				.slice(1)
				.map(decodeURIComponent);
			return json(
				[...jobs.values()]
					.filter(
						(job) =>
							job.datasetRid === datasetRid &&
							job.branchId === branchId &&
							job.targetName === targetName,
					)
					.sort((a, b) => b.startTime.localeCompare(a.startTime)),
			);
		}

		const pauseMatch =
			/^\/sync2\/dataset\/([^/]+)\/branch\/([^/]+)\/target\/([^/]+)\/sync\/(pause|resume)$/.exec(
				path,
			);
		if (pauseMatch && ctx.method === "POST") {
			const [datasetRid, branchId, targetName] = pauseMatch
				.slice(1, 4)
				.map(decodeURIComponent);
			const denied = await guard(datasetRid, WRITE);
			if (denied) return denied;
			const sync = syncs.get(keyOf(datasetRid, branchId, targetName));
			if (!sync) return syncNotFound(datasetRid, branchId, targetName);
			const pausing = pauseMatch[4] === "pause";
			sync.syncState.paused = pausing;
			if (!pausing) sync.syncState.nextRunAt = nextScheduled(sync, clock());
			await saveSyncs();
			return json(publicSync(withLimeConfigurations(sync)));
		}

		const abortMatch = /^(?:\/jobs|\/runner\/job)\/([^/]+)$/.exec(path);
		if (abortMatch && ctx.method === "DELETE") {
			const jobRid = decodeURIComponent(abortMatch[1]);
			const job = jobs.get(jobRid);
			if (!job) return conjureError(404, "SyncService:JobNotFound", { jobRid });
			const checked = Promise.withResolvers<void>();
			if (job.status === "RUNNING") abortChecks.set(jobRid, checked.promise);
			try {
				const denied = await guard(job.datasetRid, WRITE);
				if (denied) return denied;
				if (job.status !== "RUNNING") return new Response(null, { status: 204 });
				job.status = "ABORTED";
				job.stopTime = now();
				job.durationMs = Math.max(0, clock() - Date.parse(job.startTime));
				const sync = syncs.get(keyOf(job.datasetRid, job.branchId, job.targetName));
				if (sync) {
					sync.syncState.status = "IDLE";
					sync.syncState.retryAt = null;
					sync.syncState.lastSync = job;
					sync.syncState.nextRunAt = nextScheduled(sync, clock());
				}
			} finally {
				abortChecks.delete(jobRid);
				checked.resolve();
			}
			await Promise.all([saveSyncs(), saveJobs()]);
			return new Response(null, { status: 204 });
		}

		const jobMatch = /^\/runner\/jobs\/([^/]+)$/.exec(path);
		if (jobMatch && ctx.method === "GET") {
			const jobRid = decodeURIComponent(jobMatch[1]);
			const job = jobs.get(jobRid);
			if (!job)
				return conjureError(404, "SyncService:JobNotFound", { jobRid });
			const denied = await guard(job.datasetRid, READ);
			if (denied) return denied;
			return json(job);
		}

		return undefined;
	},
} satisfies Service;
