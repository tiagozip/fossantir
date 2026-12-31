import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import telemetryService from "../services/foundry-telemetry-service";

describe("foundry-telemetry-service", () => {
	const request = async (method: string, path: string, body?: unknown) => {
		const req = new Request(`http://localhost${path}`, {
			method,
			body: body ? JSON.stringify(body) : undefined,
		});
		return telemetryService.handle({
			req,
			url: new URL(req.url),
			path,
			method,
			body: async () => body ?? {},
		});
	};

	test("reports a log retention window for execution logs", async () => {
		const res = await request(
			"POST",
			"/foundry-telemetry-service/api/execution-history-query/logs/retention/execution/load",
			{ traceOwningRid: "ri.workflow-builder.main.workflow.x" },
		);
		const body = await res?.json();
		expect(body.traceLogRetentionMetadata.currentLogRetentionDuration).toBe(
			30 * 24 * 3600_000,
		);
		expect(body.serviceLogRetentionMetadata.minLogTime).toBeString();
	});

	test("reports a log retention window for metric logs", async () => {
		const res = await request(
			"POST",
			"/foundry-telemetry-service/api/execution-history-query/logs/retention/metric/load",
			{ producingRid: "ri.workflow-builder.main.workflow.x" },
		);
		const body = await res?.json();
		expect(body.metricLogRetentionMetadata.currentLogRetentionDuration).toBe(
			30 * 24 * 3600_000,
		);
		expect(body.metricLogRetentionMetadata.maxLogTime).toBeString();
	});

	test("writes and reads metrics", async () => {
		let res = await request(
			"POST",
			"/foundry-telemetry-service/api/remote-metric-registry/owningRid/ri.compass.main.folder.home/metrics/write",
			{
				metrics: [
					{
						metric: "test.metric",
						tags: { env: "test" },
						update: { type: "gauge", gauge: { update: 42 } },
					},
				],
			},
		);
		expect(res?.status).toBe(204);

		res = await request(
			"POST",
			"/foundry-telemetry-service/api/owning-rid/ri.compass.main.folder.home/metrics/read",
			{},
		);
		expect(res?.status).toBe(200);
		let json = await res?.json();
		expect(json.metricSeries).toHaveLength(1);
		expect(json.metricSeries[0].values[0].value).toBe(42);

		res = await request(
			"POST",
			"/foundry-telemetry-service/api/owning-rid/ri.compass.main.folder.home/metrics/aggregated",
			{},
		);
		expect(res?.status).toBe(200);
		json = await res?.json();
		expect(json.metricSeries).toHaveLength(1);
		expect(json.metricSeries[0].values[0].value).toBe(42);

		res = await request(
			"POST",
			"/foundry-telemetry-service/api/owning-rid/ri.compass.main.folder.home/metrics/expression",
			{
				queryExpression: {
					type: "series",
					series: { metricName: "test.metric" },
				},
			},
		);
		expect(res?.status).toBe(200);
		json = await res?.json();
		expect(json.results).toHaveLength(1);

		res = await request(
			"POST",
			"/foundry-telemetry-service/api/owning-rid/ri.compass.main.folder.home/metrics/expression",
			{ queryExpression: { type: "math", math: {} } },
		);
		expect(res?.status).toBe(400);

		res = await request(
			"POST",
			"/foundry-telemetry-service/api/execution-history-query/logs/metrics/expression",
			{},
		);
		expect(res?.status).toBe(200);
		json = await res?.json();
		expect(json.results).toEqual([]);

		res = await request(
			"POST",
			"/foundry-telemetry-service/api/owning-rid/metrics/expression/bulk",
			{},
		);
		expect(res?.status).toBe(200);
		json = await res?.json();
		expect(json.results).toEqual({});
	});

	const owner = "ri.compass.main.folder.home";
	const base = "/foundry-telemetry-service/api";
	const T0 = 1_700_000_000_000;

	afterEach(() => setSystemTime());

	const write = async (
		rid: string,
		at: number,
		metrics: unknown[],
		sessionTags?: unknown[],
	) => {
		setSystemTime(new Date(at));
		const res = await request(
			"POST",
			`${base}/remote-metric-registry/owningRid/${rid}/metrics/write`,
			{ sessionTags: sessionTags ?? [], metrics },
		);
		expect(res?.status).toBe(204);
	};
	const call = async (path: string, body: unknown) => {
		const res = await request("POST", `${base}${path}`, body);
		return { status: res?.status, body: await res?.json() };
	};
	const counter = (metric: string, update: number, tags = {}) => ({
		metric,
		tags,
		update: { type: "counter", counter: { update } },
	});
	const timer = (metric: string, update: number, tags = {}) => ({
		metric,
		tags,
		update: { type: "timer", timer: { update } },
	});

	test("aggregated buckets series by step size", async () => {
		const rid = "ri.compass.main.folder.home";
		await write(rid, T0 + 1000, [
			{ metric: "bucket.gauge", tags: {}, update: { type: "gauge", gauge: { update: 1 } } },
		]);
		await write(rid, T0 + 9000, [
			{ metric: "bucket.gauge", tags: {}, update: { type: "gauge", gauge: { update: 5 } } },
		]);
		await write(rid, T0 + 12000, [
			{ metric: "bucket.gauge", tags: {}, update: { type: "gauge", gauge: { update: 7 } } },
		]);
		const res = await call(`/containers/${rid}/metrics/aggregated`, {
			sessionTags: [],
			fromInclusive: T0,
			toExclusive: T0 + 20000,
			stepSize: 10000,
			queryExpression: {
				type: "series",
				series: { metricName: "bucket.gauge", tags: [] },
			},
		});
		expect(res.status).toBe(200);
		expect(res.body.metricSeries).toHaveLength(1);
		expect(res.body.metricSeries[0].id).toEqual({ name: "bucket.gauge", tags: [] });
		expect(res.body.metricSeries[0].values).toEqual([
			{ timestamp: T0, value: 5 },
			{ timestamp: T0 + 10000, value: 7 },
		]);
	});

	test("expression evaluates function, aggregation and binary operations", async () => {
		const rid = "ri.compass.main.folder.home";
		await write(rid, T0 + 1000, [
			counter("expr.requests", 10, { host: "a" }),
			counter("expr.requests", 100, { host: "b" }),
		]);
		await write(rid, T0 + 11000, [
			counter("expr.requests", 5, { host: "a" }),
			counter("expr.requests", 50, { host: "b" }),
		]);
		const series = {
			type: "series",
			series: { metricName: "expr.requests", tags: [] },
		};
		const evaluate = (queryExpression: unknown) =>
			call(`/owning-rid/${rid}/metrics/expression`, {
				sessionTags: [],
				fromInclusive: T0,
				toExclusive: T0 + 20000,
				stepSize: 10000,
				queryExpression,
			});

		let res = await evaluate({
			type: "aggregation",
			aggregation: { aggregationType: "SUM", groupBy: [], subQuery: series },
		});
		expect(res.status).toBe(200);
		expect(res.body.results).toHaveLength(1);
		expect(res.body.results[0].tags).toEqual([]);
		expect(res.body.results[0].values).toEqual([
			{ timestamp: T0, value: 110 },
			{ timestamp: T0 + 10000, value: 165 },
		]);

		res = await evaluate({
			type: "aggregation",
			aggregation: { aggregationType: "MAX", groupBy: ["host"], subQuery: series },
		});
		expect(res.body.results).toHaveLength(2);
		const hostA = res.body.results.find((r: any) => r.tags[0].value === "a");
		expect(hostA.values.map((v: any) => v.value)).toEqual([10, 15]);

		res = await evaluate({
			type: "function",
			function: {
				functionType: { type: "rate", rate: { window: 10000 } },
				subQuery: {
					type: "series",
					series: { metricName: "expr.requests", tags: [{ key: "host", value: "b" }] },
				},
			},
		});
		expect(res.body.results).toHaveLength(1);
		expect(res.body.results[0].values.map((v: any) => v.value)).toEqual([100, 50]);

		res = await evaluate({
			type: "function",
			function: {
				functionType: { type: "rollingSum", rollingSum: { window: 20000 } },
				subQuery: {
					type: "series",
					series: { metricName: "expr.requests", tags: [{ key: "host", value: "a" }] },
				},
			},
		});
		expect(res.body.results[0].values.map((v: any) => v.value)).toEqual([10, 25]);

		res = await evaluate({
			type: "function",
			function: {
				functionType: { type: "rollingAvg", rollingAvg: { window: 20000 } },
				subQuery: {
					type: "series",
					series: { metricName: "expr.requests", tags: [{ key: "host", value: "a" }] },
				},
			},
		});
		expect(res.body.results[0].values.map((v: any) => v.value)).toEqual([10, 12.5]);

		res = await evaluate({
			type: "binaryOperation",
			binaryOperation: {
				operator: "DIV",
				left: { type: "query", query: series },
				right: { type: "scalar", scalar: 5 },
			},
		});
		const divided = res.body.results.find((r: any) => r.tags[0].value === "b");
		expect(divided.values.map((v: any) => v.value)).toEqual([20, 30]);

		res = await evaluate({
			type: "binaryOperation",
			binaryOperation: {
				operator: "DIV",
				left: {
					type: "query",
					query: {
						type: "aggregation",
						aggregation: { aggregationType: "MAX", groupBy: ["host"], subQuery: series },
					},
				},
				right: {
					type: "query",
					query: {
						type: "aggregation",
						aggregation: { aggregationType: "MAX", groupBy: ["host"], subQuery: series },
					},
				},
			},
		});
		expect(res.body.results).toHaveLength(2);
		expect(res.body.results[0].values.map((v: any) => v.value)).toEqual([1, 1]);

		res = await evaluate({ type: "rank", rank: {} });
		expect(res.status).toBe(400);
		res = await evaluate({
			type: "function",
			function: { functionType: { type: "rate", rate: {} }, subQuery: series },
		});
		expect(res.status).toBe(400);
		res = await evaluate({
			type: "aggregation",
			aggregation: { aggregationType: "NOPE", groupBy: [], subQuery: series },
		});
		expect(res.status).toBe(400);
	});

	test("search filters by name expressions and session tags", async () => {
		const rid = "ri.compass.main.folder.home";
		await write(rid, T0 + 1000, [
			{ metric: "search.alpha", tags: { k: "1" }, update: { type: "gauge", gauge: { update: 1 } } },
			{ metric: "search.beta", tags: {}, update: { type: "gauge", gauge: { update: 2 } } },
			{ metric: "search.gamma", tags: {}, update: { type: "gauge", gauge: { update: 3 } } },
		], [{ key: "run", value: "r1" }]);
		await write(rid, T0 + 2000, [
			{ metric: "search.alpha", tags: { k: "1" }, update: { type: "gauge", gauge: { update: 9 } } },
		], [{ key: "run", value: "r2" }]);
		const search = (filter: unknown, sessionTags: unknown[] = []) =>
			call(`/containers/${rid}/metrics/search`, {
				sessionTags,
				query: { filter },
				fromInclusive: T0,
				toExclusive: T0 + 10000,
			});
		const names = (res: any) => res.body.matchingSeriesIds.map((id: any) => id.name).sort();
		const name = (n: string) => ({ type: "name", name: n });

		let res = await search(name("search.alpha"));
		expect(res.body.matchingSeriesIds).toEqual([
			{ name: "search.alpha", tags: [{ key: "k", value: "1" }] },
		]);
		res = await search({ type: "or", or: [name("search.beta"), name("search.gamma")] });
		expect(names(res)).toEqual(["search.beta", "search.gamma"]);
		res = await search({ type: "and", and: [name("search.beta"), name("search.gamma")] });
		expect(names(res)).toEqual([]);
		res = await search({ type: "and", and: [{ type: "or", or: [name("search.beta"), name("search.alpha")] }, name("search.alpha")] });
		expect(names(res)).toEqual(["search.alpha"]);
		res = await search({ type: "tag", tag: {} });
		expect(res.status).toBe(400);

		res = await search({ type: "or", or: [name("search.alpha"), name("search.beta")] }, [{ key: "run", value: "r2" }]);
		expect(names(res)).toEqual(["search.alpha"]);
		res = await search({ type: "or", or: [name("search.alpha"), name("search.beta")] }, [{ key: "run", value: "r3" }]);
		expect(names(res)).toEqual([]);

		const read = await call(`/containers/${rid}/metrics/read`, {
			sessionTags: [{ key: "run", value: "r2" }],
			fromInclusive: T0,
			toExclusive: T0 + 10000,
			metricSeriesIds: [{ name: "search.alpha", tags: [{ key: "k", value: "1" }] }],
		});
		expect(read.body.metricSeries).toHaveLength(1);
		expect(read.body.metricSeries[0].values).toEqual([{ timestamp: T0 + 2000, value: 9 }]);
		const all = await call(`/containers/${rid}/metrics/read`, {
			sessionTags: [{ key: "run", value: "r1" }],
			fromInclusive: T0,
			toExclusive: T0 + 10000,
			metricSeriesIds: [{ name: "search.alpha", tags: [{ key: "k", value: "1" }] }],
		});
		expect(all.body.metricSeries[0].values).toEqual([{ timestamp: T0 + 1000, value: 1 }]);
	});

	test("counters accumulate and timers derive percentile series", async () => {
		const rid = "ri.compass.main.folder.home";
		await write(rid, T0 + 1000, [counter("kind.count", 3), timer("kind.timer", 100)]);
		await write(rid, T0 + 2000, [counter("kind.count", 4), timer("kind.timer", 300)]);
		await write(rid, T0 + 3000, [
			counter("kind.count", 5),
			timer("kind.timer", 200),
			{ metric: "kind.hist", tags: {}, update: { type: "histogram", histogram: { update: 8 } } },
			{ metric: "kind.meter", tags: {}, update: { type: "meter", meter: { update: 2 } } },
		]);
		const read = (name: string) =>
			call(`/containers/${rid}/metrics/read`, {
				fromInclusive: T0,
				toExclusive: T0 + 10000,
				metricSeriesIds: [{ name, tags: [] }],
			}).then((res) => res.body.metricSeries[0]?.values.map((v: any) => v.value));
		expect(await read("kind.count")).toEqual([3, 7, 12]);
		expect(await read("kind.meter")).toEqual([2]);
		expect(await read("kind.hist")).toEqual([8]);
		expect(await read("kind.timer")).toEqual([100, 300, 200]);
		expect(await read("kind.timer.count")).toEqual([1, 2, 3]);
		expect(await read("kind.timer.max")).toEqual([100, 300, 300]);
		expect(await read("kind.timer.min")).toEqual([100, 100, 100]);
		expect(await read("kind.timer.mean")).toEqual([100, 200, 200]);
		expect(await read("kind.timer.p50")).toEqual([100, 100, 200]);
		expect(await read("kind.timer.p99")).toEqual([100, 300, 300]);

		const search = await call(`/containers/${rid}/metrics/search`, {
			query: { filter: { type: "name", name: "kind.timer.p95" } },
			fromInclusive: T0,
			toExclusive: T0 + 10000,
		});
		expect(search.body.matchingSeriesIds).toEqual([{ name: "kind.timer.p95", tags: [] }]);

		const rate = await call(`/owning-rid/${rid}/metrics/expression`, {
			fromInclusive: T0,
			toExclusive: T0 + 10000,
			stepSize: 10000,
			queryExpression: {
				type: "function",
				function: {
					functionType: { type: "rate", rate: { window: 10000 } },
					subQuery: { type: "series", series: { metricName: "kind.count", tags: [] } },
				},
			},
		});
		expect(rate.body.results[0].values).toEqual([{ timestamp: T0, value: 12 }]);
	});

	test("unrecognised update payloads are accepted but not read", async () => {
		const rid = "ri.compass.main.folder.home";
		await write(rid, T0 + 1000, [
			{
				metric: "shape.hist",
				tags: {},
				update: { type: "histogram", histogram: { buckets: [{ le: 10, count: 2 }] } },
			},
			{ metric: "shape.meter", tags: {}, update: { type: "meter", meter: { count: 3 } } },
			timer("shape.timer", 7),
		]);
		const search = await call(`/containers/${rid}/metrics/search`, {
			query: {
				filter: {
					type: "or",
					or: [
						{ type: "name", name: "shape.hist" },
						{ type: "name", name: "shape.meter" },
						{ type: "name", name: "shape.timer" },
					],
				},
			},
			fromInclusive: T0,
			toExclusive: T0 + 10000,
		});
		expect(search.body.matchingSeriesIds).toEqual([{ name: "shape.timer", tags: [] }]);
	});

	test("bulk evaluates per owning rid", async () => {
		const rid = "ri.compass.main.folder.home";
		await write(rid, T0 + 1000, [counter("bulk.count", 2)]);
		const res = await call("/owning-rid/metrics/expression/bulk", {
			owningRids: [rid, "ri.nope.main.thing.missing"],
			request: {
				sessionTags: [],
				fromInclusive: T0,
				toExclusive: T0 + 10000,
				stepSize: 10000,
				queryExpression: {
					type: "function",
					function: {
						functionType: { type: "rate", rate: { window: 10000 } },
						subQuery: { type: "series", series: { metricName: "bulk.count", tags: [] } },
					},
				},
			},
		});
		expect(res.status).toBe(200);
		expect(res.body.results[rid].type).toBe("results");
		expect(res.body.results[rid].results.results[0].values).toEqual([
			{ timestamp: T0, value: 2 },
		]);
		expect(res.body.results["ri.nope.main.thing.missing"]).toEqual({
			type: "noMetrics",
			noMetricsReasons: ["UNKNOWN_OWNING_RID"],
		});
		const empty = await call("/owning-rid/metrics/expression/bulk", {
			owningRids: [rid],
			request: {
				fromInclusive: T0 + 50000,
				toExclusive: T0 + 60000,
				stepSize: 10000,
				queryExpression: { type: "series", series: { metricName: "bulk.count", tags: [] } },
			},
		});
		expect(empty.body.results[rid]).toEqual({
			type: "noMetrics",
			noMetricsReasons: ["NO_METRICS_AVAILABLE"],
		});
		expect(owner).toBe(rid);
	});
	test("loads execution log retention metadata", async () => {
		const rid = "ri.compass.main.folder.home";
		let res = await request(
			"POST",
			"/foundry-telemetry-service/api/execution-history-query/logs/retention/execution/load",
			{ traceOwningRid: "ri.unknown.main.thing.none" },
		);
		expect(res?.status).toBe(200);
		const unknown = (await res?.json()).traceLogRetentionMetadata;
		expect(unknown.currentLogRetentionDuration).toBe(30 * 24 * 3600_000);
		expect(Date.parse(unknown.maxLogTime) - Date.parse(unknown.minLogTime)).toBe(30 * 24 * 3600_000);
		await request(
			"POST",
			`/foundry-telemetry-service/api/remote-metric-registry/owningRid/${rid}/metrics/write`,
			{ metrics: [{ metric: "retention.metric", update: { type: "gauge", gauge: { update: 1 } } }] },
		);
		res = await request(
			"POST",
			"/foundry-telemetry-service/api/execution-history-query/logs/retention/execution/load",
			{ traceOwningRid: rid },
		);
		const body = (await res?.json()).traceLogRetentionMetadata;
		expect(body.currentLogRetentionDuration).toBe(30 * 24 * 3600_000);
		expect(Date.parse(body.minLogTime)).toBeLessThanOrEqual(Date.parse(body.maxLogTime));
		expect(Date.now() - Date.parse(body.maxLogTime)).toBeLessThan(60000);
	});
});
