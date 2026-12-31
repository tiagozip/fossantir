import { expect, test } from "bun:test";
import { transactions } from "../lib/store";
import {
	appendKeyed,
	appendRecords,
	archiveSegments,
	archivedOffsets,
	compactStream,
	endOffsets,
	flushStreams,
	readRecords,
	registerStream,
	reloadStreams,
	startOffsets,
	sweepStreams,
} from "../lib/streams";

const make = (settings: Record<string, unknown>) => {
	const viewRid = `ri.stream-catalog.main.view.${crypto.randomUUID()}`;
	const datasetRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	registerStream({
		datasetRid,
		branch: "master",
		viewRid,
		createdBy: "test",
		createdAt: new Date().toISOString(),
		isActive: true,
		settings,
	});
	return { viewRid, datasetRid };
};

const readAll = (viewRid: string, partition: number) =>
	readRecords(viewRid, partition, 0, 1_000_000);

test("50k records over 4 partitions keep per-key order, trim into the archive, read back through it and survive a restart", async () => {
	const { viewRid, datasetRid } = make({
		partitions: 4,
		keyField: "k",
		retention: { maxRecords: 5000 },
	});
	const total = 50_000;
	const keys = 400;
	for (let start = 0; start < total; start += 1000) {
		const batch = Array.from({ length: 1000 }, (_, i) => ({
			k: `key-${(start + i) % keys}`,
			seq: start + i,
		}));
		appendKeyed(viewRid, batch);
	}

	const ends = endOffsets(viewRid) as Record<number, number>;
	const starts = startOffsets(viewRid) as Record<number, number>;
	const sum = Object.values(ends).reduce((a, b) => a + b, 0);
	expect(sum).toBe(total);

	const lastSeq = new Map<string, number>();
	const partitionOfKey = new Map<string, number>();
	const violations: string[] = [];
	let seen = 0;
	for (const partition of [0, 1, 2, 3]) {
		expect(ends[partition]).toBeGreaterThan(0);
		expect(ends[partition] - starts[partition]).toBeLessThanOrEqual(5000);
		expect(starts[partition]).toBeGreaterThan(0);
		const records = readAll(viewRid, partition);
		expect(records.length).toBe(ends[partition]);
		records.forEach((record, i) => {
			const key = record.value.k as string;
			const seq = record.value.seq as number;
			if (record.offset !== i) violations.push(`offset ${i}`);
			if (seq <= (lastSeq.get(key) ?? -1)) violations.push(`order ${key}`);
			if ((partitionOfKey.get(key) ?? partition) !== partition)
				violations.push(`partition ${key}`);
			lastSeq.set(key, seq);
			partitionOfKey.set(key, partition);
		});
		seen += records.length;
	}
	expect(violations).toEqual([]);
	expect(seen).toBe(total);
	expect(lastSeq.size).toBe(keys);

	const segments = archiveSegments(viewRid);
	expect(segments.length).toBeGreaterThan(0);
	const committed = transactions.filter(
		(txn) =>
			txn.datasetRid === datasetRid &&
			txn.status === "COMMITTED" &&
			txn.type === "APPEND",
	);
	expect(committed.length).toBe(segments.length);
	const watermark = archivedOffsets(viewRid) as Record<number, number>;
	for (const partition of [0, 1, 2, 3]) {
		expect(watermark[partition]).toBeGreaterThan(0);
		expect(watermark[partition]).toBeLessThanOrEqual(starts[partition]);
	}

	expect(readRecords(viewRid, 0, 10, 5).map((record) => record.offset)).toEqual(
		[10, 11, 12, 13, 14],
	);
	const straddle = readRecords(viewRid, 0, starts[0] - 3, 6);
	expect(straddle.map((record) => record.offset)).toEqual([
		starts[0] - 3,
		starts[0] - 2,
		starts[0] - 1,
		starts[0],
		starts[0] + 1,
		starts[0] + 2,
	]);

	const before = [0, 1, 2, 3].map((partition) => readAll(viewRid, partition));
	await flushStreams();
	await reloadStreams();
	expect(endOffsets(viewRid)).toEqual(ends);
	expect(startOffsets(viewRid)).toEqual(starts);
	expect(archiveSegments(viewRid)).toEqual(segments);
	expect([0, 1, 2, 3].map((partition) => readAll(viewRid, partition))).toEqual(
		before,
	);
	const next = appendRecords(viewRid, 2, [{ k: "after", seq: -1 }]);
	expect(next[0].offset).toBe(ends[2]);
	expect(endOffsets(viewRid)?.[2]).toBe(ends[2] + 1);
}, 120_000);

