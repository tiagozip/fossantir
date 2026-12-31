import { expect, test } from "bun:test";
import telemetry, { recordMetricBatch } from "../services/foundry-telemetry-service";

const rid = "ri.compass.main.folder.home";
test("v2 session search matches series names written to that session", async () => {
	const own = crypto.randomUUID();
	const gauge = (metric: string, update: number) => ({ metric, tags: { pod: "p1" }, update: { type: "gauge", gauge: { update } } });
	recordMetricBatch(rid, { metrics: [gauge("memory.usage", 512), gauge("cpu.usage", 3)] }, own);
	recordMetricBatch(rid, { metrics: [gauge("memory.usage", 1)] }, crypto.randomUUID());
	const url = new URL(`/foundry-telemetry-service/api/v2/containers/${rid}/sessions/${own}/metrics/search`, "http://localhost");
	const search = async (name: unknown) => {
		const response = await telemetry.handle({
			req: new Request(url, { method: "POST" }),
			url,
			path: url.pathname,
			method: "POST",
			body: async () => ({ query: { filter: { type: "name", name } }, fromInclusive: 0, toExclusive: Date.now() + 1 }),
		});
		expect(response?.status).toBe(200);
		return (await response!.json()).matchingSeriesIds;
	};
	expect(await search({ name: "memory.usage" })).toEqual([{ name: "memory.usage", tags: [{ key: "pod", value: "p1" }] }]);
	expect(await search("cpu.usage")).toEqual([{ name: "cpu.usage", tags: [{ key: "pod", value: "p1" }] }]);
	expect(await search("disk.usage")).toEqual([]);
});
