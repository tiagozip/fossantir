import { randomUUID } from "node:crypto";
import { kvGet, kvSet } from "../db";
import { AccessDeniedError, WRITE } from "../lib/access";
import { buildRuns, saveBuildRuns } from "../lib/build-runs";
import { currentUser } from "../lib/current-user";
import { byRid, resources, schemaOf, scheduleFlush } from "../lib/store";
import {
	latestStream,
	onStreamAppend,
	partitionIds,
	readRecords,
	type Stream,
} from "../lib/streams";
import { putPoints, type TsPoint } from "../lib/ts-points";
import { execute } from "../query/executor";
import { limit, scan } from "../query/plan";
import { json, type Service } from "../router";
import { seriesAccess } from "./time-series-catalog";

type SyncType = "dataset" | "streaming";

type TimeColumn =
	| { type: "timeType"; timeType: { name: string } }
	| { type: "longType"; longType: { name: string; timeUnit?: string } };

type SyncInput = {
	id: string;
	seriesIdColumn: string;
	valueColumn: string;
	timeColumn: TimeColumn;
	ingestionTimeColumn?: TimeColumn;
	namespace?: unknown;
	shouldTruncateOnSnapshot?: boolean;
	shouldWriteCodexLocators?: boolean;
	shouldWriteToCacheDuringSyncRun?: boolean;
};

type SyncRun = {
	id: string;
	syncV2: { syncId: string; version: number };
	startTime: string;
	endTime: string;
	status:
		| { type: "succeeded"; succeeded: Record<string, never> }
		| { type: "failed"; failed: { message: string } };
	viewInfo: Record<string, { type: SyncType; pointsWritten: number }>;
	checkpoints?: Record<string, unknown>;
};

type Sync = {
	id: string;
	version: number;
	name: string;
	parent: string | null;
	syncType: SyncType | null;
	inputs: SyncInput[];
	inputsType?: "hydrated" | "onDemand";
	additionalResources?: string[];
	assumedMarkings?: string[];
	indexDatasetViewInputs?: boolean;
	replayWindow?: unknown;
	isScheduleEnabled: boolean;
	sparkProfiles: string[];
	flinkProfiles: string[];
	livePoints: number;
	skipWritingPerSeriesInfo?: boolean;
	migratedAt?: string;
	overwritePolicy?: unknown;
	createdBy: string;
	createdAt: string;
	updatedAt: string;
};

type State = { syncs: Record<string, Sync>; runs: Record<string, SyncRun[]> };

const prefix = "/time-series-catalog/api/v3/syncs";
const namespace = "time-series-sync";
const maxRuns = 50;
const backfillRows = 100_000;

let queue: Promise<unknown> = Promise.resolve();

const load = async (): Promise<State> =>
	(await kvGet<State>(namespace, "state")) ?? { syncs: {}, runs: {} };

const exclusive = <T>(task: (current: State) => Promise<T> | T) => {
	const next = queue.then(async () => {
		const current = await load();
		const before = new Map(
			Object.values(current.syncs).map((sync) => [sync.id, view(sync)]),
		);
		const result = await task(current);
		await kvSet(namespace, "state", current);
		for (const sync of Object.values(current.syncs)) {
			const previous = before.get(sync.id);
			if (previous?.version === sync.version) continue;
			if (previous)
				await kvSet(`${namespace}:versions`, `${sync.id}:${previous.version}`, previous);
			await kvSet(`${namespace}:versions`, `${sync.id}:${sync.version}`, view(sync));
		}
		return result;
	});
	queue = next.catch(() => undefined);
	return next;
};

const error = (
	status: number,
	errorCode: string,
	errorName: string,
	parameters: Record<string, unknown>,
) =>
	json(
		{ errorCode, errorName, errorInstanceId: randomUUID(), parameters },
		{ status },
	);

const notFound = (syncId: string) =>
	error(404, "NOT_FOUND", "TimeSeriesCatalog:SyncNotFound", { syncId });

const invalid = (message: string) =>
	error(400, "INVALID_ARGUMENT", "Default:InvalidArgument", { message });

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const newSyncId = () => `ri.time-series-catalog.main.sync.${randomUUID()}`;

