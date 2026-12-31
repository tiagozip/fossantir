import { expect, test } from "bun:test";
import type { Service } from "../router";

const { default: quiver, setQuiverPointSource } = await import(
	`../services/quiver.ts?test=${crypto.randomUUID()}`
);

const call = async (path: string, payload?: unknown, method = "POST") => {
	const url = new URL(`http://localhost:5580${path}`);
	const response = await (quiver as Service).handle({
		req: new Request(url, { method }),
		url,
		path,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${path}`);
	return { status: response.status, body: await response.json() };
};

const base = "/quiver/api/time-series/v1/jobs";
const step = 1000;
const total = 10_000;
const store = new Map(
	Object.entries({
		temp: Array.from({ length: total }, (_, i) => ({
			t: i * step,
			v: i % 100,
		})),
		other: Array.from({ length: 10 }, (_, i) => ({ t: i * step, v: 2 })),
	}),
);

setQuiverPointSource(async (seriesId: string, from: number, to: number) =>
	(store.get(seriesId) ?? []).filter((p) => p.t >= from && p.t < to),
);

const node = (
	id: string,
	parameterizedConfig: object,
	children: unknown[] = [],
) => ({
	identifier: { namespace: "quiver", id },
	parameterizedConfig,
	children,
});
const read = (seriesId: string) => node("read-series", { seriesId });

const finish = async (jobId: string) => {
	for (let i = 0; i < 200; i++) {
		const { body } = await call(`${base}/${jobId}`, undefined, "GET");
		if (body.status === "SUCCEEDED" || body.status === "FAILED")
			return body.status;
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
	throw new Error("job never finished");
};

const submit = async (graph: unknown, extra: object = {}) => {
	const { body } = await call(base, {
		graph,
		fromMs: 0,
		toMs: total * step,
		...extra,
	});
	expect(body.status).toBe("PENDING");
	return body.jobId as string;
};

const result = (jobId: string) => call(`${base}/${jobId}/result`, undefined, "GET");

test("rolling average then threshold over 10k points", async () => {
	const jobId = await submit(
		node("threshold", { value: 40, comparison: "gt" }, [
			node("rolling", { windowMs: 10 * step, aggregate: "mean" }, [
				read("temp"),
			]),
		]),
	);
	expect(await finish(jobId)).toBe("SUCCEEDED");
	const { status, body } = await result(jobId);
	expect(status).toBe(200);
	expect(body.kind).toBe("series");
	expect(body.count).toBe(total);
	const expected = Array.from({ length: total }, (_, i) => {
		const window = Array.from(
			{ length: Math.min(10, i + 1) },
			(_, k) => (i - k) % 100,
		);
		return window.reduce((a, b) => a + b, 0) / window.length > 40 ? 1 : 0;
	});
	expect(body.points.map((p: { v: number }) => p.v)).toEqual(expected);
	expect(body.points[5].v).toBe(0);
	expect(body.points[50].v).toBe(1);
});

test("resample, arithmetic and derivative", async () => {
	const resampled = await submit(
		node("resample", { intervalMs: 100 * step, aggregate: "max" }, [
			read("temp"),
		]),
	);
	await finish(resampled);
	const first = await result(resampled);
	expect(first.body.count).toBe(100);
	expect(first.body.points[0]).toEqual({ t: 0, v: 99 });

	const sum = await submit(
		node("arithmetic", { op: "add" }, [read("temp"), read("other")]),
	);
	await finish(sum);
	const added = await result(sum);
	expect(added.body.count).toBe(10);
	expect(added.body.points[3].v).toBe(5);

	const slope = await submit(node("derivative", {}, [read("temp")]), {
		resultLimit: 3,
	});
	await finish(slope);
	const rate = await result(slope);
	expect(rate.body.count).toBe(total - 1);
	expect(rate.body.points).toHaveLength(3);
	expect(rate.body.points[0].v).toBe(1);
});

test("statistics summary uses the shared summarizer", async () => {
	const jobId = await submit(node("statistics", {}, [read("other")]));
	expect(await finish(jobId)).toBe("SUCCEEDED");
	const { body } = await result(jobId);
	expect(body.kind).toBe("summary");
	expect(body.summary.buckets[0].count).toBe(10);
	expect(body.summary.buckets[0].mean).toBe(2);
});

test("unknown node type fails the job", async () => {
	const jobId = await submit(node("wobble", {}, [read("temp")]));
	expect(await finish(jobId)).toBe("FAILED");
	const status = await call(`${base}/${jobId}`, undefined, "GET");
	expect(status.body.error.errorName).toBe(
		"HubComputationService:UnsupportedComputation",
	);
	expect((await result(jobId)).status).toBe(409);
});

test("invalid submissions and unknown jobs are rejected", async () => {
	expect((await call(base, { graph: {}, fromMs: 0, toMs: 1 })).status).toBe(400);
	expect(
		(await call(base, { graph: read("temp"), fromMs: 5, toMs: 5 })).status,
	).toBe(400);
	expect((await call(`${base}/nope`, undefined, "GET")).status).toBe(404);
	const bad = await submit(node("rolling", { windowMs: -1 }, [read("temp")]));
	expect(await finish(bad)).toBe("FAILED");
});
