import type { Server, ServerWebSocket } from "bun";
import { kvGet, kvSet } from "../db";
import { deniedResponse, WRITE } from "../lib/access";
import { endpointNotFound } from "../lib/conjure";
import { assertViewAccess, authorizeView } from "../lib/stream-access";
import { type Field, isDataset, schemaOf } from "../lib/store";
import {
	appendRecords,
	choosePartition,
	endOffsets,
	latestRecords,
	latestViewRid,
	partitionIds,
	readRecords,
	recordQueueTransaction,
	type StreamRecord,
	startOffsets,
	streamByView,
	subscribe,
} from "../lib/streams";
import { type Ctx, json, type Service } from "../router";

const prefix = "/stream-proxy/api";
const wsPrefix = "/stream-proxy/ws/";
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 1000;

export const MAX_RECORD_BYTES = 1024 * 1024;
export const MAX_PAYLOAD_BYTES = 8 * 1024 * 1024;
export const MAX_BATCH_RECORDS = 5000;
export const MAX_POLL_MS = 30_000;
export const MAX_BUFFERED_BYTES = 1024 * 1024;
export const SLOW_CONSUMER_CLOSE_CODE = 4429;
const IDEMPOTENCY_CAPACITY = 10_000;
const IDEMPOTENCY_TTL_MS = 60 * 60 * 1000;
const groupName = /^[A-Za-z0-9._-]{1,128}$/;

const fail = (
	status: number,
	errorCode: string,
	errorName: string,
	parameters?: Record<string, unknown>,
) =>
	json(
		{
			errorCode,
			errorName,
			errorInstanceId: crypto.randomUUID(),
			...(parameters ? { parameters } : {}),
		},
		{ status },
	);

const noStream = () =>
	fail(404, "NOT_FOUND", "StreamProxyService:StreamNotFound");

const badPartition = () =>
	fail(400, "INVALID_ARGUMENT", "StreamProxyService:InvalidPartition");

const badRecords = (parameters?: Record<string, unknown>) =>
	fail(400, "INVALID_ARGUMENT", "StreamProxyService:InvalidRecords", parameters);

const tooLarge = (parameters: Record<string, unknown>) =>
	fail(
		413,
		"REQUEST_ENTITY_TOO_LARGE",
		"StreamProxyService:PayloadTooLarge",
		parameters,
	);

const badOffset = (parameters: Record<string, unknown>) =>
	fail(400, "INVALID_ARGUMENT", "StreamProxyService:InvalidOffset", parameters);

const badGroup = () =>
	fail(400, "INVALID_ARGUMENT", "StreamProxyService:InvalidConsumerGroup");