const configurationOf = (sync: Sync) => {
	if (!sync.syncType) return null;
	const inputsType = sync.inputsType ?? "onDemand";
	const body = {
		inputs: { type: inputsType, [inputsType]: sync.inputs },
		additionalResources: sync.additionalResources ?? [],
		assumedMarkings: sync.assumedMarkings ?? [],
		isScheduleEnabled: sync.isScheduleEnabled,
		skipWritingPerSeriesInfo: sync.skipWritingPerSeriesInfo ?? false,
		sparkProfiles: sync.sparkProfiles,
		...(sync.syncType === "streaming"
			? { flinkProfiles: sync.flinkProfiles, replayWindow: sync.replayWindow }
			: { indexDatasetViewInputs: sync.indexDatasetViewInputs }),
	};
	return { type: sync.syncType, [sync.syncType]: body };
};

const view = (sync: Sync) => ({
	id: sync.id,
	version: sync.version,
	name: sync.name,
	parent: sync.parent,
	configuration: configurationOf(sync),
	createdBy: sync.createdBy,
	createdAt: sync.createdAt,
	updatedAt: sync.updatedAt,
});

const create = (current: State, body: Record<string, unknown>, id?: string) => {
	const now = new Date().toISOString();
	const syncId = id ?? newSyncId();
	const sync: Sync = {
		id: syncId,
		version: 1,
		name: typeof body.name === "string" ? body.name : syncId,
		parent: typeof body.parent === "string" ? body.parent : null,
		syncType: null,
		inputs: [],
		isScheduleEnabled: false,
		sparkProfiles: [],
		flinkProfiles: [],
		livePoints: 0,
		createdBy: currentUser().id,
		createdAt: now,
		updatedAt: now,
	};
	current.syncs[syncId] = sync;
	current.runs[syncId] = [];
	if (!byRid(syncId)) {
		resources.push({
			rid: syncId,
			name: sync.name,
			type: "time-series-sync",
			parent: sync.parent,
			createdBy: sync.createdBy,
			createdAt: now,
			updatedAt: now,
		});
		scheduleFlush();
	}
	return { syncId, version: sync.version };
};

const isTimeColumn = (value: unknown): value is TimeColumn => {
	if (!isRecord(value)) return false;
	if (value.type === "timeType")
		return isRecord(value.timeType) && typeof value.timeType.name === "string";
	if (value.type === "longType")
		return isRecord(value.longType) && typeof value.longType.name === "string";
	return false;
};

const inputFlags = ["shouldTruncateOnSnapshot", "shouldWriteCodexLocators", "shouldWriteToCacheDuringSyncRun"];

const parseInput = (value: unknown): SyncInput | string => {
	if (!isRecord(value)) return "input must be an object";
	const { id, seriesIdColumn, valueColumn, timeColumn, ingestionTimeColumn } =
		value;
	if (typeof id !== "string" || !id) return "input id is required";
	if (typeof seriesIdColumn !== "string" || !seriesIdColumn)
		return "seriesIdColumn is required";
	if (typeof valueColumn !== "string" || !valueColumn)
		return "valueColumn is required";
	if (!isTimeColumn(timeColumn)) return "timeColumn must be timeType or longType";
	if (ingestionTimeColumn !== undefined && !isTimeColumn(ingestionTimeColumn))
		return "ingestionTimeColumn must be timeType or longType";
	return {
		id,
		seriesIdColumn,
		valueColumn,
		timeColumn,
		...(ingestionTimeColumn ? { ingestionTimeColumn } : {}),
		...(value.namespace == null ? {} : { namespace: value.namespace }),
		...Object.fromEntries(
			inputFlags
				.filter((flag) => typeof value[flag] === "boolean")
				.map((flag) => [flag, value[flag]]),
		),
	};
};

const replacementOf = (update: unknown) =>
	isRecord(update) && update.type === "replace" ? update.replace : undefined;

const profileUpdate = (existing: string[], update: unknown) => {
	if (!isRecord(update)) return existing;
	const list = (key: string) =>
		Array.isArray(update[key]) ? (update[key] as string[]) : [];
	if (update.type === "add") return [...new Set([...existing, ...list("add")])];
	if (update.type === "remove") {
		const removed = new Set(list("remove"));
		return existing.filter((profile) => !removed.has(profile));
	}
	if (update.type === "replace") return list("replace");
	return existing;
};

