import { afterAll, expect, test } from "bun:test";
import type { Service } from "../router";
import codexHub from "../services/codex-hub";
import { setQuiverPointSource } from "../services/quiver";

const call = async (path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/codex-hub/api${path}`);
	const response = await (codexHub as Service).handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => payload,
	});
	if (!response) throw new Error(`unhandled ${path}`);
	return { status: response.status, body: await response.json() };
};

const instant = (ms: number) => ({ epochSeconds: Math.floor(ms / 1000), offsetNanos: (ms % 1000) * 1e6 });

const series = Array.from({ length: 10 }, (_, i) => ({ t: i * 1000, v: i + 1 }));

setQuiverPointSource(async (seriesId, from, to) =>
	seriesId === "temp" ? series.filter((p) => p.t >= from && p.t < to) : [],
);

afterAll(() => setQuiverPointSource(undefined));

const read = { identifier: { id: "read-series", namespace: "fossantir" }, parameterizedConfig: { seriesId: "temp" }, children: [] };

const statistics = (child: unknown, endMs = 10000) => ({
	identifier: { id: "statistics", namespace: "com.palantir.codex.core.v4" },
	children: [child],
	parameterizedConfig: {
		startTimestamp: instant(0),
		endTimestamp: instant(endMs),
		windowSize: { seconds: 10, subsecondNanos: 0 },
	},
});

test("a statistics blob over stored points reads the point store", async () => {
	const { status, body } = await call("/v1/computation/blob", statistics(read));
	expect(status).toBe(200);
	expect(body.buckets[0].count).toBe(10);
	expect(body.buckets[0].mean).toBe(5.5);
});

test("rolling and arithmetic nodes run in the quiver runner before the summary", async () => {
	const rolling = {
		identifier: { id: "rolling", namespace: "fossantir" },
		parameterizedConfig: { windowMs: 3000, aggregate: "sum" },
		children: [read],
	};
	const doubled = {
		identifier: { id: "arithmetic", namespace: "fossantir" },
		parameterizedConfig: { op: "multiply", operand: 2 },
		children: [rolling],
	};
	const { status, body } = await call("/v1/computation/blob", statistics(doubled));
	expect(status).toBe(200);
	expect(body.buckets[0].count).toBe(10);
	expect(body.buckets[0]["largest-point"].value).toBe(54);
});

test("the batch route answers one blob per node in order", async () => {
	const { status, body } = await call("/v1/computation/batch/blob", [
		statistics(read),
		statistics(read, 5000),
	]);
	expect(status).toBe(200);
	expect(body).toHaveLength(2);
	expect(body[0].buckets[0].count).toBe(10);
	expect(body[1].buckets[0].count).toBe(5);
});

test("a batch with a non summarizer node fails the request", async () => {
	const { status, body } = await call("/v1/computation/batch/blob", [read]);
	expect(status).toBe(400);
	expect(body.errorName).toBe("HubComputationService:UnsupportedComputation");
	expect((await call("/v1/computation/batch/blob", { not: "a list" })).status).toBe(400);
});
