import { expect, test } from "bun:test";
import {
	defineJob,
	type JobSpec,
	jobStatus,
	removeJob,
	startJob,
	stopJob,
} from "../lib/stream-transforms";
import {
	appendRecords,
	readRecords,
	registerStream,
	removeStream,
} from "../lib/streams";
import streamWorker from "../services/foundry-stream-worker";

const suffix = crypto.randomUUID().slice(0, 8);
const created: string[] = [];
const jobIds: string[] = [];

const makeStream = (name: string) => {
	const viewRid = `ri.foundry.main.view.${name}-${suffix}`;
	registerStream({
		datasetRid: `ri.foundry.main.dataset.${name}-${suffix}`,
		branch: "master",
		viewRid,
		createdBy: "test",
		createdAt: new Date().toISOString(),
		isActive: true,
		settings: {},
	});
	created.push(viewRid);
	return viewRid;
};

const sinkValues = (view: string) =>
	readRecords(view, 0, 0, 1000).map((record) => record.value);

const job = async (spec: Omit<JobSpec, "id">) => {
	const id = `job-${jobIds.length}-${suffix}`;
	jobIds.push(id);
	await defineJob({ ...spec, id });
	await startJob(id);
	return id;
};

test("filter, map, project and dedupe", async () => {
	const source = makeStream("ops-src");
	const sink = makeStream("ops-sink");
	const id = await job({
		source,
		sink,
		ops: [
			{ type: "filter", field: "qty", op: "gt", value: 0 },
			{ type: "dedupe", keys: ["id"] },
			{
				type: "map",
				as: "total",
				expr: { fn: "mul", args: [{ field: "qty" }, { field: "price" }] },
			},
			{ type: "project", fields: ["id", "total"] },
		],
	});
	appendRecords(source, 0, [
		{ id: 1, qty: 2, price: 5 },
		{ id: 1, qty: 2, price: 5 },
		{ id: 2, qty: 0, price: 9 },
		{ id: 3, qty: 3, price: 4 },
	]);
	expect(sinkValues(sink)).toEqual([
		{ id: 1, total: 10 },
		{ id: 3, total: 12 },
	]);
	await stopJob(id);
});

test("tumbling window aggregates by key with watermark", async () => {
	const source = makeStream("tw-src");
	const sink = makeStream("tw-sink");
	const id = await job({
		source,
		sink,
		timeField: "ts",
		latenessMs: 2000,
		window: {
			kind: "tumbling",
			sizeMs: 10_000,
			keyBy: "user",
			aggs: [
				{ fn: "count", as: "n" },
				{ fn: "sum", field: "amt", as: "sum" },
				{ fn: "avg", field: "amt", as: "avg" },
				{ fn: "min", field: "amt", as: "min" },
				{ fn: "max", field: "amt", as: "max" },
			],
		},
	});
	const base = 1_700_000_000_000 - (1_700_000_000_000 % 10_000);
	const t = (s: number) => base + s * 1000;
	appendRecords(source, 0, [
		{ user: "a", amt: 10, ts: t(1) },
		{ user: "a", amt: 20, ts: t(4) },
		{ user: "b", amt: 5, ts: t(5) },
		{ user: "a", amt: 99, ts: t(11) },
	]);
	expect(sinkValues(sink)).toEqual([]);
	appendRecords(source, 0, [{ user: "a", amt: 1, ts: t(13) }]);
	const windowStart = new Date(base).toISOString();
	const windowEnd = new Date(base + 10_000).toISOString();
	expect(sinkValues(sink)).toEqual([
		{ user: "a", windowStart, windowEnd, n: 2, sum: 30, avg: 15, min: 10, max: 20 },
		{ user: "b", windowStart, windowEnd, n: 1, sum: 5, avg: 5, min: 5, max: 5 },
	]);
	appendRecords(source, 0, [{ user: "a", amt: 7, ts: t(2) }]);
	const status = await stopJob(id);
	expect(status?.lateDropped).toBe(1);
	expect(status?.recordsIn).toBe(6);
	expect(status?.recordsOut).toBe(2);
});

test("sliding window emits overlapping windows", async () => {
	const source = makeStream("sw-src");
	const sink = makeStream("sw-sink");
	const id = await job({
		source,
		sink,
		timeField: "ts",
		window: {
			kind: "sliding",
			sizeMs: 10_000,
			slideMs: 5000,
			aggs: [{ fn: "count", as: "n" }],
		},
	});
	appendRecords(source, 0, [{ ts: 7000 }, { ts: 12_000 }, { ts: 30_000 }]);
	expect(
		sinkValues(sink).map((row) => [
			Date.parse(row.windowStart as string),
			row.n,
		]),
	).toEqual([
		[0, 1],
		[5000, 2],
		[10_000, 1],
	]);
	await stopJob(id);
});