const applyUpdate = (sync: Sync, body: Record<string, unknown>) => {
	const syncType = body.type;
	if (syncType !== "dataset" && syncType !== "streaming")
		return "type must be dataset or streaming";
	const inner = body[syncType];
	if (!isRecord(inner)) return `${syncType} body is required`;
	if (
		typeof inner.previousVersion === "number" &&
		inner.previousVersion !== sync.version
	)
		return { conflict: inner.previousVersion };
	let inputs = sync.syncType === syncType ? sync.inputs : [];
	let inputsType = sync.syncType === syncType ? sync.inputsType : undefined;
	const update = inner.updateInputs;
	if (isRecord(update) && update.type === "replace" && isRecord(update.replace)) {
		const replace = update.replace;
		const raw =
			replace.type === "hydrated" ? replace.hydrated : replace.onDemand;
		if (!Array.isArray(raw)) return "replace inputs must be a list";
		const parsed = raw.map(parseInput);
		const bad = parsed.find((item) => typeof item === "string");
		if (typeof bad === "string") return bad;
		inputs = parsed as SyncInput[];
		inputsType = replace.type === "hydrated" ? "hydrated" : "onDemand";
	}
	sync.syncType = syncType;
	sync.inputs = inputs;
	sync.inputsType = inputsType;
	const additionalResources = replacementOf(inner.updateAdditionalResources);
	if (Array.isArray(additionalResources)) sync.additionalResources = additionalResources.map(String);
	const assumedMarkings = replacementOf(inner.updateAssumedMarkings);
	if (Array.isArray(assumedMarkings)) sync.assumedMarkings = assumedMarkings.map(String);
	const indexDatasetViewInputs = replacementOf(inner.indexDatasetViewInputs);
	if (typeof indexDatasetViewInputs === "boolean") sync.indexDatasetViewInputs = indexDatasetViewInputs;
	const replayWindow = replacementOf(inner.replayWindow);
	if (replayWindow !== undefined) sync.replayWindow = replayWindow;
	if (typeof inner.isScheduleEnabled === "boolean")
		sync.isScheduleEnabled = inner.isScheduleEnabled;
	const skip = inner.skipWritingPerSeriesInfo;
	if (typeof skip === "boolean") sync.skipWritingPerSeriesInfo = skip;
	if (isRecord(skip) && typeof skip.replace === "boolean")
		sync.skipWritingPerSeriesInfo = skip.replace;
	sync.sparkProfiles = profileUpdate(sync.sparkProfiles, inner.updateSparkProfiles);
	sync.flinkProfiles = profileUpdate(sync.flinkProfiles, inner.updateFlinkProfiles);
	sync.version += 1;
	sync.updatedAt = new Date().toISOString();
	return undefined;
};

const unitMs: Record<string, number> = {
	NANOSECONDS: 1e-6,
	MICROSECONDS: 1e-3,
	MILLISECONDS: 1,
	SECONDS: 1000,
	MINUTES: 60_000,
	HOURS: 3_600_000,
	DAYS: 86_400_000,
};

const timeOf = (column: TimeColumn, row: Record<string, unknown>) => {
	if (column.type === "longType") {
		const raw = Number(row[column.longType.name]);
		const scale = unitMs[(column.longType.timeUnit ?? "MILLISECONDS").toUpperCase()];
		return Number.isFinite(raw) && scale ? Math.round(raw * scale) : undefined;
	}
	const raw = row[column.timeType.name];
	if (typeof raw === "number") return Number.isFinite(raw) ? raw : undefined;
	if (typeof raw !== "string" || !raw) return undefined;
	const parsed = Date.parse(raw.includes("T") || raw.endsWith("Z") ? raw : `${raw.replace(" ", "T")}Z`);
	return Number.isNaN(parsed) ? undefined : parsed;
};

const pointValue = (raw: unknown) => {
	if (typeof raw === "number") return Number.isFinite(raw) ? raw : undefined;
	if (typeof raw === "boolean") return raw ? 1 : 0;
	if (typeof raw !== "string" || raw === "") return undefined;
	const number = Number(raw);
	return Number.isFinite(number) ? number : raw;
};

export const pointsBySeries = (
	input: SyncInput,
	rows: Record<string, unknown>[],
) => {
	const grouped = new Map<string, TsPoint[]>();
	for (const row of rows) {
		const series = row[input.seriesIdColumn];
		if (series === null || series === undefined || series === "") continue;
		const t = timeOf(input.timeColumn, row);
		const v = pointValue(row[input.valueColumn]);
		if (t === undefined || v === undefined) continue;
		const key = String(series);
		const list = grouped.get(key) ?? [];
		list.push({ t, v });
		grouped.set(key, list);
	}
	return grouped;
};

