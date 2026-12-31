import { AccessDeniedError, assertAccess, READ, WRITE } from "./access";
import { currentUser } from "./current-user";
import { persistentMap } from "./persistent-state";
import {
	appendRecords,
	endOffsets,
	partitionIds,
	readRecords,
	startOffsets,
	streamByView,
	subscribe,
} from "./streams";

type Row = Record<string, unknown>;

export type Expr =
	| { field: string }
	| { value: unknown }
	| { fn: string; args: Expr[] };

export type Op =
	| {
			type: "filter";
			field: string;
			op:
				| "eq"
				| "ne"
				| "gt"
				| "gte"
				| "lt"
				| "lte"
				| "in"
				| "exists"
				| "contains";
			value?: unknown;
	  }
	| { type: "project"; fields: string[] }
	| { type: "map"; as: string; expr: Expr }
	| { type: "dedupe"; keys: string[]; maxKeys?: number };

export type Agg = {
	fn: "count" | "sum" | "avg" | "min" | "max";
	field?: string;
	as?: string;
};

export type WindowSpec =
	| { kind: "tumbling"; sizeMs: number; keyBy?: string; aggs: Agg[] }
	| {
			kind: "sliding";
			sizeMs: number;
			slideMs: number;
			keyBy?: string;
			aggs: Agg[];
	  }
	| { kind: "session"; gapMs: number; keyBy?: string; aggs: Agg[] };

export type JoinSpec = {
	right: string;
	leftKey: string;
	rightKey: string;
	withinMs: number;
	rightTimeField?: string;
	leftPrefix?: string;
	rightPrefix?: string;
};

export type JobSpec = {
	id: string;
	name?: string;
	source: string;
	sink: string;
	timeField?: string;
	latenessMs?: number;
	ops?: Op[];
	window?: WindowSpec;
	join?: JoinSpec;
	createdBy?: string;
};

type Acc = { n: number; sum: number; min: number | null; max: number | null };
type WindowState = { key: unknown; start: number; end: number; accs: Acc[] };
type SessionState = { key: unknown; start: number; last: number; accs: Acc[] };
type Buffered = { t: number; key: string; row: Row };

type Checkpoint = {
	offsets: { left: Record<string, number>; right: Record<string, number> };
	leftMax: number | null;
	rightMax: number | null;
	windows: Record<string, WindowState>;
	sessions: Record<string, SessionState[]>;
	seen: Record<string, string[]>;
	leftBuf: Buffered[];
	rightBuf: Buffered[];
	recordsIn: number;
	recordsOut: number;
	lateDropped: number;
	invalidDropped: number;
};

type JobStats = {
	recordsIn: number;
	recordsOut: number;
	lateDropped: number;
	invalidDropped: number;
	watermark: string | null;
};

type JobRecord = {
	spec: JobSpec;
	desired: "RUNNING" | "STOPPED";
	createdAt: string;
	startedAt: string | null;
	stats: JobStats;
	offsets?: Checkpoint["offsets"];
};

export type JobStatus = JobStats & {
	id: string;
	name: string | null;
	state: "RUNNING" | "STOPPED";
	source: string;
	sink: string;
	lag: number;
	offsets: Record<string, number>;
	startedAt: string | null;
};

type Runtime = {
	spec: JobSpec;
	cp: Checkpoint;
	seenSets: Map<number, Set<string>>;
	pumping: boolean;
	idle: Promise<unknown>;
	unsubscribe: Array<() => void>;
};

const emptyCheckpoint = (): Checkpoint => ({
	offsets: { left: {}, right: {} },
	leftMax: null,
	rightMax: null,
	windows: {},
	sessions: {},
	seen: {},
	leftBuf: [],
	rightBuf: [],
	recordsIn: 0,
	recordsOut: 0,
	lateDropped: 0,
	invalidDropped: 0,
});

const emptyStats = (): JobStats => ({
	recordsIn: 0,
	recordsOut: 0,
	lateDropped: 0,
	invalidDropped: 0,
	watermark: null,
});

const jobs = new Map<string, JobRecord>();
const runtimes = new Map<string, Runtime>();
let loadedJobs: Promise<void> | undefined;

