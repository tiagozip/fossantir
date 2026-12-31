import { expect, test } from "bun:test";
import telemetry, { recordMetricBatch } from "../services/foundry-telemetry-service";

const rid = "ri.compass.main.folder.home";
const session = crypto.randomUUID();

test("reads only the requested session metric series in the time window", async () => {
	const wanted = { name: "session.depth", tags: [{ key: "queue", value: "alpha" }] };
	const sample = (queue: string, update: number) => ({
		metric: wanted.name,
		tags: { queue },
		update: { type: "gauge", gauge: { update } },
	});
	const fromInclusive = Date.now();
	recordMetricBatch(rid, { metrics: [sample("alpha", 42), sample("beta", 9)] }, session);
	recordMetricBatch(rid, { metrics: [sample("alpha", 100)] }, crypto.randomUUID());
	const url = new URL(`/foundry-telemetry-service/api/containers/${rid}/sessions/${session}/metrics/read`, "http://localhost");
	const read = (toExclusive: number) => telemetry.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => ({ fromInclusive, toExclusive, metricSeriesIds: [wanted] }),
	});
	const response = await read(Date.now() + 1);
	expect(response?.status).toBe(200);
	const { metricSeries } = await response!.json();
	expect(metricSeries).toHaveLength(1);
	expect(metricSeries[0].id).toEqual(wanted);
	expect(metricSeries[0].values.map((point: { value: number }) => point.value)).toEqual([42]);
	expect(await (await read(fromInclusive))?.json()).toEqual({ metricSeries: [] });
});