const actingAs = (sync: Sync) =>
	sync.createdBy === currentUser().id
		? currentUser()
		: { ...currentUser(), id: sync.createdBy, isAdmin: false };

const writeGrouped = async (
	grouped: Map<string, TsPoint[]>,
	user = currentUser(),
) => {
	let written = 0;
	for (const [series, points] of grouped) {
		const decision = await seriesAccess(series, WRITE, user);
		if (!decision.allowed) throw new AccessDeniedError(decision);
		written += await putPoints(series, points);
	}
	return written;
};

const datasetRows = async (datasetRid: string) => {
	const result = await execute(limit(scan(datasetRid), backfillRows));
	return result.rows.map((row) =>
		Object.fromEntries(result.columns.map((c, i) => [c.name, row[i]])),
	);
};

const streamRows = (datasetRid: string) => {
	const stream = latestStream(datasetRid, "master");
	if (!stream) return [];
	return partitionIds(stream.viewRid)
		.flatMap((partition) =>
			readRecords(stream.viewRid, partition, 0, backfillRows),
		)
		.map((record) => record.value);
};

const runSync = async (sync: Sync): Promise<SyncRun> => {
	const startTime = new Date().toISOString();
	const viewInfo: SyncRun["viewInfo"] = {};
	const base = {
		id: `ri.time-series-catalog.main.sync-run.${randomUUID()}`,
		syncV2: { syncId: sync.id, version: sync.version },
		startTime,
	};
	try {
		if (!sync.syncType || !sync.inputs.length)
			throw new Error("sync has no configured inputs");
		for (const input of sync.inputs) {
			const rows =
				sync.syncType === "streaming"
					? streamRows(input.id)
					: await datasetRows(input.id);
			viewInfo[input.id] = {
				type: sync.syncType,
				pointsWritten: await writeGrouped(
					pointsBySeries(input, rows),
					actingAs(sync),
				),
			};
		}
		return {
			...base,
			endTime: new Date().toISOString(),
			status: { type: "succeeded", succeeded: {} },
			viewInfo,
		};
	} catch (cause) {
		return {
			...base,
			endTime: new Date().toISOString(),
			status: { type: "failed", failed: { message: (cause as Error).message } },
			viewInfo,
		};
	}
};

onStreamAppend((stream: Stream, records) => {
	if (stream.branch !== "master") return;
	void exclusive(async (current) => {
			for (const sync of Object.values(current.syncs)) {
				if (sync.syncType !== "streaming") continue;
				for (const input of sync.inputs) {
					if (input.id !== stream.datasetRid) continue;
					sync.livePoints += await writeGrouped(
						pointsBySeries(
							input,
							records.map((record) => record.value),
						),
						actingAs(sync),
					);
				}
			}
		})
		.catch((cause) =>
			console.error(`[time-series-sync] live write failed: ${cause}`),
		);
});

const datasetFormatOf = (datasetRid: string) =>
	latestStream(datasetRid, "master") ? "STREAM" : "CSV";

