import { afterAll, expect, test } from "bun:test";
import { fileRecords } from "../lib/dataset-records";
import { type ObjectEdit, onObjectEdit } from "../lib/object-changes";
import {
	defineMaterialization,
	flushMaterialization,
	materializationStatus,
	removeMaterialization,
	startMaterialization,
	stopMaterialization,
} from "../lib/stream-materialize";
import {
	defineJob,
	removeJob,
	startJob,
	stopJob,
} from "../lib/stream-transforms";
import {
	appendKeyed,
	appendRecords,
	readRecords,
	registerStream,
	removeStream,
} from "../lib/streams";
import streamWorker from "../services/foundry-stream-worker";

const suffix = crypto.randomUUID().slice(0, 8);
const views: string[] = [];
const jobs: string[] = [];
const mats: string[] = [];

const makeStream = (name: string, settings: Record<string, unknown> = {}) => {
	const viewRid = `ri.foundry.main.view.${name}-${suffix}`;
	const datasetRid = `ri.foundry.main.dataset.${name}-${suffix}`;
	registerStream({
		datasetRid,
		branch: "master",
		viewRid,
		createdBy: "test",
		createdAt: new Date().toISOString(),
		isActive: true,
		settings,
	});
	views.push(viewRid);
	return { viewRid, datasetRid };
};

const mat = async (spec: Record<string, unknown>) => {
	const id = `mat-${mats.length}-${suffix}`;
	mats.push(id);
	await defineMaterialization({ ...spec, id });
	await startMaterialization(id);
	return id;
};

afterAll(async () => {
	for (const id of mats) await removeMaterialization(id);
	for (const id of jobs) await removeJob(id);
	for (const view of views) removeStream(view);
});

test("40k keyed records over 4 partitions all reach a tumbling window and a dataset", async () => {
	const source = makeStream("tp-src", { partitions: 4, keyField: "user" });
	const sink = makeStream("tp-sink");
	const out = makeStream("tp-out");
	const id = `tp-${suffix}`;
	jobs.push(id);
	await defineJob({
		id,
		source: source.viewRid,
		sink: sink.viewRid,
		timeField: "ts",
		latenessMs: 60_000,
		window: {
			kind: "tumbling",
			sizeMs: 1000,
			keyBy: "user",
			aggs: [
				{ fn: "count", as: "n" },
				{ fn: "sum", field: "amt", as: "sum" },
			],
		},
	});
	await startJob(id);
	const matId = await mat({
		source: sink.viewRid,
		datasetRid: out.datasetRid,
		mode: "append",
		batchRecords: 100_000,
	});
	const total = 40_000;
	const started = performance.now();
	for (let start = 0; start < total; start += 2000)
		appendKeyed(
			source.viewRid,
			Array.from({ length: 2000 }, (_, i) => ({
				user: `u${(start + i) % 50}`,
				amt: 1,
				ts: 1_700_000_000_000 + Math.floor((start + i) / 50) * 10,
			})),
		);
	appendKeyed(source.viewRid, [
		{ user: "u0", amt: 0, ts: 1_800_000_000_000 },
	]);
	const elapsed = performance.now() - started;
	console.log(
		`[stream-materialize] ${total} records windowed in ${elapsed.toFixed(0)}ms, ${Math.round(total / (elapsed / 1000))} rec/s`,
	);
	expect(elapsed).toBeLessThan(30_000);
	const status = await stopJob(id);
	expect(status?.recordsIn).toBe(total + 1);
	expect(status?.lateDropped).toBe(0);
	const windows = readRecords(sink.viewRid, 0, 0, 1_000_000).map(
		(record) => record.value as { n: number; sum: number },
	);
	expect(windows.reduce((sum, row) => sum + row.n, 0)).toBe(total);
	await flushMaterialization(matId);
	const rows = fileRecords(out.datasetRid);
	expect(rows.length).toBe(windows.length);
	expect(rows.reduce((sum, row) => sum + Number(row.n), 0)).toBe(total);
	expect(Object.keys(rows[0])).toEqual(["user", "windowStart", "windowEnd", "n", "sum"]);
});

