import { kvSet, migrate, pg, transaction } from "../db";
import { parseCsv, stringifyCsv } from "./csv";
import {
	files,
	notifyTransactionCommit,
	scheduleFlush,
	transactions,
} from "./store";

export type Stream = {
	datasetRid: string;
	branch: string;
	viewRid: string;
	createdBy: string;
	createdAt: string;
	isActive: boolean;
	isRaw?: boolean;
	settings: Record<string, unknown>;
	archivingSchedule?: unknown;
	provenance?: unknown;
};

export type StreamRecord = { offset: number; value: Record<string, unknown> };
export type KeyedRecord = StreamRecord & { partition: number };
export type StreamTransaction = {
	transactionId: string;
	checkpointId: number;
	lastTimestamp: string;
};

type Segment = {
	partition: number;
	first: number;
	last: number;
	count: number;
	transactionRid: string;
	path: string;
};

type Part = {
	recs: StreamRecord[];
	ts: number[];
	sz: number[];
	bytes: number;
	base: number;
	next: number;
	pending: StreamRecord[];
	pendingTs: number[];
	sinceCompaction: number;
};

type Log = { parts: Part[]; rr: number; segments: Segment[] };
type Listener = (partition: number, records: StreamRecord[]) => void;
type AppendListener = (stream: Stream, records: StreamRecord[]) => void;

export const PARTITIONS = 1;
export const MAX_RECORDS_PER_PARTITION = 10_000;
export const MAX_PARTITIONS = 64;
export const ARCHIVE_BATCH = 1_000;
export const COMPACTION_MIN_RECORDS = 1_000;
const SWEEP_INTERVAL_MS = 30_000;
const SQL_CHUNK = 5_000;

const views = new Map<string, Stream>();
const latest = new Map<string, string>();
const logs = new Map<string, Log>();
const listeners = new Map<string, Set<Listener>>();
const appendListeners = new Set<AppendListener>();
const queueTransactions = new Map<string, Map<string, StreamTransaction>>();
const segmentCache = new Map<string, StreamRecord[]>();

const keyOf = (datasetRid: string, branch: string) =>
	JSON.stringify([datasetRid, branch]);

const number = (value: unknown) => {
	const parsed = Number(value);
	return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : undefined;
};

const partitionCountOf = (stream: Stream) =>
	Math.min(
		MAX_PARTITIONS,
		number(stream.settings?.partitions) ?? PARTITIONS,
	);

type Retention = {
	maxRecords: number;
	maxAgeMs?: number;
	maxBytes?: number;
};

const retentionOf = (stream: Stream): Retention => {
	const raw = (stream.settings?.retention ?? {}) as Record<string, unknown>;
	return {
		maxRecords: number(raw.maxRecords) ?? MAX_RECORDS_PER_PARTITION,
		maxAgeMs: number(raw.maxAgeMs),
		maxBytes: number(raw.maxBytes),
	};
};

const archiveEnabled = (stream: Stream) => stream.settings?.archive !== false;

const keyFieldOf = (stream: Stream) =>
	typeof stream.settings?.keyField === "string"
		? stream.settings.keyField
		: "key";

const compactionOf = (stream: Stream) => {
	const raw = stream.settings?.compaction;
	if (!raw) return undefined;
	const config = (typeof raw === "object" ? raw : {}) as Record<
		string,
		unknown
	>;
	if (config.enabled === false) return undefined;
	return { minRecords: number(config.minRecords) ?? COMPACTION_MIN_RECORDS };
};

const emptyPart = (): Part => ({
	recs: [],
	ts: [],
	sz: [],
	bytes: 0,
	base: 0,
	next: 0,
	pending: [],
	pendingTs: [],
	sinceCompaction: 0,
});

const emptyLog = (stream: Stream): Log => ({
	parts: Array.from({ length: partitionCountOf(stream) }, emptyPart),
	rr: 0,
	segments: [],
});

