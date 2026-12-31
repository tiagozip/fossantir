import { expect, test } from "bun:test";
import service from "../services/unified-management-metrics";
import { dropMetrics, recordRequest } from "../services/foundry-telemetry-service";

const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await service.handle({ path: url.pathname, url, method, req: new Request(url, { method }), body: async () => payload });
	expect(response?.status).toBe(200);
	return response as Response;
};

test("unified management metrics reads real telemetry and buckets configured tile sources", async () => {
	dropMetrics("fossantir-server");
	expect(await (await call("GET", "/unified-management-metrics/available")).json()).toBe(false);
	recordRequest("unit-test", 12, 200);
	recordRequest("unit-test", 33, 500);
	expect(await (await call("GET", "/unified-management-metrics/available")).json()).toBe(true);
	const results = await (await call("POST", "/unified-management-metrics/metrics", { metrics: ["fossantir.requests"] })).json();
	expect(results.metrics).toHaveLength(2);
	expect(results.metrics.map((series: { id: { name: string } }) => series.id.name)).toEqual(["fossantir.requests", "fossantir.requests"]);
	expect(results.metrics[0].values[0].value).toBe(1);
	const noResults = await (await call("POST", "/unified-management-metrics/metrics", { metrics: ["missing"] })).json();
	expect(noResults.metrics).toEqual([]);
	const grid = process.env.FOSSANTIR_TILES2_GRID;
	try {
		delete process.env.FOSSANTIR_TILES2_GRID;
		expect(await (await call("GET", "/unified-management-metrics/tile-source-buckets")).json()).toMatchObject({ IMAGERY: ["fossantir-grid"] });
		process.env.FOSSANTIR_TILES2_GRID = "off";
		expect(await (await call("GET", "/unified-management-metrics/tile-source-buckets")).json()).toEqual({});
	} finally {
		if (grid === undefined) delete process.env.FOSSANTIR_TILES2_GRID;
		else process.env.FOSSANTIR_TILES2_GRID = grid;
	}
});