export const loadJobs = () => {
	loadedJobs ??= persistentMap<string, JobRecord>(
		"stream-transforms",
		"jobs",
	).then(({ map }) => {
		for (const [id, record] of map) jobs.set(id, record);
	});
	return loadedJobs;
};

const saveJobs = async () => {
	const { map, save } = await persistentMap<string, JobRecord>(
		"stream-transforms",
		"jobs",
	);
	map.clear();
	for (const [id, record] of jobs) map.set(id, record);
	await save();
};

const saveCheckpoint = async (id: string, cp: Checkpoint) => {
	const { map, save } = await persistentMap<string, Checkpoint>(
		"stream-transform-checkpoints",
		id,
	);
	map.set("checkpoint", cp);
	await save();
};

const timeOf = (row: Row, field: string | undefined) => {
	if (!field) return null;
	const raw = row[field];
	if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
	if (typeof raw !== "string") return null;
	const parsed = Date.parse(raw);
	return Number.isNaN(parsed) ? null : parsed;
};

const evalExpr = (expr: Expr, row: Row): unknown => {
	if ("field" in expr) return row[expr.field];
	if ("value" in expr) return expr.value;
	const args = expr.args.map((arg) => evalExpr(arg, row));
	const nums = args.map(Number);
	switch (expr.fn) {
		case "add":
			return nums.reduce((a, b) => a + b, 0);
		case "sub":
			return nums[0] - nums[1];
		case "mul":
			return nums.reduce((a, b) => a * b, 1);
		case "div":
			return nums[1] === 0 ? null : nums[0] / nums[1];
		case "concat":
			return args.map((arg) => String(arg ?? "")).join("");
		case "upper":
			return String(args[0] ?? "").toUpperCase();
		case "lower":
			return String(args[0] ?? "").toLowerCase();
		case "round":
			return Math.round(nums[0]);
		case "abs":
			return Math.abs(nums[0]);
		case "coalesce":
			return args.find((arg) => arg !== null && arg !== undefined) ?? null;
		default:
			return null;
	}
};

const passes = (op: Extract<Op, { type: "filter" }>, row: Row) => {
	const actual = row[op.field];
	switch (op.op) {
		case "eq":
			return actual === op.value;
		case "ne":
			return actual !== op.value;
		case "gt":
			return Number(actual) > Number(op.value);
		case "gte":
			return Number(actual) >= Number(op.value);
		case "lt":
			return Number(actual) < Number(op.value);
		case "lte":
			return Number(actual) <= Number(op.value);
		case "in":
			return Array.isArray(op.value) && op.value.includes(actual);
		case "exists":
			return actual !== undefined && actual !== null;
		case "contains":
			return String(actual ?? "").includes(String(op.value));
	}
};

const newAccs = (aggs: Agg[]): Acc[] =>
	aggs.map(() => ({ n: 0, sum: 0, min: null, max: null }));

const addToAccs = (accs: Acc[], aggs: Agg[], row: Row) => {
	for (const [index, agg] of aggs.entries()) {
		const acc = accs[index];
		if (!agg.field) {
			acc.n += 1;
			continue;
		}
		const raw = row[agg.field];
		if (raw === null || raw === undefined) continue;
		if (agg.fn === "count") {
			acc.n += 1;
			continue;
		}
		const value = Number(raw);
		if (!Number.isFinite(value)) continue;
		acc.n += 1;
		acc.sum += value;
		acc.min = acc.min === null ? value : Math.min(acc.min, value);
		acc.max = acc.max === null ? value : Math.max(acc.max, value);
	}
};

const mergeAccs = (into: Acc[], from: Acc[]) => {
	for (const [index, acc] of from.entries()) {
		const target = into[index];
		target.n += acc.n;
		target.sum += acc.sum;
		if (acc.min !== null)
			target.min =
				target.min === null ? acc.min : Math.min(target.min, acc.min);
		if (acc.max !== null)
			target.max =
				target.max === null ? acc.max : Math.max(target.max, acc.max);
	}
};

const aggValue = (agg: Agg, acc: Acc) => {
	if (agg.fn === "count") return acc.n;
	if (agg.fn === "sum") return acc.sum;
	if (agg.fn === "avg") return acc.n ? acc.sum / acc.n : null;
	return agg.fn === "min" ? acc.min : acc.max;
};