const lowerBound = (recs: StreamRecord[], offset: number) => {
	let lo = 0;
	let hi = recs.length;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if (recs[mid].offset < offset) lo = mid + 1;
		else hi = mid;
	}
	return lo;
};

const hashKey = (key: string) => {
	let hash = 0x811c9dc5;
	for (let i = 0; i < key.length; i++) {
		hash ^= key.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193) >>> 0;
	}
	return hash;
};

const sizeOf = (value: unknown) => JSON.stringify(value).length;

let writes: Promise<unknown> = Promise.resolve();
const enqueue = (task: () => Promise<unknown>) => {
	writes = writes.then(task).catch(console.error);
	return writes;
};

export const flushStreams = async () => {
	await writes;
};

let schemaReady: Promise<unknown> | undefined;
const ensureSchema = () => {
	schemaReady ??= (async () => {
		await migrate();
		await pg`ALTER TABLE stream_records ADD COLUMN IF NOT EXISTS ingested_at BIGINT NOT NULL DEFAULT 0`;
		await pg`ALTER TABLE stream_views ADD COLUMN IF NOT EXISTS is_raw BOOLEAN NOT NULL DEFAULT FALSE`;
	})();
	return schemaReady;
};

let batch: Array<() => Promise<unknown>> | undefined;

const persist = (task: () => Promise<unknown>) => {
	if (batch) {
		batch.push(task);
		return writes;
	}
	return enqueue(async () => {
		await ensureSchema();
		await task();
	});
};

const atomic = (run: () => void) => {
	batch = [];
	try {
		run();
	} finally {
		const tasks = batch;
		batch = undefined;
		persist(() =>
			transaction(async () => {
				for (const task of tasks) await task();
			}),
		);
	}
};

const chunks = <T>(items: T[]) => {
	const out: T[][] = [];
	for (let i = 0; i < items.length; i += SQL_CHUNK)
		out.push(items.slice(i, i + SQL_CHUNK));
	return out;
};

const persistInsert = (
	viewRid: string,
	partition: number,
	items: StreamRecord[],
	times: number[],
) =>
	persist(async () => {
		for (const group of chunks(Array.from(items.keys()))) {
			const rows = group.map((i) => ({
				view_rid: viewRid,
				partition_id: partition,
				record_offset: items[i].offset,
				value: items[i].value,
				ingested_at: times[i],
			}));
			await pg`INSERT INTO stream_records ${pg(rows, "view_rid", "partition_id", "record_offset", "value", "ingested_at")} ON CONFLICT DO NOTHING`;
		}
	});

const persistDeleteOffsets = (
	viewRid: string,
	partition: number,
	offsets: number[],
) =>
	persist(async () => {
		for (const group of chunks(offsets))
			await pg`DELETE FROM stream_records WHERE view_rid = ${viewRid} AND partition_id = ${partition} AND record_offset IN ${pg(group)}`;
	});

const persistDeleteBelow = (
	viewRid: string,
	partition: number,
	offset: number,
) =>
	persist(
		() =>
			pg`DELETE FROM stream_records WHERE view_rid = ${viewRid} AND partition_id = ${partition} AND record_offset < ${offset}`,
	);

const persistBase = (viewRid: string, partition: number, base: number) =>
	persist(
		() => pg`
			INSERT INTO stream_partitions (view_rid, partition_id, base_offset)
			VALUES (${viewRid}, ${partition}, ${base})
			ON CONFLICT (view_rid, partition_id) DO UPDATE SET base_offset = EXCLUDED.base_offset
		`,
	);

const persistManifest = (viewRid: string, log: Log) => {
	const segments = log.segments.map((segment) => ({ ...segment }));
	return persist(() => kvSet("stream-log", `archive:${viewRid}`, { segments }));
};

const saveQueueTransactions = () => {
	kvSet("stream-catalog", "queue-transactions", {
		entries: [...queueTransactions].map(([viewRid, txns]) => [
			viewRid,
			[...txns.entries()],
		]),
	}).catch(console.error);
};