test("append mode batches records into committed append transactions", async () => {
	const source = makeStream("ap-src");
	const out = makeStream("ap-out");
	const id = await mat({
		source: source.viewRid,
		datasetRid: out.datasetRid,
		mode: "append",
		batchRecords: 3,
		flushMs: 10_000,
	});
	appendRecords(source.viewRid, 0, [
		{ id: 1, tags: ["a"] },
		{ id: 2, extra: "x" },
		{ id: 3 },
	]);
	appendRecords(source.viewRid, 0, [{ id: 4 }]);
	let status = await materializationStatus(id);
	expect(status?.transactions).toBe(1);
	expect(status?.pending).toBe(1);
	expect(fileRecords(out.datasetRid)).toEqual([
		{ id: "1", tags: '["a"]', extra: "" },
		{ id: "2", tags: "", extra: "x" },
		{ id: "3", tags: "", extra: "" },
	]);
	status = await stopMaterialization(id);
	expect(status?.transactions).toBe(2);
	expect(status?.rowsWritten).toBe(4);
	expect(status?.lag).toBe(0);
	expect(fileRecords(out.datasetRid).map((row) => row.id)).toEqual([
		"1",
		"2",
		"3",
		"4",
	]);
	appendRecords(source.viewRid, 0, [{ id: 5 }]);
	expect((await materializationStatus(id))?.lag).toBe(1);
	await startMaterialization(id);
	status = await stopMaterialization(id);
	expect(status?.recordsIn).toBe(5);
	expect(fileRecords(out.datasetRid).map((row) => row.id)).toEqual([
		"1",
		"2",
		"3",
		"4",
		"5",
	]);
});

test("upsert mode keeps one snapshot of the latest row per key and emits live object edits", async () => {
	const source = makeStream("up-src");
	const out = makeStream("up-out");
	const typeId = `sensor-${suffix}`;
	const edits: ObjectEdit[] = [];
	const off = onObjectEdit((edit) => {
		if (edit.typeId === typeId) edits.push(edit);
	});
	const id = await mat({
		source: source.viewRid,
		datasetRid: out.datasetRid,
		mode: "upsert",
		keyField: "sensor",
		deleteField: "_deleted",
		objectTypeId: typeId,
		flushMs: 10_000,
	});
	appendRecords(source.viewRid, 0, [
		{ sensor: "s1", temp: 20 },
		{ sensor: "s2", temp: 30 },
		{ sensor: "s1", temp: 21 },
	]);
	await flushMaterialization(id);
	expect(fileRecords(out.datasetRid)).toEqual([
		{ sensor: "s1", temp: "21" },
		{ sensor: "s2", temp: "30" },
	]);
	appendRecords(source.viewRid, 0, [
		{ sensor: "s1", temp: 22 },
		{ sensor: "s2", _deleted: true },
		{ sensor: "s3", temp: 5 },
	]);
	await flushMaterialization(id);
	await new Promise((resolve) => setTimeout(resolve, 20));
	off();
	expect(fileRecords(out.datasetRid)).toEqual([
		{ sensor: "s1", temp: "22" },
		{ sensor: "s3", temp: "5" },
	]);
	expect(
		edits.map((edit) => [edit.kind, edit.primaryKey, edit.after?.temp ?? null]),
	).toEqual([
		["create", "s1", "21"],
		["create", "s2", "30"],
		["modify", "s1", "22"],
		["delete", "s2", null],
		["create", "s3", "5"],
	]);
	expect(edits[2].before?.temp).toBe("21");
	expect(edits[0].objectRid).toBe(
		`ri.phonograph2-objects.main.object.${typeId}.s1`,
	);
	await stopMaterialization(id);
	appendRecords(source.viewRid, 0, [{ sensor: "s3", temp: 6 }]);
	await startMaterialization(id);
	const status = await stopMaterialization(id);
	expect(status?.rows).toBe(2);
	expect(fileRecords(out.datasetRid)).toEqual([
		{ sensor: "s1", temp: "22" },
		{ sensor: "s3", temp: "6" },
	]);
});

test("worker routes define, start, report and reject materializations", async () => {
	const source = makeStream("api-src");
	const out = makeStream("api-out");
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
	mats.push(id);
	const defined = await call("POST", "/stream-worker/materializations", {
		id,
		source: source.viewRid,
		datasetRid: out.datasetRid,
		mode: "append",
	});
	expect(defined.status).toBe(200);
	expect(defined.data.state).toBe("STOPPED");
	appendRecords(source.viewRid, 0, [{ a: 1 }, { a: 2 }]);
	expect(
		(await call("GET", `/stream-worker/materializations/${id}/status`)).data
			.lag,
	).toBe(2);
	const started = await call(
		"POST",
		`/stream-worker/materializations/${id}/start`,
	);
	expect(started.data.state).toBe("RUNNING");
	const stopped = await call("POST", `/stream-worker/materializations/${id}/stop`);
	expect(stopped.data.rowsWritten).toBe(2);
	const list = await call("GET", "/stream-worker/materializations");
	expect(list.data.values.some((item: { id: string }) => item.id === id)).toBe(
		true,
	);
	const invalid = await call("POST", "/stream-worker/materializations", {
		id: "bad",
		source: source.viewRid,
		datasetRid: out.datasetRid,
		mode: "upsert",
	});
	expect(invalid.status).toBe(400);
	expect(invalid.data.parameters?.message ?? JSON.stringify(invalid.data)).toContain(
		"keyField",
	);
	const missing = await call(
		"POST",
		"/stream-worker/materializations/nope/start",
	);
	expect(missing.status).toBe(404);
	expect(fileRecords(out.datasetRid)).toEqual([{ a: "1" }, { a: "2" }]);
});