const resultRow = (
	window: WindowSpec,
	state: { key: unknown; start: number; end: number; accs: Acc[] },
) => {
	const row: Row = {};
	if (window.keyBy) row[window.keyBy] = state.key;
	row.windowStart = new Date(state.start).toISOString();
	row.windowEnd = new Date(state.end).toISOString();
	for (const [index, agg] of window.aggs.entries()) {
		const name = agg.as ?? (agg.field ? `${agg.fn}_${agg.field}` : agg.fn);
		row[name] = aggValue(agg, state.accs[index]);
	}
	return row;
};

const positive = (value: unknown, name: string) => {
	if (typeof value !== "number" || !Number.isFinite(value) || value <= 0)
		throw new Error(`${name} must be a positive number`);
};

export const validateSpec = (input: unknown): JobSpec => {
	const spec = input as JobSpec;
	if (!spec || typeof spec !== "object") throw new Error("job spec required");
	if (!spec.id || typeof spec.id !== "string") throw new Error("id required");
	if (!streamByView(spec.source)) throw new Error("source stream not found");
	if (!streamByView(spec.sink)) throw new Error("sink stream not found");
	if (spec.source === spec.sink) throw new Error("source and sink must differ");
	if (spec.window && spec.join)
		throw new Error("a job has either a window or a join");
	if ((spec.window || spec.join) && !spec.timeField)
		throw new Error("timeField required for windows and joins");
	if (spec.latenessMs !== undefined && !(spec.latenessMs >= 0))
		throw new Error("latenessMs must be zero or more");
	for (const op of spec.ops ?? []) {
		if (!["filter", "project", "map", "dedupe"].includes(op?.type))
			throw new Error("unknown op");
	}
	const { window, join } = spec;
	if (window) {
		if (window.kind === "tumbling") positive(window.sizeMs, "sizeMs");
		else if (window.kind === "sliding") {
			positive(window.sizeMs, "sizeMs");
			positive(window.slideMs, "slideMs");
		} else if (window.kind === "session") positive(window.gapMs, "gapMs");
		else throw new Error("unknown window kind");
		if (!Array.isArray(window.aggs) || !window.aggs.length)
			throw new Error("aggs required");
		for (const agg of window.aggs) {
			if (!["count", "sum", "avg", "min", "max"].includes(agg.fn))
				throw new Error("unknown aggregate");
			if (agg.fn !== "count" && !agg.field)
				throw new Error(`${agg.fn} needs a field`);
		}
	}
	if (join) {
		if (!streamByView(join.right)) throw new Error("right stream not found");
		if (join.right === spec.source || join.right === spec.sink)
			throw new Error("right stream must differ from source and sink");
		if (!join.leftKey || !join.rightKey)
			throw new Error("leftKey and rightKey required");
		if (!(join.withinMs >= 0))
			throw new Error("withinMs must be zero or more");
	}
	return spec;
};

const watermarkOf = (rt: Runtime) => {
	const { cp, spec } = rt;
	const lateness = spec.latenessMs ?? 0;
	if (spec.join) {
		if (cp.leftMax === null || cp.rightMax === null) return Number.NEGATIVE_INFINITY;
		return Math.min(cp.leftMax, cp.rightMax) - lateness;
	}
	return cp.leftMax === null ? Number.NEGATIVE_INFINITY : cp.leftMax - lateness;
};

const statsOf = (rt: Runtime): JobStats => {
	const wm = watermarkOf(rt);
	return {
		recordsIn: rt.cp.recordsIn,
		recordsOut: rt.cp.recordsOut,
		lateDropped: rt.cp.lateDropped,
		invalidDropped: rt.cp.invalidDropped,
		watermark: Number.isFinite(wm) ? new Date(wm).toISOString() : null,
	};
};

const joined = (join: JoinSpec, left: Row, right: Row) => {
	const row: Row = {};
	for (const [field, value] of Object.entries(left))
		row[`${join.leftPrefix ?? "left_"}${field}`] = value;
	for (const [field, value] of Object.entries(right))
		row[`${join.rightPrefix ?? "right_"}${field}`] = value;
	return row;
};