let loaded = false;
let sweeper: ReturnType<typeof setInterval> | undefined;

export const loadStreams = async () => {
	if (loaded) return;
	loaded = true;
	await ensureSchema();

	const dbViews = await pg`SELECT * FROM stream_views`;
	for (const row of dbViews) {
		const stream: Stream = {
			datasetRid: row.dataset_rid,
			branch: row.branch,
			viewRid: row.view_rid,
			createdBy: row.created_by,
			createdAt: row.created_at,
			isActive: row.is_active === 1,
			isRaw: row.is_raw,
			settings: row.settings,
			archivingSchedule: row.archiving_schedule,
			provenance: row.provenance,
		};
		views.set(stream.viewRid, stream);
		logs.set(stream.viewRid, emptyLog(stream));
	}

	const dbLatest = await pg`SELECT * FROM stream_latest`;
	for (const row of dbLatest) {
		latest.set(keyOf(row.dataset_rid, row.branch), row.view_rid);
	}

	const dbPartitions = await pg`SELECT * FROM stream_partitions`;
	for (const row of dbPartitions) {
		const part = logs.get(row.view_rid)?.parts[row.partition_id];
		if (!part) continue;
		part.base = row.base_offset;
		part.next = row.base_offset;
	}

	const dbManifests = await pg`SELECT key, value FROM kv WHERE namespace = 'stream-log'`;
	for (const row of dbManifests) {
		const log = logs.get(String(row.key).replace(/^archive:/, ""));
		if (log) log.segments = (row.value as { segments: Segment[] }).segments;
	}

	const dbQueueTransactions = await pg`
		SELECT value FROM kv WHERE namespace = 'stream-catalog' AND key = 'queue-transactions'
	`;
	const storedQueueTransactions = dbQueueTransactions[0]?.value as
		| { entries?: Array<[string, Array<[string, StreamTransaction]>]> }
		| undefined;
	for (const [viewRid, txns] of storedQueueTransactions?.entries ?? []) {
		if (views.has(viewRid)) queueTransactions.set(viewRid, new Map(txns));
	}

	const dbRecords = await pg`SELECT * FROM stream_records ORDER BY view_rid, partition_id, record_offset ASC`;
	for (const row of dbRecords) {
		const part = logs.get(row.view_rid)?.parts[row.partition_id];
		if (!part) continue;
		const record = { offset: row.record_offset, value: row.value };
		const time = Number(row.ingested_at) || Date.now();
		if (record.offset < part.base) {
			part.pending.push(record);
			part.pendingTs.push(time);
		} else {
			const size = sizeOf(record.value);
			part.recs.push(record);
			part.ts.push(time);
			part.sz.push(size);
			part.bytes += size;
		}
		part.next = Math.max(part.next, record.offset + 1);
	}

	clearInterval(sweeper);
	sweeper = setInterval(() => {
		sweepStreams().catch(console.error);
	}, SWEEP_INTERVAL_MS);
	sweeper.unref?.();
};

export const reloadStreams = async () => {
	await flushStreams();
	clearInterval(sweeper);
	views.clear();
	latest.clear();
	logs.clear();
	queueTransactions.clear();
	segmentCache.clear();
	loaded = false;
	await loadStreams();
};

export const allStreams = () => [...views.values()];
export const streamByView = (viewRid: string) => views.get(viewRid);
export const latestViewRid = (datasetRid: string, branch: string) =>
	latest.get(keyOf(datasetRid, branch));
export const latestStream = (datasetRid: string, branch: string) => {
	const viewRid = latestViewRid(datasetRid, branch);
	return viewRid ? views.get(viewRid) : undefined;
};
export const hasStream = (datasetRid: string, branch: string) =>
	latestViewRid(datasetRid, branch) !== undefined;