const limitOf = (raw: string | null) => {
	const parsed = Number(raw ?? DEFAULT_LIMIT);
	if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_LIMIT;
	return Math.min(Math.floor(parsed), MAX_LIMIT);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const recordValues = (body: unknown, single: boolean) => {
	if (single) return isRecord(body) ? [body] : undefined;
	const list = Array.isArray(body)
		? body
		: isRecord(body) && Array.isArray(body.records)
			? body.records
			: undefined;
	if (!list) return undefined;
	const values = list.map((item) =>
		isRecord(item) && isRecord(item.value) ? item.value : item,
	);
	return values.every(isRecord) ? values : undefined;
};

const INT_RANGES: Record<string, [number, number]> = {
	BYTE: [-128, 127],
	SHORT: [-32768, 32767],
	INTEGER: [-2147483648, 2147483647],
	LONG: [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
};

type Coerced = { value: unknown } | { reason: string };

const numeric = (value: unknown) => {
	if (typeof value === "number") return value;
	if (typeof value === "string" && value.trim() !== "") return Number(value);
	return Number.NaN;
};

const coerce = (type: string, value: unknown): Coerced => {
	const kind = type.toUpperCase();
	const range = INT_RANGES[kind];
	if (range) {
		const parsed = numeric(value);
		if (!Number.isInteger(parsed)) return { reason: `expected ${kind}` };
		if (parsed < range[0] || parsed > range[1])
			return { reason: `${kind} out of range` };
		return { value: parsed };
	}
	if (kind === "FLOAT" || kind === "DOUBLE" || kind === "DECIMAL") {
		const parsed = numeric(value);
		return Number.isFinite(parsed)
			? { value: parsed }
			: { reason: `expected ${kind}` };
	}
	if (kind === "BOOLEAN") {
		if (typeof value === "boolean") return { value };
		if (value === "true") return { value: true };
		if (value === "false") return { value: false };
		return { reason: "expected BOOLEAN" };
	}
	if (kind === "STRING") {
		if (typeof value === "string") return { value };
		if (typeof value === "number" || typeof value === "boolean")
			return { value: String(value) };
		return { reason: "expected STRING" };
	}
	if (kind === "DATE") {
		if (typeof value !== "string" || Number.isNaN(Date.parse(value)))
			return { reason: "expected DATE" };
		return { value: new Date(value).toISOString().slice(0, 10) };
	}
	if (kind === "TIMESTAMP") {
		if (typeof value === "number" && Number.isFinite(value))
			return { value: new Date(value).toISOString() };
		if (typeof value !== "string" || Number.isNaN(Date.parse(value)))
			return { reason: "expected TIMESTAMP" };
		return { value: new Date(value).toISOString() };
	}
	if (kind === "BINARY")
		return typeof value === "string"
			? { value }
			: { reason: "expected base64 BINARY" };
	if (kind === "ARRAY")
		return Array.isArray(value) ? { value } : { reason: "expected ARRAY" };
	if (kind === "MAP" || kind === "STRUCT")
		return isRecord(value) ? { value } : { reason: `expected ${kind}` };
	return { value };
};

type Violation = { index: number; field: string; reason: string };

export const validateRecords = (
	values: Record<string, unknown>[],
	fields: Field[] | undefined,
): { values: Record<string, unknown>[] } | { error: Violation } => {
	if (!fields?.length) return { values };
	const out: Record<string, unknown>[] = [];
	for (const [index, value] of values.entries()) {
		const next = { ...value };
		for (const field of fields) {
			const present = next[field.name];
			if (present === null || present === undefined) {
				if (!field.nullable)
					return { error: { index, field: field.name, reason: "required" } };
				next[field.name] = null;
				continue;
			}
			const result = coerce(field.type, present);
			if ("reason" in result)
				return { error: { index, field: field.name, reason: result.reason } };
			next[field.name] = result.value;
		}
		out.push(next);
	}
	return { values: out };
};

type Ack = {
	partitionId: number;
	firstOffset: number | null;
	lastOffset: number | null;
	count: number;
	nextOffset: number;
};

const idempotent = new Map<
	string,
	{ hash: number | bigint; ack: Ack; at: number }
>();

const idempotencyLookup = (scope: string) => {
	const entry = idempotent.get(scope);
	if (!entry) return undefined;
	if (Date.now() - entry.at > IDEMPOTENCY_TTL_MS) {
		idempotent.delete(scope);
		return undefined;
	}
	return entry;
};

const idempotencyStore = (scope: string, hash: number | bigint, ack: Ack) => {
	idempotent.set(scope, { hash, ack, at: Date.now() });
	if (idempotent.size <= IDEMPOTENCY_CAPACITY) return;
	const oldest = idempotent.keys().next().value;
	if (oldest !== undefined) idempotent.delete(oldest);
};

const waitForAppend = (
	viewRid: string,
	partition: number,
	timeoutMs: number,
	signal?: AbortSignal,
) =>
	new Promise<void>((resolve) => {
		let finish = () => {};
		const timer = setTimeout(() => finish(), timeoutMs);
		const unsubscribe = subscribe(viewRid, (appended) => {
			if (appended === partition) finish();
		});
		finish = () => {
			clearTimeout(timer);
			unsubscribe();
			signal?.removeEventListener("abort", finish);
			resolve();
		};
		signal?.addEventListener("abort", finish);
	});

const pollRecords = async (
	viewRid: string,
	partition: number,
	start: number,
	limit: number,
	timeoutMs: number,
	signal?: AbortSignal,
) => {
	const first = readRecords(viewRid, partition, start, limit);
	if (first.length || timeoutMs <= 0 || signal?.aborted) return first;
	await waitForAppend(viewRid, partition, timeoutMs, signal);
	return readRecords(viewRid, partition, start, limit);
};

const timeoutOf = (raw: string | null) => {
	const parsed = Number(raw ?? 0);
	if (!Number.isFinite(parsed) || parsed <= 0) return 0;
	return Math.min(Math.floor(parsed), MAX_POLL_MS);
};

const offsetParam = (
	viewRid: string,
	partition: number,
	raw: string | null,
) => {
	if (raw === null) return 0;
	if (raw === "earliest") return startOffsets(viewRid)?.[partition] ?? 0;
	if (raw === "latest") return endOffsets(viewRid)?.[partition] ?? 0;
	const parsed = Number(raw);
	return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
};

const nextOffsetOf = (
	viewRid: string,
	partition: number,
	start: number,
	records: StreamRecord[],
) => {
	const last = records.at(-1);
	if (last) return last.offset + 1;
	return Math.max(start, startOffsets(viewRid)?.[partition] ?? 0);
};

const groups = new Map<string, Map<string, Record<number, number>>>();
const groupLoads = new Map<string, Promise<void>>();

const loadGroups = (viewRid: string) => {
	const pending = groupLoads.get(viewRid);
	if (pending) return pending;
	const load = kvGet<Record<string, Record<number, number>>>(
		"stream-consumer-groups",
		viewRid,
	)
		.then((stored) => {
			groups.set(viewRid, new Map(Object.entries(stored ?? {})));
		})
		.catch((error) => {
			console.error(error);
			groups.set(viewRid, new Map());
		});
	groupLoads.set(viewRid, load);
	return load;
};

const committedOf = (viewRid: string, group: string) => {
	const stored = groups.get(viewRid)?.get(group) ?? {};
	const starts = startOffsets(viewRid) ?? {};
	const ends = endOffsets(viewRid) ?? {};
	return Object.fromEntries(
		partitionIds().map((id) => {
			const start = starts[id] ?? 0;
			return [id, Math.min(Math.max(stored[id] ?? start, start), ends[id] ?? 0)];
		}),
	);
};

const commitOffsets = (
	viewRid: string,
	group: string,
	offsets: Record<number, number>,
) => {
	const all = groups.get(viewRid) ?? new Map<string, Record<number, number>>();
	groups.set(viewRid, all);
	all.set(group, { ...committedOf(viewRid, group), ...offsets });
	kvSet("stream-consumer-groups", viewRid, Object.fromEntries(all)).catch(
		console.error,
	);
};

const groupView = (viewRid: string, group: string) => {
	const offsets = committedOf(viewRid, group);
	const ends = endOffsets(viewRid) ?? {};
	return {
		group,
		offsets,
		endOffsets: ends,
		lag: Object.fromEntries(
			partitionIds().map((id) => [id, (ends[id] ?? 0) - (offsets[id] ?? 0)]),
		),
	};
};

const parseCommit = (viewRid: string, body: unknown) => {
	if (!isRecord(body)) return { error: badOffset({ reason: "body" }) };
	const entries: [unknown, unknown][] = isRecord(body.offsets)
		? Object.entries(body.offsets)
		: body.partitionId !== undefined || body.offset !== undefined
			? [[body.partitionId ?? 0, body.offset]]
			: [];
	if (!entries.length) return { error: badOffset({ reason: "no offsets" }) };
	const offsets: Record<number, number> = {};
	for (const [rawPartition, rawOffset] of entries) {
		const partition = choosePartition(viewRid, rawPartition);
		if (partition === undefined) return { error: badPartition() };
		const offset = Number(rawOffset);
		const end = endOffsets(viewRid)?.[partition] ?? 0;
		const start = startOffsets(viewRid)?.[partition] ?? 0;
		if (!Number.isInteger(offset) || offset < start || offset > end)
			return {
				error: badOffset({
					partitionId: partition,
					offset: rawOffset,
					start,
					end,
				}),
			};
		offsets[partition] = offset;
	}
	return { offsets };
};

const viewOf = (datasetRid: string, view: string, branch?: string) => {
	const viewRid =
		view === "latest" && branch
			? latestViewRid(datasetRid, branch)
			: view === "latest"
				? undefined
				: view;
	const stream = viewRid ? streamByView(viewRid) : undefined;
	return stream?.datasetRid === datasetRid ? stream : undefined;
};

export default {
	name: "foundry-stream-proxy",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		const method = ctx.method;
		const transactional = path.startsWith("/transactional/");
		const match = (transactional ? path.slice(14) : path).match(
			/^\/streams\/([^/]+)\/(branches|views)\/([^/]+)(?:\/(.*))?$/,
		);
		if (!match) return undefined;
		const datasetRid = decodeURIComponent(match[1]);
		const byBranch = match[2] === "branches";
		const ref = decodeURIComponent(match[3]);
		const rest = match[4] ?? "";
		if (!isDataset(datasetRid)) return noStream();
		const stream = byBranch
			? viewOf(datasetRid, "latest", ref)
			: viewOf(datasetRid, ref);
		if (!stream) return noStream();
		const params = ctx.url.searchParams;

		if (method === "GET" && !transactional && byBranch && rest === "records")
			return json({
				records: latestRecords(stream.viewRid, limitOf(params.get("limit"))),
			});

		if (method === "GET" && !byBranch && !transactional && rest === "")
			return json({
				partitions: partitionIds().map((partitionId) => ({
					partitionId,
					startOffset: startOffsets(stream.viewRid)?.[partitionId] ?? 0,
					endOffset: endOffsets(stream.viewRid)?.[partitionId] ?? 0,
				})),
			});

		const read = rest.match(/^partition\/([^/]+)\/(records|recordsV2)$/);
		if (method === "GET" && !byBranch && !transactional && read) {
			const partition = choosePartition(stream.viewRid, read[1]);
			if (partition === undefined) return badPartition();
			const start = offsetParam(
				stream.viewRid,
				partition,
				params.get("startOffset") ?? params.get("offset"),
			);
			const records = await pollRecords(
				stream.viewRid,
				partition,
				start,
				limitOf(params.get("limit")),
				timeoutOf(params.get("timeoutMs")),
				ctx.req.signal,
			);
			const nextOffset = nextOffsetOf(
				stream.viewRid,
				partition,
				start,
				records,
			);
			return json(read[2] === "records" ? records : { records, nextOffset }, {
				headers: { "x-next-offset": String(nextOffset) },
			});
		}

		if (
			method === "GET" &&
			!byBranch &&
			transactional &&
			rest === "offsets/end"
		)
			return json(endOffsets(stream.viewRid));

		const meta = rest.match(/^metadata\/([^/]+)$/);
		if (method === "GET" && !byBranch && transactional && meta) {
			const partition = choosePartition(stream.viewRid, meta[1]);
			if (partition === undefined) return badPartition();
			return json({
				partitionId: partition,
				startOffset: startOffsets(stream.viewRid)?.[partition] ?? 0,
				endOffset: endOffsets(stream.viewRid)?.[partition] ?? 0,
			});
		}

		const group = rest.match(/^groups\/([^/]+)\/(offsets|records)$/);
		if (group && !byBranch && !transactional) {
			const name = decodeURIComponent(group[1]);
			if (!groupName.test(name)) return badGroup();
			await loadGroups(stream.viewRid);
			if (method === "GET" && group[2] === "offsets")
				return json(groupView(stream.viewRid, name));
			if (method === "POST" && group[2] === "offsets") {
				const parsed = parseCommit(stream.viewRid, await ctx.body());
				if (parsed.error) return parsed.error;
				commitOffsets(stream.viewRid, name, parsed.offsets);
				return json(groupView(stream.viewRid, name));
			}
			if (method === "GET" && group[2] === "records") {
				const partition = choosePartition(
					stream.viewRid,
					params.get("partitionId") ?? 0,
				);
				if (partition === undefined) return badPartition();
				const start = committedOf(stream.viewRid, name)[partition];
				const records = await pollRecords(
					stream.viewRid,
					partition,
					start,
					limitOf(params.get("limit")),
					timeoutOf(params.get("timeoutMs")),
					ctx.req.signal,
				);
				const nextOffset = nextOffsetOf(
					stream.viewRid,
					partition,
					start,
					records,
				);
				if (params.get("autoCommit") === "true" && records.length)
					commitOffsets(stream.viewRid, name, { [partition]: nextOffset });
				return json({
					group: name,
					partitionId: partition,
					records,
					nextOffset,
				});
			}
		}

		const write = rest.match(/^(json|jsonRecord|jsonRecords|publish)$/);
		if (method === "POST" && write) {
			await assertViewAccess(stream.viewRid, WRITE);
			if (!stream.isActive)
				return fail(409, "CONFLICT", "StreamProxyService:StreamInactive");
			const partition = choosePartition(
				stream.viewRid,
				params.get("partitionId") ?? 0,
			);
			if (partition === undefined) return badPartition();
			const declared = Number(ctx.req.headers.get("content-length") ?? 0);
			if (declared > MAX_PAYLOAD_BYTES)
				return tooLarge({ limit: MAX_PAYLOAD_BYTES, size: declared });
			const rawBody = await ctx.body();
			const values = recordValues(rawBody, write[1] === "jsonRecord");
			if (!values) return badRecords({ reason: "expected record objects" });
			if (values.length > MAX_BATCH_RECORDS)
				return tooLarge({ limit: MAX_BATCH_RECORDS, count: values.length });
			const serialized = JSON.stringify(values);
			const size = Buffer.byteLength(serialized);
			if (size > MAX_PAYLOAD_BYTES)
				return tooLarge({ limit: MAX_PAYLOAD_BYTES, size });
			for (const [index, value] of values.entries()) {
				const recordSize = Buffer.byteLength(JSON.stringify(value));
				if (recordSize > MAX_RECORD_BYTES)
					return tooLarge({
						index,
						limit: MAX_RECORD_BYTES,
						size: recordSize,
					});
			}
			const key =
				ctx.req.headers.get("idempotency-key") ??
				params.get("idempotencyKey") ??
				undefined;
			const scope = key
				? `${stream.viewRid}\u0000${partition}\u0000${key}`
				: undefined;
			const hash = Bun.hash(serialized);
			const previous = scope ? idempotencyLookup(scope) : undefined;
			if (previous && previous.hash !== hash)
				return fail(409, "CONFLICT", "StreamProxyService:IdempotencyKeyReused", {
					idempotencyKey: key,
				});
			const checked = previous
				? { values }
				: validateRecords(
						values,
						schemaOf(stream.datasetRid, stream.branch)?.fields,
					);
			if ("error" in checked) return badRecords(checked.error);
			const duplicate = Boolean(previous);
			const written = previous
				? []
				: appendRecords(stream.viewRid, partition, checked.values);
			const last = written.at(-1);
			const ack: Ack = previous?.ack ?? {
				partitionId: partition,
				firstOffset: written[0]?.offset ?? null,
				lastOffset: last?.offset ?? null,
				count: written.length,
				nextOffset: endOffsets(stream.viewRid)?.[partition] ?? 0,
			};
			if (scope && !previous) idempotencyStore(scope, hash, ack);
			if (transactional && !duplicate) {
				const payload = isRecord(rawBody) ? rawBody : undefined;
				const transactionalId =
					payload && isRecord(payload.transactionalId)
						? payload.transactionalId
						: undefined;
				const txId =
					typeof payload?.transactionId === "string"
						? payload.transactionId
						: typeof transactionalId?.id === "string"
							? transactionalId.id
							: (params.get("transactionId") ?? undefined);
				const checkpointId = Number(
					payload?.checkpointId ??
						transactionalId?.checkpointId ??
						params.get("checkpointId") ??
						(last?.offset ?? 0) + 1,
				);
				recordQueueTransaction(stream.viewRid, txId, checkpointId);
			}
			if (write[1] === "jsonRecord")
				return json(
					{ partitionId: partition, offset: ack.lastOffset },
					{ headers: { "x-duplicate": String(duplicate) } },
				);
			if (write[1] === "publish") return json({ ...ack, duplicate });
			return new Response(null, {
				status: 204,
				headers: {
					"x-partition-id": String(ack.partitionId),
					"x-first-offset": String(ack.firstOffset ?? ""),
					"x-last-offset": String(ack.lastOffset ?? ""),
					"x-duplicate": String(duplicate),
				},
			});
		}
		return undefined;
	},
} satisfies Service;

type LiveData = {
	viewRid: string;
	pollLimit: number;
	startOffset: number;
	maxBuffered?: number;
	dropped?: boolean;
	unsubscribe?: () => void;
	open: (ws: ServerWebSocket<LiveData>) => void;
	message: (ws: ServerWebSocket<LiveData>, raw: string | Buffer) => void;
	close: (ws: ServerWebSocket<LiveData>) => void;
};

type LiveSocket = Pick<ServerWebSocket<LiveData>, "data" | "send" | "close"> &
	Partial<Pick<ServerWebSocket<LiveData>, "getBufferedAmount">>;

const closeLive = (socket: LiveSocket) => {
	socket.data.unsubscribe?.();
	socket.data.unsubscribe = undefined;
};

const dropSlow = (socket: LiveSocket) => {
	socket.data.dropped = true;
	closeLive(socket);
	socket.close(SLOW_CONSUMER_CLOSE_CODE, "Slow consumer");
};

const sendRecords = (socket: LiveSocket, records: StreamRecord[]) => {
	if (!records.length || socket.data.dropped) return;
	const limit = socket.data.maxBuffered ?? MAX_BUFFERED_BYTES;
	if ((socket.getBufferedAmount?.() ?? 0) > limit) return dropSlow(socket);
	const sent = socket.send(
		JSON.stringify({ type: "records", records: { records } }),
	);
	if (sent === 0) dropSlow(socket);
};

const openLive = (socket: LiveSocket) => {
	const { viewRid, pollLimit, startOffset } = socket.data;
	const backlog = partitionIds()
		.flatMap((partition) =>
			readRecords(viewRid, partition, startOffset, pollLimit),
		)
		.sort((a, b) => a.offset - b.offset)
		.slice(-pollLimit);
	sendRecords(socket, backlog);
	if (socket.data.dropped) return;
	socket.data.unsubscribe = subscribe(viewRid, (_partition, records) =>
		sendRecords(socket, records),
	);
};

const messageLive = (socket: LiveSocket, raw: string | Buffer) => {
	try {
		const event = JSON.parse(String(raw));
		if (event?.type === "keepAlive") return;
	} catch {
		return socket.close(4400, "Invalid message");
	}
};

export const streamProxyLiveData = (
	viewRid: string,
	pollLimit: number,
	startOffset: number,
	maxBuffered?: number,
): LiveData => ({
	viewRid,
	pollLimit,
	startOffset,
	maxBuffered,
	open: openLive as LiveData["open"],
	message: messageLive as LiveData["message"],
	close: closeLive as LiveData["close"],
});

export const upgradeStreamProxy = async (
	req: Request,
	server: Pick<Server<unknown>, "upgrade">,
	url: URL,
) => {
	const match = url.pathname
		.slice(wsPrefix.length)
		.match(/^([^/]+)\/liveRecords$/);
	if (!match) return endpointNotFound("StreamProxyService", "GET", url.pathname);
	const viewRid = decodeURIComponent(match[1]);
	if (!streamByView(viewRid)) return noStream();
	const decision = await authorizeView(viewRid);
	if (decision && !decision.allowed) return deniedResponse(decision);
	const limit = Number(url.searchParams.get("pollLimit") ?? DEFAULT_LIMIT);
	const start = Number(url.searchParams.get("startOffset") ?? 0);
	const data = streamProxyLiveData(
		viewRid,
		Number.isFinite(limit) && limit > 0
			? Math.min(Math.floor(limit), MAX_LIMIT)
			: DEFAULT_LIMIT,
		Number.isFinite(start) && start > 0 ? Math.floor(start) : 0,
	);
	const protocol = (req.headers.get("sec-websocket-protocol") ?? "")
		.split(",")
		.map((item) => item.trim())
		.find((item) => item.startsWith("Bearer-"));
	const headers = protocol ? { "sec-websocket-protocol": protocol } : undefined;
	if (server.upgrade(req, { data, headers })) return undefined;
	return new Response("expected websocket", { status: 426 });
};