test("a default stream keeps one partition and trims at 10000 records with archive reads", () => {
	const { viewRid } = make({});
	appendRecords(
		viewRid,
		0,
		Array.from({ length: 10_050 }, (_, i) => ({ n: i })),
	);
	expect(startOffsets(viewRid)).toEqual({ 0: 50 });
	expect(endOffsets(viewRid)).toEqual({ 0: 10_050 });
	expect(readRecords(viewRid, 0, 0, 3).map((r) => r.offset)).toEqual([0, 1, 2]);
	expect(readRecords(viewRid, 1, 0, 3)).toEqual([]);
});

test("key hashing is stable and sends the same key to the same partition", () => {
	const { viewRid } = make({ partitions: 3, keyField: "id" });
	const first = appendKeyed(viewRid, [{ id: "a" }, { id: "b" }, { id: "a" }]);
	const second = appendKeyed(viewRid, [{ id: "a" }]);
	const a = first.filter((record) => record.value.id === "a");
	expect(new Set(a.map((record) => record.partition)).size).toBe(1);
	expect(second[0].partition).toBe(a[0].partition);
	expect(appendKeyed(viewRid, [{ id: "z" }], 1)[0].partition).toBe(1);
});

test("size and time retention trim the head and archive it", async () => {
	const { viewRid } = make({ retention: { maxBytes: 200 } });
	appendRecords(
		viewRid,
		0,
		Array.from({ length: 50 }, (_, i) => ({ n: i, pad: "x".repeat(20) })),
	);
	expect((startOffsets(viewRid) as Record<number, number>)[0]).toBeGreaterThan(
		0,
	);
	expect(readRecords(viewRid, 0, 0, 100).length).toBe(50);

	const timed = make({ retention: { maxAgeMs: 60_000 } });
	appendRecords(timed.viewRid, 0, [{ n: 1 }, { n: 2 }]);
	await sweepStreams(Date.now());
	expect(startOffsets(timed.viewRid)).toEqual({ 0: 0 });
	await sweepStreams(Date.now() + 120_000);
	expect(startOffsets(timed.viewRid)).toEqual({ 0: 2 });
	expect(archiveSegments(timed.viewRid).length).toBe(1);
	expect(readRecords(timed.viewRid, 0, 0, 10).map((r) => r.value.n)).toEqual([
		1, 2,
	]);
});

test("compaction keeps the latest record per key and preserves offsets across a restart", async () => {
	const { viewRid } = make({ keyField: "id", compaction: { enabled: true } });
	appendRecords(viewRid, 0, [
		{ id: "a", v: 1 },
		{ id: "b", v: 1 },
		{ id: "a", v: 2 },
		{ v: "nokey" },
		{ id: "b", v: 2 },
		{ id: "a", v: 3 },
	]);
	expect(compactStream(viewRid)).toBe(3);
	const records = readRecords(viewRid, 0, 0, 100);
	expect(records.map((record) => [record.offset, record.value.v])).toEqual([
		[3, "nokey"],
		[4, 2],
		[5, 3],
	]);
	expect(readRecords(viewRid, 0, 4, 100).map((r) => r.offset)).toEqual([4, 5]);
	expect(endOffsets(viewRid)).toEqual({ 0: 6 });

	await flushStreams();
	await reloadStreams();
	expect(readRecords(viewRid, 0, 0, 100)).toEqual(records);
	expect(endOffsets(viewRid)).toEqual({ 0: 6 });
	expect(appendRecords(viewRid, 0, [{ id: "a", v: 4 }])[0].offset).toBe(6);
});