export const registerStream = (stream: Stream) => {
	views.set(stream.viewRid, stream);
	latest.set(keyOf(stream.datasetRid, stream.branch), stream.viewRid);
	const log = emptyLog(stream);
	logs.set(stream.viewRid, log);
	queueTransactions.set(stream.viewRid, new Map());
	saveQueueTransactions();

	persist(() =>
		transaction(async () => {
			await pg`
			INSERT INTO stream_views (view_rid, dataset_rid, branch, created_by, created_at, is_active, is_raw, settings, archiving_schedule, provenance)
			VALUES (${stream.viewRid}, ${stream.datasetRid}, ${stream.branch}, ${stream.createdBy}, ${stream.createdAt}, ${stream.isActive ? 1 : 0}, ${stream.isRaw ?? false}, ${stream.settings as any}, ${stream.archivingSchedule as any}, ${stream.provenance as any})
		`;
			await pg`
			INSERT INTO stream_latest (dataset_rid, branch, view_rid)
			VALUES (${stream.datasetRid}, ${stream.branch}, ${stream.viewRid})
			ON CONFLICT (dataset_rid, branch) DO UPDATE SET view_rid = EXCLUDED.view_rid
		`;
			for (let i = 0; i < log.parts.length; i++)
				await pg`
			INSERT INTO stream_partitions (view_rid, partition_id, base_offset)
			VALUES (${stream.viewRid}, ${i}, 0)
			ON CONFLICT (view_rid, partition_id) DO UPDATE SET base_offset = EXCLUDED.base_offset
		`;
		}),
	);
};

export const updateStream = (stream: Stream) => {
	const { viewRid, isActive, settings, archivingSchedule, provenance } = structuredClone(stream);
	persist(() => pg`
		UPDATE stream_views SET is_active = ${isActive ? 1 : 0}, settings = ${settings as any},
		archiving_schedule = ${archivingSchedule as any}, provenance = ${provenance as any}
		WHERE view_rid = ${viewRid}
	`);
};

export const removeStream = (viewRid: string) => {
	const stream = views.get(viewRid);
	if (!stream) return;
	views.delete(viewRid);
	logs.delete(viewRid);
	queueTransactions.delete(viewRid);
	saveQueueTransactions();

	const key = keyOf(stream.datasetRid, stream.branch);
	let replacement: Stream | undefined;
	const wasLatest = latest.get(key) === viewRid;
	if (wasLatest) {
		latest.delete(key);
		replacement = [...views.values()]
			.filter(
				(item) =>
					item.datasetRid === stream.datasetRid && item.branch === stream.branch,
			)
			.at(-1);
		if (replacement) latest.set(key, replacement.viewRid);
	}

	persist(() =>
		transaction(async () => {
			await pg`DELETE FROM stream_views WHERE view_rid = ${viewRid}`;
			await pg`DELETE FROM stream_records WHERE view_rid = ${viewRid}`;
			await pg`DELETE FROM stream_partitions WHERE view_rid = ${viewRid}`;
			await pg`DELETE FROM kv WHERE namespace = 'stream-log' AND key = ${`archive:${viewRid}`}`;
			if (!wasLatest) return;
			if (replacement)
				await pg`
				INSERT INTO stream_latest (dataset_rid, branch, view_rid)
				VALUES (${replacement.datasetRid}, ${replacement.branch}, ${replacement.viewRid})
				ON CONFLICT (dataset_rid, branch) DO UPDATE SET view_rid = EXCLUDED.view_rid
			`;
			else
				await pg`DELETE FROM stream_latest WHERE dataset_rid = ${stream.datasetRid} AND branch = ${stream.branch}`;
		}),
	).catch(console.error);
};