const seenSetFor = (rt: Runtime, index: number) => {
	const existing = rt.seenSets.get(index);
	if (existing) return existing;
	const created = new Set(rt.cp.seen[index] ?? []);
	rt.seenSets.set(index, created);
	return created;
};

const processLeft = (rt: Runtime, raw: Row, out: Row[]) => {
	const { spec, cp } = rt;
	const rawTime = timeOf(raw, spec.timeField);
	if (spec.timeField && rawTime === null) {
		cp.invalidDropped += 1;
		return;
	}
	if (rawTime !== null)
		cp.leftMax = cp.leftMax === null ? rawTime : Math.max(cp.leftMax, rawTime);

	let row = raw;
	for (const [index, op] of (spec.ops ?? []).entries()) {
		if (op.type === "filter") {
			if (!passes(op, row)) return;
		} else if (op.type === "project") {
			const current = row;
			row = Object.fromEntries(
				op.fields
					.filter((field) => field in current)
					.map((field) => [field, current[field]]),
			);
		} else if (op.type === "map") {
			row = { ...row, [op.as]: evalExpr(op.expr, row) };
		} else {
			const key = JSON.stringify(op.keys.map((field) => row[field]));
			const seen = seenSetFor(rt, index);
			if (seen.has(key)) return;
			seen.add(key);
			if (seen.size > (op.maxKeys ?? 100_000))
				seen.delete(seen.values().next().value as string);
		}
	}

	const time = timeOf(row, spec.timeField) ?? rawTime;
	const wm = watermarkOf(rt);
	const { window, join } = spec;

	if (window && time !== null) {
		const key = window.keyBy ? (row[window.keyBy] ?? null) : null;
		if (window.kind === "session") {
			if (time + window.gapMs <= wm) {
				cp.lateDropped += 1;
				return;
			}
			const id = JSON.stringify(key);
			const merged: SessionState = {
				key,
				start: time,
				last: time,
				accs: newAccs(window.aggs),
			};
			addToAccs(merged.accs, window.aggs, row);
			const keep: SessionState[] = [];
			for (const session of cp.sessions[id] ?? []) {
				const overlaps =
					time < session.last + window.gapMs &&
					time + window.gapMs > session.start;
				if (!overlaps) {
					keep.push(session);
					continue;
				}
				merged.start = Math.min(merged.start, session.start);
				merged.last = Math.max(merged.last, session.last);
				mergeAccs(merged.accs, session.accs);
			}
			keep.push(merged);
			cp.sessions[id] = keep;
			return;
		}
		const starts: number[] = [];
		if (window.kind === "tumbling")
			starts.push(Math.floor(time / window.sizeMs) * window.sizeMs);
		else
			for (
				let start = Math.floor(time / window.slideMs) * window.slideMs;
				start > time - window.sizeMs;
				start -= window.slideMs
			)
				starts.push(start);
		let accepted = 0;
		for (const start of starts) {
			const end = start + window.sizeMs;
			if (end <= wm) continue;
			accepted += 1;
			const id = JSON.stringify([key, start]);
			cp.windows[id] ??= { key, start, end, accs: newAccs(window.aggs) };
			addToAccs(cp.windows[id].accs, window.aggs, row);
		}
		if (!accepted) cp.lateDropped += 1;
		return;
	}

	if (join && time !== null) {
		const key = JSON.stringify(row[join.leftKey] ?? null);
		for (const other of cp.rightBuf) {
			if (other.key !== key || Math.abs(other.t - time) > join.withinMs)
				continue;
			out.push(joined(join, row, other.row));
		}
		cp.leftBuf.push({ t: time, key, row });
		return;
	}

	out.push(row);
};

const processRight = (rt: Runtime, raw: Row, out: Row[]) => {
	const { spec, cp } = rt;
	const { join } = spec;
	if (!join) return;
	const time = timeOf(raw, join.rightTimeField ?? spec.timeField);
	if (time === null) {
		cp.invalidDropped += 1;
		return;
	}
	cp.rightMax = cp.rightMax === null ? time : Math.max(cp.rightMax, time);
	const key = JSON.stringify(raw[join.rightKey] ?? null);
	for (const other of cp.leftBuf) {
		if (other.key !== key || Math.abs(other.t - time) > join.withinMs) continue;
		out.push(joined(join, other.row, raw));
	}
	cp.rightBuf.push({ t: time, key, row: raw });
};

