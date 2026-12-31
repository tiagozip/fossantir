import { describe, expect, test } from "bun:test";
import {
	createOntologyTimeseries,
	type ObjectReader,
	type PointStore,
	type TsPoint,
} from "../services/ontology-v2-timeseries";

const base = "/api/v2/ontologies/ri.ontology.main.ontology.fossantir/objects/flight/AB12";
const now = Date.parse("2026-11-25T12:00:00.000Z");

const series: Record<string, TsPoint[]> = {
	"series-speed": [
		{ t: Date.parse("2026-11-25T09:00:00.000Z"), v: 10 },
		{ t: Date.parse("2026-11-25T10:30:00.000Z"), v: 20 },
		{ t: Date.parse("2026-11-25T11:30:00.000Z"), v: 30 },
		{ t: Date.parse("2026-11-25T12:00:00.000Z"), v: 40 },
	],
	"series-empty": [],
	"series-status": [{ t: Date.parse("2026-11-20T00:00:00.000Z"), v: "ok" }],
};

const fakePoints: PointStore = {
	getPoints: async (seriesId, fromMs, toMs, limit) =>
		(series[seriesId] ?? [])
			.filter((point) => point.t >= fromMs && point.t < toMs)
			.sort((a, b) => a.t - b.t)
			.slice(0, limit),
	firstPoint: async (seriesId) => series[seriesId]?.[0],
	lastPoint: async (seriesId) => series[seriesId]?.at(-1),
};

const objects: Record<string, Record<string, unknown>> = {
	"flight/AB12": { id: "AB12", speed: "series-speed", empty: "series-empty", status: "series-status" },
	"flight/NOSERIES": { id: "NOSERIES", speed: "" },
};

const readObject: ObjectReader = async (type, pk) => objects[`${type}/${pk}`];

const service = createOntologyTimeseries({
	points: async () => fakePoints,
	readObject,
	now: () => now,
});

const call = async (path: string, method: string, body: unknown = {}) => {
	const url = new URL(`http://localhost:5344${path}`);
	return service.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => body,
	});
};

const lines = async (response: Response | undefined) =>
	(await response?.text() ?? "")
		.split("\n")
		.filter(Boolean)
		.map((line) => JSON.parse(line));

const errorNameOf = async (response: Response | undefined) =>
	(await response?.json())?.errorName;

describe("ontology v2 time series streamPoints", () => {
	test("streams absolute ranges as ascending newline-delimited points", async () => {
		const response = await call(`${base}/timeseries/speed/streamPoints`, "POST", {
			range: {
				type: "absolute",
				startTime: "2026-11-25T09:00:00.000Z",
				endTime: "2026-11-25T12:00:00.000Z",
			},
		});
		expect(response?.status).toBe(200);
		expect(response?.headers.get("content-type")).toContain("ndjson");
		expect(await lines(response)).toEqual([
			{ time: "2026-11-25T09:00:00.000Z", value: 10 },
			{ time: "2026-11-25T10:30:00.000Z", value: 20 },
			{ time: "2026-11-25T11:30:00.000Z", value: 30 },
		]);
	});

	test("resolves relative BEFORE ranges against the clock", async () => {
		const response = await call(`${base}/timeseries/speed/streamPoints`, "POST", {
			range: {
				type: "relative",
				startTime: { when: "BEFORE", value: 2, unit: "HOURS" },
				endTime: { when: "BEFORE", value: 0, unit: "HOURS" },
			},
		});
		expect(await lines(response)).toEqual([
			{ time: "2026-11-25T10:30:00.000Z", value: 20 },
			{ time: "2026-11-25T11:30:00.000Z", value: 30 },
		]);
	});

	test("resolves a relative range without an end as now", async () => {
		const response = await call(`${base}/timeseries/speed/streamPoints`, "POST", {
			range: {
				type: "relative",
				startTime: { when: "BEFORE", value: 60, unit: "MINUTES" },
			},
		});
		expect(await lines(response)).toEqual([
			{ time: "2026-11-25T11:30:00.000Z", value: 30 },
		]);
	});

	test("treats a missing range as the whole series", async () => {
		const response = await call(`${base}/timeseries/speed/streamPoints`, "POST", {});
		expect((await lines(response)).map((point) => point.value)).toEqual([
			10, 20, 30, 40,
		]);
	});

	test("returns an empty stream for an empty series", async () => {
		const response = await call(`${base}/timeseries/empty/streamPoints`, "POST", {});
		expect(response?.status).toBe(200);
		expect(await lines(response)).toEqual([]);
	});

	test("rejects a malformed range", async () => {
		const response = await call(`${base}/timeseries/speed/streamPoints`, "POST", {
			range: { type: "absolute", startTime: "not a date" },
		});
		expect(response?.status).toBe(400);
		expect(await errorNameOf(response)).toBe("Default:InvalidArgument");
	});

	test("passes string values through unchanged", async () => {
		const response = await call(`${base}/timeseries/status/streamValues`, "POST", {});
		expect(await lines(response)).toEqual([
			{ time: "2026-11-20T00:00:00.000Z", value: "ok" },
		]);
	});
});

describe("ontology v2 time series point reads", () => {
	test("returns the first point", async () => {
		const response = await call(`${base}/timeseries/speed/firstPoint`, "GET");
		expect(await response?.json()).toEqual({
			time: "2026-11-25T09:00:00.000Z",
			value: 10,
		});
	});

	test("returns the last point and the latest value", async () => {
		const last = await call(`${base}/timeseries/speed/lastPoint`, "GET");
		expect(await last?.json()).toEqual({
			time: "2026-11-25T12:00:00.000Z",
			value: 40,
		});
		const latest = await call(`${base}/timeseries/speed/latestValue`, "GET");
		expect(await latest?.json()).toEqual({
			time: "2026-11-25T12:00:00.000Z",
			value: 40,
		});
	});

	test("answers 204 when the series has no points", async () => {
		const first = await call(`${base}/timeseries/empty/firstPoint`, "GET");
		expect(first?.status).toBe(204);
		const latest = await call(`${base}/timeseries/empty/latestValue`, "GET");
		expect(latest?.status).toBe(204);
	});

	test("answers 404 when the object does not exist", async () => {
		const response = await call(
			"/api/v2/ontologies/ont/objects/flight/MISSING/timeseries/speed/firstPoint",
			"GET",
		);
		expect(response?.status).toBe(404);
		expect(await errorNameOf(response)).toBe("Ontology:ObjectNotFound");
	});

	test("answers 404 when the property has no series behind it", async () => {
		const response = await call(
			"/api/v2/ontologies/ont/objects/flight/NOSERIES/timeseries/speed/lastPoint",
			"GET",
		);
		expect(response?.status).toBe(404);
		expect(await errorNameOf(response)).toBe("Ontology:PropertyNotFound");
	});

	test("ignores methods that do not match the operation", async () => {
		expect(
			await call(`${base}/timeseries/speed/firstPoint`, "POST"),
		).toBeUndefined();
		expect(
			await call(`${base}/timeseries/speed/streamPoints`, "GET"),
		).toBeUndefined();
	});

	test("ignores paths outside the time series routes", async () => {
		expect(
			await call("/api/v2/ontologies/ont/objects/flight/AB12", "GET"),
		).toBeUndefined();
	});
});