export const resetStream = (viewRid: string) => {
	const log = logs.get(viewRid);
	if (!log) return;

	const bases: number[] = [];
	for (const part of log.parts) {
		part.base = part.next;
		part.recs.length = 0;
		part.ts.length = 0;
		part.sz.length = 0;
		part.pending.length = 0;
		part.pendingTs.length = 0;
		part.bytes = 0;
		part.sinceCompaction = 0;
		bases.push(part.base);
	}
	persist(() =>
		transaction(async () => {
			await pg`DELETE FROM stream_records WHERE view_rid = ${viewRid}`;
			for (const [index, base] of bases.entries())
				await pg`
			INSERT INTO stream_partitions (view_rid, partition_id, base_offset)
			VALUES (${viewRid}, ${index}, ${base})
			ON CONFLICT (view_rid, partition_id) DO UPDATE SET base_offset = EXCLUDED.base_offset
		`;
		}),
	);
	queueTransactions.get(viewRid)?.clear();
	saveQueueTransactions();
};

export const recordQueueTransaction = (
	viewRid: string,
	transactionId?: string,
	checkpointId = 1,
	lastTimestamp = new Date().toISOString(),
) => {
	if (!views.has(viewRid)) return undefined;
	const id = transactionId?.trim() || crypto.randomUUID();
	const entry: StreamTransaction = {
		transactionId: id,
		checkpointId:
			Number.isFinite(checkpointId) && checkpointId > 0
				? Math.floor(checkpointId)
				: 1,
		lastTimestamp,
	};
	const txns = queueTransactions.get(viewRid) ?? new Map();
	txns.set(id, entry);
	queueTransactions.set(viewRid, txns);
	saveQueueTransactions();
	return entry;
};

export const hangingTransactions = (
	viewRid: string,
	openCatalogTransactions: { rid: string; startedAt: string }[] = [],
) => {
	if (!views.has(viewRid)) return [];
	const entries = new Map<string, StreamTransaction>();
	for (const [index, txn] of openCatalogTransactions.entries()) {
		entries.set(txn.rid, {
			transactionId: txn.rid,
			checkpointId: index + 1,
			lastTimestamp: txn.startedAt,
		});
	}
	for (const [id, entry] of queueTransactions.get(viewRid) ?? [])
		entries.set(id, entry);
	return [...entries.values()].map((entry) => ({
		transactionalId: {
			id: entry.transactionId,
			checkpointId: entry.checkpointId,
		},
		transactionId: entry.transactionId,
		checkpointId: entry.checkpointId,
		lastTimestamp: entry.lastTimestamp,
	}));
};

export const clearQueueTransactions = (
	viewRid: string,
	transactionId?: string,
) => {
	const txns = queueTransactions.get(viewRid);
	if (!txns) return 0;
	if (transactionId) {
		const count = txns.delete(transactionId) ? 1 : 0;
		if (count) saveQueueTransactions();
		return count;
	}
	const count = txns.size;
	txns.clear();
	if (count) saveQueueTransactions();
	return count;
};

export const partitionIds = (viewRid?: string) =>
	Array.from(
		{ length: (viewRid && logs.get(viewRid)?.parts.length) || PARTITIONS },
		(_, i) => i,
	);

export const endOffsets = (viewRid: string) => {
	const log = logs.get(viewRid);
	if (!log) return undefined;
	return Object.fromEntries(log.parts.map((part, index) => [index, part.next]));
};

export const startOffsets = (viewRid: string) => {
	const log = logs.get(viewRid);
	if (!log) return undefined;
	return Object.fromEntries(log.parts.map((part, index) => [index, part.base]));
};

export const archivedOffsets = (viewRid: string) => {
	const log = logs.get(viewRid);
	if (!log) return undefined;
	return Object.fromEntries(
		log.parts.map((_, index) => [
			index,
			Math.max(
				0,
				...log.segments
					.filter((segment) => segment.partition === index)
					.map((segment) => segment.last + 1),
			),
		]),
	);
};

export const archiveSegments = (viewRid: string) =>
	logs.get(viewRid)?.segments.map((segment) => ({ ...segment })) ?? [];

