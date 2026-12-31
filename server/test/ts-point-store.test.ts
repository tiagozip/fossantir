import { expect, test } from "bun:test";
import { migrate } from "../db";
import {
	deleteRange,
	downsample,
	firstPoint,
	getPoints,
	lastPoint,
	putPoints,
} from "../lib/ts-points";
import svc from "../services/time-series-points";

await migrate();

const tag = crypto.randomUUID();
const base = "/time-series-catalog/api/points/v1";

const call = async (
	method: string,
	path: string,
	body?: unknown,
	headers: Record<string, string> = {},
	raw?: string,
) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, headers, body: raw });
	const response = await svc.handle({
		req,
		url,
		path: url.pathname,
		method,
		body: async () => body,
	});
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("bulk insert of 100k points is fast and readable", async () => {
	const id = `bulk-${tag}`;
	const points = Array.from({ length: 100000 }, (_, i) => ({
		t: i * 1000,
		v: i % 100,
	}));
	const durations: number[] = [];
	for (let attempt = 0; attempt < 3; attempt++) {
		const started = performance.now();
		expect(await putPoints(attempt === 0 ? id : `${id}-${attempt}`, points)).toBe(100000);
		durations.push(performance.now() - started);
		if (attempt > 0) await deleteRange(`${id}-${attempt}`, 0, 100000 * 1000);
		if (durations[attempt] < 5000) break;
	}
	expect(Math.min(...durations)).toBeLessThan(5000);
	expect((await getPoints(id, 0, 100000 * 1000)).length).toBe(100000);
	await deleteRange(id, 0, 100000 * 1000);
});

test("range is half open, ascending and limited", async () => {
	const id = `range-${tag}`;
	await putPoints(id, [
		{ t: 30, v: 3 },
		{ t: 10, v: 1 },
		{ t: 20, v: 2 },
		{ t: 40, v: 4 },
	]);
	expect(await getPoints(id, 10, 40)).toEqual([
		{ t: 10, v: 1 },
		{ t: 20, v: 2 },
		{ t: 30, v: 3 },
	]);
	expect(await getPoints(id, 10, 40, 2)).toEqual([
		{ t: 10, v: 1 },
		{ t: 20, v: 2 },
	]);
	expect(await getPoints(id, 41, 99)).toEqual([]);
	expect(await firstPoint(id)).toEqual({ t: 10, v: 1 });
	expect(await lastPoint(id)).toEqual({ t: 40, v: 4 });
	expect(await firstPoint(`none-${tag}`)).toBeUndefined();
	expect(await lastPoint(`none-${tag}`)).toBeUndefined();
});

test("upsert overwrites, switches value type and keeps strings", async () => {
	const id = `upsert-${tag}`;
	await putPoints(id, [
		{ t: 1, v: 1 },
		{ t: 2, v: "open" },
	]);
	await putPoints(id, [
		{ t: 1, v: "now text" },
		{ t: 2, v: 9.5 },
		{ t: 2, v: 7.5 },
	]);
	expect(await getPoints(id, 0, 10)).toEqual([
		{ t: 1, v: "now text" },
		{ t: 2, v: 7.5 },
	]);
	expect(putPoints(id, [{ t: 3, v: Number.NaN }])).rejects.toThrow();
});

test("downsample returns per bucket aggregates", async () => {
	const id = `down-${tag}`;
	await putPoints(id, [
		{ t: 0, v: 5 },
		{ t: 4, v: 1 },
		{ t: 9, v: 3 },
		{ t: 20, v: 8 },
	]);
	expect(await downsample(id, 0, 30, 10, ["min", "max", "avg", "count", "first", "last"])).toEqual([
		{ t: 0, min: 1, max: 5, avg: 3, count: 3, first: 5, last: 3 },
		{ t: 20, min: 8, max: 8, avg: 8, count: 1, first: 8, last: 8 },
	]);
	expect(await downsample(id, 0, 30, 10, ["count"])).toEqual([
		{ t: 0, count: 3 },
		{ t: 20, count: 1 },
	]);
	expect(await downsample(id, 5, 30, 10, ["first"])).toEqual([
		{ t: 5, first: 3 },
		{ t: 15, first: 8 },
	]);
});

test("deleteRange removes only the half open range", async () => {
	const id = `del-${tag}`;
	await putPoints(id, [
		{ t: 1, v: 1 },
		{ t: 2, v: 2 },
		{ t: 3, v: 3 },
	]);
	expect(await deleteRange(id, 1, 3)).toBe(2);
	expect(await getPoints(id, 0, 10)).toEqual([{ t: 3, v: 3 }]);
});

test("http routes put, query, downsample, first, last and delete", async () => {
	const id = `http-${tag}`;
	const put = await call("POST", `${base}/put/${id}`, {
		points: [
			{ t: 100, v: 1 },
			{ t: 150, v: 3 },
			{ t: 210, v: "x" },
		],
	});
	expect(await put.json()).toEqual({ written: 3 });

	const nd = await call(
		"POST",
		`${base}/put/${id}`,
		undefined,
		{ "content-type": "application/x-ndjson" },
		'{"t":300,"v":5}\n{"t":310,"v":7}\n',
	);
	expect(await nd.json()).toEqual({ written: 2 });

	const bad = await call("POST", `${base}/put/${id}`, { points: [{ t: "a" }] });
	expect(bad.status).toBe(400);

	const query = await call("GET", `${base}/query/${id}?from=100&to=300`);
	expect(((await query.json()) as { points: unknown[] }).points).toEqual([
		{ t: 100, v: 1 },
		{ t: 150, v: 3 },
		{ t: 210, v: "x" },
	]);

	const down = await call(
		"GET",
		`${base}/downsample/${id}?from=100&to=200&bucketMs=100&aggs=avg,count`,
	);
	expect(await down.json()).toEqual({ buckets: [{ t: 100, avg: 2, count: 2 }] });

	expect(await (await call("GET", `${base}/first/${id}`)).json()).toEqual({
		point: { t: 100, v: 1 },
	});
	expect(await (await call("GET", `${base}/last/${id}`)).json()).toEqual({
		point: { t: 310, v: 7 },
	});

	const del = await call("DELETE", `${base}/delete/${id}?from=0&to=250`);
	expect(await del.json()).toEqual({ deleted: 3 });
	expect(await (await call("GET", `${base}/first/${id}`)).json()).toEqual({
		point: { t: 300, v: 5 },
	});
});

test("put registers the series in the quiver catalog search", async () => {
	const { quiverSeries } = await import("../services/time-series-catalog");
	const id = `synced-${tag}`;
	const put = await call("POST", `${base}/put/${id}`, [{ t: 1, v: 2 }]);
	expect(put.status).toBe(200);
	await call("POST", `${base}/put/${id}`, [{ t: 2, v: 3 }]);
	const url = new URL("http://localhost/quiver/api/series/v1/search");
	const response = await quiverSeries.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => ({ searchText: id }),
	});
	const { results } = await (response as Response).json();
	expect(results.length).toBe(1);
	expect(results[0]).toMatchObject({
		seriesIdentifier: id,
		name: id,
		node: { type: "raw", raw: { seriesId: id } },
	});
	await deleteRange(id, 0, 10);
});
