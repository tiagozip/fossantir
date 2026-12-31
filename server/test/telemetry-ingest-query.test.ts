import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import {
	appendSamples,
	type Rings,
	RETENTION_MS,
	RING_CAPACITY,
	type Sample,
	ringSamples,
} from "../lib/telemetry-metrics";
import telemetryService, { recordRequest } from "../services/foundry-telemetry-service";

const base = "/foundry-telemetry-service/api";
const rid = "ri.compass.main.folder.home";
const T0 = 1_700_000_000_000;

type Tag = { key: string; value: string };
type Point = { timestamp: number; value: number | string };
type Item = { id: { name: string; tags: Tag[] }; values: Point[] };
type Result = { tags: Tag[]; values: Point[] };
type Body = {
	metricSeries: Item[];
	results: Result[];
	matchingSeriesIds: { name: string; tags: Tag[] }[];
};

const request = async (path: string, body?: unknown) => {
	const req = new Request(`http://localhost${base}${path}`, {
		method: "POST",
		body: body ? JSON.stringify(body) : undefined,
	});
	return telemetryService.handle({
		req,
		url: new URL(req.url),
		path: `${base}${path}`,
		method: "POST",
		body: async () => body ?? {},
	});
};

const gauge = (metric: string, update: number, tags: Record<string, string> = {}) => ({
	metric,
	tags,
	update: { type: "gauge", gauge: { update } },
});
const counter = (metric: string, update: number, tags: Record<string, string> = {}) => ({
	metric,
	tags,
	update: { type: "counter", counter: { update } },
});
const histogram = (metric: string, update: number, buckets: number[]) => ({
	metric,
	tags: {},
	update: { type: "histogram", histogram: { update, buckets } },
});

let session = "";

beforeEach(() => {
	session = crypto.randomUUID();
});

afterEach(() => setSystemTime());

const write = async (at: number, metrics: unknown[]) => {
	setSystemTime(new Date(at));
	const res = await request(`/remote-metric-registry/sessions/${session}/metrics/write`, {
		sessionTags: [],
		metrics,
	});
	expect(res?.status).toBe(204);
};

const scoped = (action: string) => `/containers/${rid}/sessions/${session}/metrics/${action}`;

const call = async (action: string, body: unknown) => {
	const res = await request(scoped(action), body);
	return { status: res?.status, body: (await res?.json()) as Body };
};

const values = (items: { values: Point[] }) => items.values.map((point) => point.value);

const sample = (timestamp: number, value = 1): Sample => ({
	timestamp,
	name: "unit.metric",
	tags: { host: "a" },
	sessionTags: {},
	kind: "gauge",
	value,
});

describe("telemetry rings", () => {
	test("keeps only the newest samples per series", () => {
		const rings: Rings = {};
		for (let index = 0; index < RING_CAPACITY + 76; index += 1) {
			appendSamples(rings, [sample(T0 + index)], T0 + index);
		}
		const kept = ringSamples(rings);
		expect(kept).toHaveLength(RING_CAPACITY);
		expect(kept[0].timestamp).toBe(T0 + 76);
		expect(kept[kept.length - 1].timestamp).toBe(T0 + RING_CAPACITY + 75);
	});

	test("evicts samples older than the retention window on write", () => {
		const rings: Rings = {};
		appendSamples(rings, [sample(T0)], T0);
		appendSamples(rings, [sample(T0 + RETENTION_MS, 2)], T0 + RETENTION_MS);
		expect(ringSamples(rings).map((item) => item.value)).toEqual([1, 2]);
		appendSamples(rings, [sample(T0 + RETENTION_MS + 1, 3)], T0 + RETENTION_MS + 1);
		expect(ringSamples(rings).map((item) => item.value)).toEqual([2, 3]);
	});

	test("rings are separate per series", () => {
		const rings: Rings = {};
		for (let index = 0; index < RING_CAPACITY + 5; index += 1) {
			appendSamples(
				rings,
				[sample(T0 + index), { ...sample(T0 + index), tags: { host: "b" } }],
				T0 + index,
			);
		}
		expect(ringSamples(rings)).toHaveLength(2 * RING_CAPACITY);
	});
});