export const choosePartition = (viewRid: string, requested?: unknown) => {
	const log = logs.get(viewRid);
	if (!log) return undefined;
	const index = Number(requested ?? 0);
	return Number.isInteger(index) && index >= 0 && index < log.parts.length
		? index
		: undefined;
};

export const partitionForKey = (viewRid: string, key: unknown) => {
	const log = logs.get(viewRid);
	if (!log) return undefined;
	if (key === undefined || key === null) {
		log.rr = (log.rr + 1) % log.parts.length;
		return log.rr;
	}
	return hashKey(typeof key === "string" ? key : JSON.stringify(key)) % log.parts.length;
};

const archivePending = (viewRid: string, log: Log, partition: number) => {
	const stream = views.get(viewRid);
	const part = log.parts[partition];
	if (!stream || part.pending.length === 0) return;
	const items = part.pending;
	const times = part.pendingTs;
	const first = items[0].offset;
	const last = items[items.length - 1].offset;
	const path = `stream-archive/${viewRid}/p${partition}/${String(first).padStart(12, "0")}-${String(last).padStart(12, "0")}.csv`;
	const content = stringifyCsv([
		["partition", "offset", "timestamp", "value"],
		...items.map((item, i) => [
			String(partition),
			String(item.offset),
			new Date(times[i]).toISOString(),
			JSON.stringify(item.value),
		]),
	]);
	const transactionRid = `ri.foundry.main.transaction.${crypto.randomUUID()}`;
	const at = new Date().toISOString();
	transactions.push({
		rid: transactionRid,
		datasetRid: stream.datasetRid,
		branchId: stream.branch,
		type: "APPEND",
		status: "COMMITTED",
		startedAt: at,
		closedAt: at,
	});
	files.push({
		datasetRid: stream.datasetRid,
		transactionRid,
		path,
		sizeBytes: Buffer.byteLength(content),
		content,
	});
	log.segments.push({
		partition,
		first,
		last,
		count: items.length,
		transactionRid,
		path,
	});
	part.pending = [];
	part.pendingTs = [];
	scheduleFlush();
	notifyTransactionCommit(stream.datasetRid);
	persistManifest(viewRid, log);
	persistDeleteBelow(viewRid, partition, last + 1);
};

const readSegment = (segment: Segment) => {
	const cacheKey = `${segment.transactionRid}/${segment.path}`;
	const cached = segmentCache.get(cacheKey);
	if (cached) return cached;
	const file = files.find(
		(item) =>
			item.transactionRid === segment.transactionRid &&
			item.path === segment.path,
	);
	const text = typeof file?.content === "string" ? file.content : "";
	const records = parseCsv(text)
		.slice(1)
		.map((row) => ({
			offset: Number(row[1]),
			value: JSON.parse(row[3]) as Record<string, unknown>,
		}));
	segmentCache.set(cacheKey, records);
	if (segmentCache.size > 32)
		segmentCache.delete(segmentCache.keys().next().value as string);
	return records;
};

const readArchived = (
	log: Log,
	partition: number,
	start: number,
	limit: number,
) => {
	const out: StreamRecord[] = [];
	const segments = log.segments
		.filter((segment) => segment.partition === partition && segment.last >= start)
		.sort((a, b) => a.first - b.first);
	for (const segment of segments) {
		if (out.length >= limit) return out;
		for (const record of readSegment(segment)) {
			if (record.offset < start) continue;
			out.push(record);
			if (out.length >= limit) return out;
		}
	}
	const part = log.parts[partition];
	for (const record of part.pending) {
		if (out.length >= limit) return out;
		if (record.offset >= start) out.push(record);
	}
	return out;
};