test("session window merges records within the gap", async () => {
	const source = makeStream("ses-src");
	const sink = makeStream("ses-sink");
	const id = await job({
		source,
		sink,
		timeField: "ts",
		window: {
			kind: "session",
			gapMs: 5000,
			keyBy: "user",
			aggs: [
				{ fn: "count", as: "n" },
				{ fn: "sum", field: "v", as: "sum" },
			],
		},
	});
	appendRecords(source, 0, [
		{ user: "a", v: 1, ts: 1000 },
		{ user: "a", v: 2, ts: 4000 },
		{ user: "a", v: 4, ts: 7000 },
		{ user: "a", v: 8, ts: 30_000 },
		{ user: "b", v: 100, ts: 31_000 },
	]);
	expect(sinkValues(sink)).toEqual([
		{
			user: "a",
			windowStart: new Date(1000).toISOString(),
			windowEnd: new Date(12_000).toISOString(),
			n: 3,
			sum: 7,
		},
	]);
	await stopJob(id);
});

test("offsets are checkpointed and resume after stop and start", async () => {
	const source = makeStream("res-src");
	const sink = makeStream("res-sink");
	const id = await job({
		source,
		sink,
		timeField: "ts",
		window: {
			kind: "tumbling",
			sizeMs: 10_000,
			aggs: [{ fn: "sum", field: "v", as: "sum" }],
		},
	});
	appendRecords(source, 0, [
		{ v: 1, ts: 1000 },
		{ v: 2, ts: 2000 },
	]);
	const stopped = await stopJob(id);
	expect(stopped?.state).toBe("STOPPED");
	expect(stopped?.recordsIn).toBe(2);

	appendRecords(source, 0, [
		{ v: 4, ts: 3000 },
		{ v: 8, ts: 15_000 },
	]);
	expect(sinkValues(sink)).toEqual([]);
	expect(jobStatus(id)?.lag).toBe(2);

	const resumed = await startJob(id);
	expect(resumed?.state).toBe("RUNNING");
	expect(resumed?.lag).toBe(0);
	expect(resumed?.recordsIn).toBe(4);
	expect(sinkValues(sink)).toEqual([
		{
			windowStart: new Date(0).toISOString(),
			windowEnd: new Date(10_000).toISOString(),
			sum: 7,
		},
	]);
	await stopJob(id);
});

test("stream to stream join within a time bound", async () => {
	const left = makeStream("j-left");
	const right = makeStream("j-right");
	const sink = makeStream("j-sink");
	const id = await job({
		source: left,
		sink,
		timeField: "ts",
		join: {
			right,
			leftKey: "order",
			rightKey: "order",
			withinMs: 5000,
			leftPrefix: "o_",
			rightPrefix: "p_",
		},
	});
	appendRecords(left, 0, [
		{ order: 1, ts: 1000 },
		{ order: 2, ts: 2000 },
	]);
	appendRecords(right, 0, [
		{ order: 1, ts: 4000 },
		{ order: 2, ts: 20_000 },
		{ order: 3, ts: 4500 },
	]);
	appendRecords(left, 0, [{ order: 3, ts: 4000 }]);
	expect(sinkValues(sink)).toEqual([
		{ o_order: 1, o_ts: 1000, p_order: 1, p_ts: 4000 },
		{ o_order: 3, o_ts: 4000, p_order: 3, p_ts: 4500 },
	]);
	const status = await stopJob(id);
	expect(status?.recordsIn).toBe(6);
	expect(status?.recordsOut).toBe(2);
});

test("worker routes start, stop and report lag and counts", async () => {
	const source = makeStream("api-src");
	const sink = makeStream("api-sink");
	const call = async (method: string, path: string, payload: unknown = {}) => {
		const url = new URL(`http://localhost/stream-worker/api${path}`);
		const response = await streamWorker.handle({
			req: new Request(url, { method }),
			url,
			path: url.pathname,
			method,
			body: async () => payload,
		});
		return { status: response?.status, data: await response?.json() };
	};
	const id = `api-${suffix}`;
	jobIds.push(id);
	const defined = await call("POST", "/stream-worker/transforms", {
		id,
		source,
		sink,
		ops: [{ type: "filter", field: "ok", op: "eq", value: true }],
	});
	expect(defined.status).toBe(200);
	expect(defined.data.state).toBe("STOPPED");
	appendRecords(source, 0, [{ ok: true }, { ok: false }, { ok: true }]);
	const before = await call("GET", `/stream-worker/transforms/${id}/status`);
	expect(before.data.lag).toBe(3);
	const started = await call("POST", `/stream-worker/transforms/${id}/start`);
	expect(started.data.state).toBe("RUNNING");
	expect(started.data.lag).toBe(0);
	const status = await call("GET", `/stream-worker/transforms/${id}/status`);
	expect(status.data.recordsIn).toBe(3);
	expect(status.data.recordsOut).toBe(2);
	const stopped = await call("POST", `/stream-worker/transforms/${id}/stop`);
	expect(stopped.data.state).toBe("STOPPED");
	const invalid = await call("POST", "/stream-worker/transforms", {
		id: "bad",
		source,
		sink: source,
	});
	expect(invalid.status).toBe(400);
	const missing = await call("POST", "/stream-worker/transforms/nope/start");
	expect(missing.status).toBe(404);
	expect(sinkValues(sink)).toEqual([{ ok: true }, { ok: true }]);
});

test("cleanup", async () => {
	for (const id of jobIds) await removeJob(id);
	for (const view of created) removeStream(view);
});