const flushClosed = (rt: Runtime, out: Row[]) => {
	const { spec, cp } = rt;
	const { window, join } = spec;
	const wm = watermarkOf(rt);
	if (window) {
		const closed: WindowState[] = [];
		for (const [id, state] of Object.entries(cp.windows)) {
			if (state.end > wm) continue;
			closed.push(state);
			delete cp.windows[id];
		}
		const gap = window.kind === "session" ? window.gapMs : 0;
		for (const [id, sessions] of Object.entries(cp.sessions)) {
			const keep: SessionState[] = [];
			for (const session of sessions) {
				if (session.last + gap > wm) {
					keep.push(session);
					continue;
				}
				closed.push({
					key: session.key,
					start: session.start,
					end: session.last + gap,
					accs: session.accs,
				});
			}
			if (keep.length) cp.sessions[id] = keep;
			else delete cp.sessions[id];
		}
		closed.sort(
			(a, b) =>
				a.end - b.end ||
				a.start - b.start ||
				JSON.stringify(a.key).localeCompare(JSON.stringify(b.key)),
		);
		for (const state of closed) out.push(resultRow(window, state));
		return;
	}
	if (join) {
		const horizon = wm - join.withinMs;
		cp.leftBuf = cp.leftBuf.filter((item) => item.t >= horizon);
		cp.rightBuf = cp.rightBuf.filter((item) => item.t >= horizon);
	}
};

const pump = (rt: Runtime) => {
	if (rt.pumping) return;
	rt.pumping = true;
	try {
		const sides: Array<["left" | "right", string]> = [["left", rt.spec.source]];
		if (rt.spec.join) sides.push(["right", rt.spec.join.right]);
		let progressed = true;
		let dirty = false;
		while (progressed) {
			progressed = false;
			const out: Row[] = [];
			for (const [side, view] of sides) {
				for (const partition of partitionIds(view)) {
					const from = Math.max(
						rt.cp.offsets[side][partition] ?? 0,
						startOffsets(view)?.[partition] ?? 0,
					);
					const batch = readRecords(view, partition, from, 500);
					if (!batch.length) continue;
					progressed = true;
					dirty = true;
					for (const record of batch) {
						rt.cp.recordsIn += 1;
						if (side === "left") processLeft(rt, record.value, out);
						else processRight(rt, record.value, out);
					}
					rt.cp.offsets[side][partition] = (batch.at(-1)?.offset ?? from) + 1;
				}
			}
			flushClosed(rt, out);
			if (out.length) {
				appendRecords(rt.spec.sink, 0, out);
				rt.cp.recordsOut += out.length;
			}
		}
		if (dirty) {
			for (const [index, set] of rt.seenSets)
				rt.cp.seen[index] = [...set];
			const snapshot = structuredClone(rt.cp);
			rt.idle = rt.idle.then(() => saveCheckpoint(rt.spec.id, snapshot));
		}
	} finally {
		rt.pumping = false;
	}
};

const mayManage = (spec: JobSpec) => {
	const user = currentUser();
	return user.isAdmin || spec.createdBy === user.id;
};

const assertManage = (spec: JobSpec) => {
	if (!mayManage(spec))
		throw new AccessDeniedError({
			allowed: false,
			resource: spec.id,
			operation: WRITE,
			reason: "role",
		});
};

const assertSpecAccess = async (spec: JobSpec) => {
	const views = [spec.source, spec.join?.right].filter(
		(view): view is string => Boolean(view),
	);
	for (const view of views) {
		const stream = streamByView(view);
		if (stream) await assertAccess(stream.datasetRid, READ);
	}
	const sink = streamByView(spec.sink);
	if (sink) await assertAccess(sink.datasetRid, WRITE);
};