const dropLeading = (
	viewRid: string,
	log: Log,
	partition: number,
	count: number,
) => {
	const part = log.parts[partition];
	if (count <= 0) return;
	const stream = views.get(viewRid);
	const cut = Math.min(count, part.recs.length);
	const dropped = part.recs.splice(0, cut);
	const droppedTs = part.ts.splice(0, cut);
	const droppedSz = part.sz.splice(0, cut);
	part.bytes -= droppedSz.reduce((sum, size) => sum + size, 0);
	part.base = part.recs[0]?.offset ?? part.next;
	const archiving = Boolean(stream && archiveEnabled(stream));
	atomic(() => {
		persistBase(viewRid, partition, part.base);
		if (!archiving) persistDeleteBelow(viewRid, partition, part.base);
	});
	if (archiving) {
		part.pending.push(...dropped);
		part.pendingTs.push(...droppedTs);
		if (part.pending.length >= ARCHIVE_BATCH)
			archivePending(viewRid, log, partition);
	}
};

const enforceRetention = (
	viewRid: string,
	log: Log,
	partition: number,
	now: number,
) => {
	const stream = views.get(viewRid);
	if (!stream) return;
	const part = log.parts[partition];
	const retention = retentionOf(stream);
	let cut = Math.max(0, part.recs.length - retention.maxRecords);
	if (retention.maxAgeMs !== undefined) {
		const horizon = now - retention.maxAgeMs;
		let aged = 0;
		while (aged < part.ts.length && part.ts[aged] < horizon) aged++;
		cut = Math.max(cut, aged);
	}
	if (retention.maxBytes !== undefined) {
		let bytes = part.bytes;
		let sized = 0;
		while (bytes > retention.maxBytes && sized < part.sz.length) {
			bytes -= part.sz[sized];
			sized++;
		}
		cut = Math.max(cut, sized);
	}
	dropLeading(viewRid, log, partition, cut);
};

const compact = (viewRid: string, log: Log, partition: number) => {
	const stream = views.get(viewRid);
	if (!stream) return 0;
	const part = log.parts[partition];
	part.sinceCompaction = 0;
	const field = keyFieldOf(stream);
	const seen = new Set<string>();
	const keep: boolean[] = new Array(part.recs.length).fill(true);
	const removed: number[] = [];
	for (let i = part.recs.length - 1; i >= 0; i--) {
		const key = part.recs[i].value[field];
		if (key === undefined || key === null) continue;
		const id = typeof key === "string" ? `s${key}` : `j${JSON.stringify(key)}`;
		if (seen.has(id)) {
			keep[i] = false;
			removed.push(part.recs[i].offset);
			continue;
		}
		seen.add(id);
	}
	if (removed.length === 0) return 0;
	const recs: StreamRecord[] = [];
	const ts: number[] = [];
	const sz: number[] = [];
	for (let i = 0; i < part.recs.length; i++) {
		if (!keep[i]) continue;
		recs.push(part.recs[i]);
		ts.push(part.ts[i]);
		sz.push(part.sz[i]);
	}
	part.recs = recs;
	part.ts = ts;
	part.sz = sz;
	part.bytes = sz.reduce((sum, size) => sum + size, 0);
	part.base = recs[0]?.offset ?? part.next;
	atomic(() => {
		persistDeleteOffsets(viewRid, partition, removed);
		persistBase(viewRid, partition, part.base);
	});
	return removed.length;
};

export const compactStream = (viewRid: string, partition?: number) => {
	const log = logs.get(viewRid);
	if (!log) return 0;
	const targets =
		partition === undefined ? log.parts.map((_, i) => i) : [partition];
	let removed = 0;
	for (const target of targets)
		if (log.parts[target]) removed += compact(viewRid, log, target);
	return removed;
};

export const archiveStream = (viewRid: string) => {
	const log = logs.get(viewRid);
	if (!log) return;
	for (const index of log.parts.keys()) archivePending(viewRid, log, index);
};

export const sweepStreams = async (now = Date.now()) => {
	for (const [viewRid, log] of logs) {
		const stream = views.get(viewRid);
		if (!stream) continue;
		for (const index of log.parts.keys()) {
			if (compactionOf(stream)) compact(viewRid, log, index);
			enforceRetention(viewRid, log, index, now);
			archivePending(viewRid, log, index);
		}
	}
	await flushStreams();
};

