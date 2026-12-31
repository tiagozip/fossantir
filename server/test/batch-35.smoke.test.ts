import { test, expect } from "bun:test";
import type { Ctx } from "../router";
import taurus from "../services/taurus";
import thirdPartyApplications from "../services/third-party-applications";
import tiles2 from "../services/tiles2";
import timeSeriesCatalog from "../services/time-series-catalog";
import transformsWorker from "../services/transforms-worker";
import twofamanager from "../services/twofamanager";
import usageAggregator from "../services/usage-aggregator";
import userActivityMetrics from "../services/user-activity-metrics";
import vector from "../services/vector";

const cases = [
	{ service: taurus, path: "/taurus/api/workflow", method: "POST" },
	{
		service: thirdPartyApplications,
		path: "/third-party-application-service/api/applications",
		method: "GET",
	},
	{ service: tiles2, path: "/gotham/api/tiles2/source/config", method: "GET" },
	{
		service: timeSeriesCatalog,
		path: "/time-series-catalog/api/series/v1/search",
		method: "POST",
	},
	{ service: transformsWorker, path: "/transforms-worker/api", method: "GET" },
	{ service: twofamanager, path: "/twofamanager/api", method: "GET" },
	{
		service: usageAggregator,
		path: "/usage-aggregator/api/metrics",
		method: "GET",
	},
	{
		service: userActivityMetrics,
		path: "/user-activity-metrics-service2/api",
		method: "GET",
	},
	{ service: vector, path: "/vector/api/profiles", method: "GET" },
];

for (const { service, path, method } of cases) {
	test(`${method} ${path} returns a JSON object`, async () => {
		expect(service).toBeDefined();
		const url = new URL(`http://localhost${path}`);
		const ctx: Ctx = {
			path,
			url,
			method,
			req: new Request(url, { method }),
			body: async () => ({}),
		};
		try {
			const res = await service.handle(ctx);
			expect(res).toBeDefined();
			if (!res) return;
			expect(res.status).toBe(200);
			const data = await res.json();
			expect(data).not.toBeNull();
			expect(typeof data).toBe("object");
			expect(Array.isArray(data)).toBe(false);
		} catch (error) {
			throw new Error(`${method} ${path} smoke test failed`, { cause: error });
		}
	});
}