const handle: Service["handle"] = async (ctx) => {
	const { method } = ctx;
	const parts = ctx.path
		.slice(prefix.length)
		.split("/")
		.filter(Boolean)
		.map(decodeURIComponent);
	const body = async () => {
		const raw = await ctx.body();
		return isRecord(raw) ? raw : {};
	};

	if (parts[0] === "preallocate" && parts.length === 1 && method === "GET") {
		const id = newSyncId();
		await kvSet(`${namespace}:reservations`, id, { createdBy: currentUser().id, createdAt: new Date().toISOString() });
		return json(id);
	}

	if (parts[0] === "create" && parts.length === 1 && method === "POST") {
		const request = await body();
		return json(await exclusive((current) => create(current, request)));
	}

	if (parts[0] === "create-preallocated" && parts.length === 1 && method === "POST") {
		const request = await body();
		const id = typeof request.syncId === "string" ? request.syncId : undefined;
		if (!id) return invalid("syncId is required");
		const reservation = await kvGet<{ createdBy: string }>(`${namespace}:reservations`, id);
		return exclusive((current) => {
			if (current.syncs[id] || byRid(id))
				return error(409, "CONFLICT", "Default:Conflict", { syncId: id });
			if (!reservation) return invalid("syncId was not preallocated");
			if (reservation.createdBy !== currentUser().id)
				return error(403, "PERMISSION_DENIED", "Default:PermissionDenied", { syncId: id });
			return json(create(current, request, id));
		});
	}

	if (parts[0] === "latest" && parts[1] === "batch" && method === "POST") {
		const raw = await ctx.body();
		const ids = Array.isArray(raw)
			? raw
			: isRecord(raw) && Array.isArray(raw.syncIds)
				? raw.syncIds
				: [];
		const current = await load();
		return json({
			syncs: Object.fromEntries(
				ids
					.filter((id): id is string => typeof id === "string" && !!current.syncs[id])
					.map((id) => [id, view(current.syncs[id])]),
			),
		});
	}

	if (parts[0] === "get-sync-creation-info" && method === "POST") {
		const request = await body();
		const datasetRid = typeof request.datasetRid === "string" ? request.datasetRid : "";
		if (!datasetRid) return invalid("datasetRid is required");
		const datasetFormat = datasetFormatOf(datasetRid);
		const wantsStream = String(request.syncType ?? "").toUpperCase().includes("STREAM");
		const exists = !!byRid(datasetRid) || datasetFormat === "STREAM";
		return json({
			canSyncBeCreated: exists && (wantsStream ? datasetFormat === "STREAM" : true),
			datasetFormat,
		});
	}

	if (parts[0] === "allowedSyncTypes" && method === "GET") {
		const configured = await kvGet<SyncType[]>(namespace, "allowed-sync-types");
		const allowed = configured ?? ["dataset", "streaming"];
		if (!configured) await kvSet(namespace, "allowed-sync-types", allowed);
		if (!parts[1]) return json(allowed);
		const streaming = datasetFormatOf(parts[1]) === "STREAM";
		return json({
			allowedSyncInputs: allowed
				.filter((type) => type !== "streaming" || streaming)
				.map((type) => (type === "streaming" ? "ON_DEMAND_STREAMING" : "ON_DEMAND")),
		});
	}

	if (parts[0] === "info" && parts.length === 2 && method === "GET") {
		const sync = (await load()).syncs[parts[1]];
		if (!sync) return notFound(parts[1]);
		const streaming = sync.syncType === "streaming";
		return json({
			sync: view(sync),
			projectRid: sync.parent,
			isScheduleEnabled: sync.isScheduleEnabled,
			scheduleId: null,
			allowedTransformProfiles: streaming
				? { type: "flink", flink: sync.flinkProfiles }
				: { type: "spark", spark: sync.sparkProfiles },
			valueColumnTypes: Object.fromEntries(
				sync.inputs.flatMap((input) => {
					const type = schemaOf(input.id)?.fields.find(
						(field) => field.name === input.valueColumn,
					)?.type;
					return type ? [[input.id, type]] : [];
				}),
			),
			livePointsWritten: sync.livePoints,
		});
	}

	if (parts[0] === "skipWritePerSeriesInfo" && parts.length === 2 && method === "GET") {
		const syncId = ctx.url.searchParams.get("syncId");
		const sync = syncId ? (await load()).syncs[syncId] : undefined;
		if (syncId && !sync) return notFound(syncId);
		return json(
			sync?.skipWritingPerSeriesInfo
				? { value: true, reason: "SYNC_CONFIGURATION" }
				: { value: false },
		);
	}

	const [syncId, action, ...rest] = parts;
	if (!syncId) return undefined;

	if (!action && method === "PUT") {
		const request = await body();
		const result = await exclusive((current) => {
			const sync = current.syncs[syncId];
			if (!sync) return undefined;
			const outcome = applyUpdate(sync, {
				...request,
				[String(request.type)]: {
					...(isRecord(request[String(request.type)])
						? (request[String(request.type)] as Record<string, unknown>)
						: {}),
					previousVersion: undefined,
				},
			});
			return outcome ?? { version: sync.version };
		});
		if (!result) return notFound(syncId);
		if (typeof result === "string") return invalid(result);
		if ("conflict" in result) return invalid("version conflict");
		return json(result);
	}

	if (action === "update" && method === "POST") {
		const request = await body();
		const result = await exclusive((current) => {
			const sync = current.syncs[syncId];
			if (!sync) return undefined;
			return applyUpdate(sync, request) ?? { version: sync.version };
		});
		if (!result) return notFound(syncId);
		if (typeof result === "string") return invalid(result);
		if ("conflict" in result)
			return error(409, "CONFLICT", "Default:Conflict", {
				syncId,
				previousVersion: result.conflict,
			});
		return json(result);
	}

	if (action === "latest" && method === "GET") {
		const sync = (await load()).syncs[syncId];
		return sync ? json(view(sync)) : notFound(syncId);
	}

	if (action === "version" && rest.length === 1 && method === "GET") {
		const version = await kvGet(`${namespace}:versions`, `${syncId}:${rest[0]}`);
		if (version) return json(version);
		const sync = (await load()).syncs[syncId];
		if (!sync || String(sync.version) !== rest[0]) return notFound(syncId);
		return json(view(sync));
	}

	if (action === "allow-overwrite" && method === "POST") {
		const policy = await ctx.body();
		const found = await exclusive((current) => {
			const sync = current.syncs[syncId];
			if (!sync) return false;
			sync.overwritePolicy = policy ?? true;
			return true;
		});
		return found ? new Response(null, { status: 204 }) : notFound(syncId);
	}

	if (action === "migrate-streaming-sync" && !rest.length && method === "PUT") {
		const result = await exclusive((current) => {
			const sync = current.syncs[syncId];
			if (!sync) return undefined;
			if (sync.syncType !== "streaming") return "only streaming syncs can be migrated";
			sync.migratedAt = new Date().toISOString();
			sync.version += 1;
			sync.updatedAt = sync.migratedAt;
			return { version: sync.version };
		});
		if (!result) return notFound(syncId);
		if (typeof result === "string") return invalid(result);
		return new Response(null, { status: 204 });
	}

	if (action === "runs" && rest.length === 3 && rest[1] === "checkpoints" && method === "PUT") {
		const [runId, , inputRid] = rest;
		const checkpoint = await ctx.body();
		const result = await exclusive((current) => {
			const sync = current.syncs[syncId];
			if (!sync) return notFound(syncId);
			const run = current.runs[syncId]?.find((item) => item.id === runId);
			if (!run)
				return error(404, "NOT_FOUND", "Default:NotFound", {
					syncId,
					syncRunId: runId,
				});
			if (!sync.inputs.some((input) => input.id === inputRid))
				return invalid(`${inputRid} is not an input of this sync`);
			run.checkpoints = { ...run.checkpoints, [inputRid]: checkpoint ?? null };
			return new Response(null, { status: 204 });
		});
		return result;
	}

	if (action === "runs" && rest[0] === "create" && method === "POST") {
		const sync = (await load()).syncs[syncId];
		if (!sync) return notFound(syncId);
		const run = await runSync(sync);
		const createdBuild = {
			buildRid: `ri.foundry.main.build.${randomUUID()}`,
			jobRid: `ri.foundry.main.job.${randomUUID()}`,
		};
		buildRuns.push({
			...createdBuild,
			datasetRid: syncId,
			branch: "master",
			status: run.status.type === "succeeded" ? "SUCCEEDED" : "FAILED",
			startedAt: run.startTime,
			finishedAt: run.endTime,
			...(run.status.type === "failed" ? { error: run.status.failed.message } : {}),
		});
		await saveBuildRuns();
		await exclusive((current) => {
			current.runs[syncId] = [run, ...(current.runs[syncId] ?? [])].slice(0, maxRuns);
		});
		return json({ ...run, createdBuild });
	}

	if (action === "runs" && rest[0] === "latest" && method === "GET") {
		const current = await load();
		if (!current.syncs[syncId]) return notFound(syncId);
		const excludeFailed = ctx.url.searchParams.get("excludeFailedRuns") === "true";
		const run = (current.runs[syncId] ?? []).find(
			(item) => !excludeFailed || item.status.type === "succeeded",
		);
		return json(run ?? null);
	}

	if (action === "runs" && rest.length === 1 && method === "GET") {
		const run = ((await load()).runs[syncId] ?? []).find((item) => item.id === rest[0]);
		return run
			? json(run)
			: error(404, "NOT_FOUND", "Default:NotFound", {
					syncId,
					syncRunId: rest[0],
				});
	}

	return undefined;
};

const svc: Service = { name: "timeSeriesSyncV3", prefix, handle };

export default svc;