export const appendRecords = (
	viewRid: string,
	partition: number,
	values: Record<string, unknown>[],
) => {
	const log = logs.get(viewRid);
	const part = log?.parts[partition];
	const stream = views.get(viewRid);
	if (!log || !part || !stream) return [];

	const now = Date.now();
	const written = values.map((value, index) => ({
		offset: part.next + index,
		value,
	}));

	if (written.length > 0) {
		const times = written.map(() => now);
		part.next += written.length;
		for (const record of written) {
			const size = sizeOf(record.value);
			part.recs.push(record);
			part.ts.push(now);
			part.sz.push(size);
			part.bytes += size;
		}
		part.sinceCompaction += written.length;
		persistInsert(viewRid, partition, written, times);

		const compaction = compactionOf(stream);
		if (compaction && part.sinceCompaction >= compaction.minRecords)
			compact(viewRid, log, partition);
		enforceRetention(viewRid, log, partition, now);
	}

	for (const listener of listeners.get(viewRid) ?? [])
		listener(partition, written);
	if (written.length)
		for (const listener of appendListeners) listener(stream, written);
	return written;
};

export const appendKeyed = (
	viewRid: string,
	values: Record<string, unknown>[],
	partition?: number,
) => {
	const stream = views.get(viewRid);
	if (!stream || !logs.has(viewRid)) return [];
	if (partition !== undefined)
		return appendRecords(viewRid, partition, values).map((record) => ({
			...record,
			partition,
		}));
	const field = keyFieldOf(stream);
	const groups = new Map<number, Record<string, unknown>[]>();
	for (const value of values) {
		const target = partitionForKey(viewRid, value[field]) ?? 0;
		const group = groups.get(target) ?? [];
		group.push(value);
		groups.set(target, group);
	}
	const out: KeyedRecord[] = [];
	for (const [target, group] of groups)
		for (const record of appendRecords(viewRid, target, group))
			out.push({ ...record, partition: target });
	return out;
};

export const readRecords = (
	viewRid: string,
	partition: number,
	startOffset = 0,
	limit = 100,
) => {
	const log = logs.get(viewRid);
	const part = log?.parts[partition];
	if (!log || !part) return [];
	const want = Math.max(0, limit);
	const from = Math.max(0, startOffset);
	const out =
		from < part.base
			? readArchived(log, partition, from, want).filter(
					(record) => record.offset < part.base,
				)
			: [];
	if (out.length >= want) return out;
	const live = lowerBound(part.recs, Math.max(from, part.base));
	return out.concat(part.recs.slice(live, live + want - out.length));
};

export const latestRecords = (viewRid: string, limit = 100) => {
	const log = logs.get(viewRid);
	if (!log) return [];
	return log.parts
		.flatMap((part) => part.recs.map((record, i) => ({ record, at: part.ts[i] })))
		.sort((a, b) => a.at - b.at || a.record.offset - b.record.offset)
		.map((item) => item.record)
		.slice(-Math.max(0, limit));
};

export const onStreamAppend = (listener: AppendListener) => {
	appendListeners.add(listener);
	return () => {
		appendListeners.delete(listener);
	};
};

export const subscribe = (viewRid: string, listener: Listener) => {
	const set = listeners.get(viewRid) ?? new Set<Listener>();
	set.add(listener);
	listeners.set(viewRid, set);
	return () => {
		set.delete(listener);
	};
};

export const liveRecords = (
	datasetRid: string,
	branch: string,
	limit = 100_000,
) => {
	const stream = latestStream(datasetRid, branch);
	if (!stream) return undefined;
	return partitionIds(stream.viewRid)
		.flatMap((partition) => readRecords(stream.viewRid, partition, 0, limit))
		.slice(-limit);
};