export const jobStatus = (id: string): JobStatus | undefined => {
	const record = jobs.get(id);
	if (!record) return undefined;
	const rt = runtimes.get(id);
	const views = [record.spec.source];
	if (record.spec.join) views.push(record.spec.join.right);
	let lag = 0;
	for (const [index, view] of views.entries()) {
		const ends = endOffsets(view) ?? {};
		const starts = startOffsets(view) ?? {};
		const done = (rt?.cp.offsets ?? record.offsets)?.[
			index === 0 ? "left" : "right"
		];
		for (const [partition, end] of Object.entries(ends))
			lag += Math.max(
				0,
				end - Math.max(done?.[partition] ?? 0, starts[partition] ?? 0),
			);
	}
	return {
		...(rt ? statsOf(rt) : record.stats),
		id,
		name: record.spec.name ?? null,
		state: rt ? "RUNNING" : "STOPPED",
		source: record.spec.source,
		sink: record.spec.sink,
		lag,
		offsets: { ...((rt?.cp.offsets ?? record.offsets)?.left ?? {}) },
		startedAt: record.startedAt,
	};
};

export const defineJob = async (input: unknown) => {
	await loadJobs();
	const spec = { ...validateSpec(input), createdBy: currentUser().id };
	const existing = jobs.get(spec.id);
	if (existing) assertManage(existing.spec);
	await assertSpecAccess(spec);
	if (runtimes.has(spec.id)) throw new Error("job is running, stop it first");
	jobs.set(spec.id, {
		spec,
		desired: "STOPPED",
		createdAt: existing?.createdAt ?? new Date().toISOString(),
		startedAt: existing?.startedAt ?? null,
		stats: existing?.stats ?? emptyStats(),
	});
	await saveJobs();
	return jobStatus(spec.id);
};

export const startJob = async (id: string) => {
	await loadJobs();
	const record = jobs.get(id);
	if (!record) throw new Error("job not found");
	assertManage(record.spec);
	await assertSpecAccess(record.spec);
	return launchJob(id);
};

const launchJob = async (id: string) => {
	const record = jobs.get(id);
	if (!record) throw new Error("job not found");
	if (runtimes.has(id)) return jobStatus(id);
	validateSpec(record.spec);
	const { map } = await persistentMap<string, Checkpoint>(
		"stream-transform-checkpoints",
		id,
	);
	const rt: Runtime = {
		spec: record.spec,
		cp: { ...emptyCheckpoint(), ...map.get("checkpoint") },
		seenSets: new Map(),
		pumping: false,
		idle: Promise.resolve(),
		unsubscribe: [],
	};
	runtimes.set(id, rt);
	record.desired = "RUNNING";
	record.startedAt = new Date().toISOString();
	await saveJobs();
	const views = [record.spec.source];
	if (record.spec.join) views.push(record.spec.join.right);
	for (const view of views)
		rt.unsubscribe.push(subscribe(view, () => pump(rt)));
	pump(rt);
	return jobStatus(id);
};

export const stopJob = async (id: string) => {
	await loadJobs();
	const record = jobs.get(id);
	if (!record) throw new Error("job not found");
	assertManage(record.spec);
	const rt = runtimes.get(id);
	if (rt) {
		for (const off of rt.unsubscribe) off();
		runtimes.delete(id);
		await rt.idle;
		record.stats = statsOf(rt);
		record.offsets = rt.cp.offsets;
	}
	record.desired = "STOPPED";
	await saveJobs();
	return jobStatus(id);
};

export const removeJob = async (id: string) => {
	await loadJobs();
	if (!jobs.has(id)) return false;
	await stopJob(id);
	jobs.delete(id);
	await saveJobs();
	const { map, save } = await persistentMap<string, Checkpoint>(
		"stream-transform-checkpoints",
		id,
	);
	map.clear();
	await save();
	return true;
};

export const resumeJobs = async () => {
	await loadJobs();
	for (const [id, record] of jobs)
		if (record.desired === "RUNNING" && !runtimes.has(id))
			await launchJob(id).catch((error) =>
				console.error(`[stream-transforms] resume ${id} failed`, error),
			);
};

export const listJobs = async () => {
	await loadJobs();
	return [...jobs.values()]
		.filter((record) => mayManage(record.spec))
		.map((record) => jobStatus(record.spec.id) as JobStatus);
};

export const jobsForDataset = (datasetRid: string) =>
	[...jobs.values()]
		.filter(
			(record) => streamByView(record.spec.sink)?.datasetRid === datasetRid,
		)
		.map((record) => jobStatus(record.spec.id) as JobStatus);