describe("telemetry ingest and query", () => {
	test("rate over a counter window", async () => {
		await write(T0 + 1000, [counter("ingest.hits", 4)]);
		await write(T0 + 11000, [counter("ingest.hits", 11)]);
		await write(T0 + 21000, [counter("ingest.hits", 5)]);
		const res = await call("expression", {
			fromInclusive: T0,
			toExclusive: T0 + 30000,
			stepSize: 10000,
			queryExpression: {
				type: "function",
				function: {
					functionType: { type: "rate", rate: { window: 10000 } },
					subQuery: { type: "series", series: { metricName: "ingest.hits", tags: [] } },
				},
			},
		});
		expect(res.status).toBe(200);
		expect(res.body.results[0].values).toEqual([
			{ timestamp: T0, value: 4 },
			{ timestamp: T0 + 10000, value: 11 },
			{ timestamp: T0 + 20000, value: 5 },
		]);
	});

	test("step bucketing keeps the last value of each bucket", async () => {
		await write(T0 + 1000, [gauge("ingest.depth", 1)]);
		await write(T0 + 4000, [gauge("ingest.depth", 3)]);
		await write(T0 + 12000, [gauge("ingest.depth", 7)]);
		await write(T0 + 25000, [gauge("ingest.depth", 9)]);
		const res = await call("expression", {
			fromInclusive: T0,
			toExclusive: T0 + 30000,
			stepSize: 10000,
			queryExpression: { type: "series", series: { metricName: "ingest.depth", tags: [] } },
		});
		expect(res.body.results[0].values).toEqual([
			{ timestamp: T0, value: 3 },
			{ timestamp: T0 + 10000, value: 7 },
			{ timestamp: T0 + 20000, value: 9 },
		]);
	});

	test("group by tag with sum and percentile aggregations", async () => {
		await write(T0 + 1000, [
			gauge("ingest.latency", 10, { region: "eu", host: "a" }),
			gauge("ingest.latency", 20, { region: "eu", host: "b" }),
			gauge("ingest.latency", 30, { region: "us", host: "c" }),
			gauge("ingest.latency", 40, { region: "us", host: "d" }),
		]);
		const series = { type: "series", series: { metricName: "ingest.latency", tags: [] } };
		const aggregate = (aggregationType: string, groupBy: string[]) =>
			call("expression", {
				fromInclusive: T0,
				toExclusive: T0 + 10000,
				stepSize: 10000,
				queryExpression: {
					type: "aggregation",
					aggregation: { aggregationType, groupBy, subQuery: series },
				},
			});

		const grouped = await aggregate("SUM", ["region"]);
		const byRegion = Object.fromEntries(
			grouped.body.results.map((item) => [item.tags[0].value, values(item)]),
		);
		expect(byRegion).toEqual({ eu: [30], us: [70] });

		expect(values((await aggregate("p50", [])).body.results[0])).toEqual([20]);
		expect(values((await aggregate("P75", [])).body.results[0])).toEqual([30]);
		expect(values((await aggregate("P95", [])).body.results[0])).toEqual([40]);
		expect(values((await aggregate("P99", [])).body.results[0])).toEqual([40]);
		expect(values((await aggregate("MAX", [])).body.results[0])).toEqual([40]);
		expect(values((await aggregate("AVG", [])).body.results[0])).toEqual([25]);
	});

	test("rate aggregation reports the per second change of the summed series", async () => {
		await write(T0 + 1000, [counter("ingest.bytes", 100, { host: "a" })]);
		await write(T0 + 11000, [counter("ingest.bytes", 250, { host: "a" })]);
		const res = await call("expression", {
			fromInclusive: T0,
			toExclusive: T0 + 20000,
			stepSize: 10000,
			queryExpression: {
				type: "aggregation",
				aggregation: {
					aggregationType: "RATE",
					groupBy: [],
					subQuery: { type: "series", series: { metricName: "ingest.bytes", tags: [] } },
				},
			},
		});
		expect(res.body.results[0].values).toEqual([{ timestamp: T0 + 10000, value: 25 }]);
	});

	test("histogram buckets are cumulative per le bound", async () => {
		await write(T0 + 1000, [histogram("ingest.hist", 5, [10, 100])]);
		await write(T0 + 2000, [histogram("ingest.hist", 50, [10, 100])]);
		await write(T0 + 3000, [histogram("ingest.hist", 500, [10, 100])]);
		const read = await call("read", { fromInclusive: T0, toExclusive: T0 + 10000 });
		const bucket = (le: string) =>
			read.body.metricSeries.find(
				(item) =>
					item.id.name === "ingest.hist.bucket" &&
					item.id.tags.some((tag) => tag.key === "le" && tag.value === le),
			);
		expect(values(bucket("10"))).toEqual([1, 1, 1]);
		expect(values(bucket("100"))).toEqual([1, 2, 2]);
		expect(values(bucket("+Inf"))).toEqual([1, 2, 3]);
		expect(values(read.body.metricSeries.find((item) => item.id.name === "ingest.hist.p50") as Item)).toEqual([5, 5, 50]);
	});

	test("search returns derived percentile series", async () => {
		await write(T0 + 1000, [
			{ metric: "ingest.timer", tags: {}, update: { type: "timer", timer: { update: 7 } } },
		]);
		const res = await call("search", {
			query: { filter: { type: "name", name: "ingest.timer.p99" } },
			fromInclusive: T0,
			toExclusive: T0 + 10000,
		});
		expect(res.body.matchingSeriesIds).toEqual([{ name: "ingest.timer.p99", tags: [] }]);
	});
});

describe("server request metrics", () => {
	test("recordRequest feeds counts and latency buckets for a service prefix", async () => {
		const service = `svc-${crypto.randomUUID()}`;
		setSystemTime(new Date(T0 + 1000));
		recordRequest(service, 4, 200);
		setSystemTime(new Date(T0 + 2000));
		recordRequest(service, 30, 200);
		setSystemTime(new Date(T0 + 3000));
		recordRequest(service, 800, 500);
		setSystemTime(new Date(T0 + 4000));

		const counts = await request("/owning-rid/fossantir-server/metrics/expression", {
			fromInclusive: T0,
			toExclusive: T0 + 10000,
			stepSize: 10000,
			queryExpression: {
				type: "aggregation",
				aggregation: {
					aggregationType: "SUM",
					groupBy: ["status"],
					subQuery: {
						type: "series",
						series: {
							metricName: "fossantir.requests",
							tags: [{ key: "service", value: service }],
						},
					},
				},
			},
		});
		const countBody = (await counts?.json()) as Body;
		const byStatus = Object.fromEntries(
			countBody.results.map((item) => [item.tags[0].value, values(item)]),
		);
		expect(byStatus).toEqual({ "200": [2], "500": [1] });

		const buckets = await request("/owning-rid/fossantir-server/metrics/expression", {
			fromInclusive: T0,
			toExclusive: T0 + 10000,
			stepSize: 1000,
			queryExpression: {
				type: "series",
				series: {
					metricName: "fossantir.request.duration.bucket",
					tags: [
						{ key: "service", value: service },
						{ key: "le", value: "100" },
					],
				},
			},
		});
		const bucketBody = (await buckets?.json()) as Body;
		expect(values(bucketBody.results[0])).toEqual([1, 2, 2]);
	});
});
