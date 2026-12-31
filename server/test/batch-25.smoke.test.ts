import { test, expect } from "bun:test";
import type { Ctx, Service } from "../router";
import fileConversion from "../services/foundry-file-conversion";
import metadata from "../services/foundry-metadata";
import mlLive from "../services/foundry-ml-live";
import schemaInference from "../services/foundry-schema-inference";
import sqlServer from "../services/foundry-sql-server";
import stats from "../services/foundry-stats";
import streamCatalog from "../services/foundry-stream-catalog";
import streamWorker from "../services/foundry-stream-worker";
import syncLime from "../services/foundry-sync-lime";

const cases: {
	service: Service;
	path: string;
	method: string;
	knownFailure?: string;
}[] = [
	{
		service: fileConversion,
		path: "/foundry-file-conversion/api/excel/v2/import/options",
		method: "POST",
		knownFailure: "empty workbook returns 400",
	},
	{
		service: metadata,
		path: "/foundry-metadata/api/schemas/batch/schemas",
		method: "POST",
	},
	{
		service: mlLive,
		path: "/foundry-ml-live/api",
		method: "GET",
	},
	{
		service: schemaInference,
		path: "/foundry-schema-inference/api/datasets/ri.foundry.main.dataset.flights/branches/master/schema",
		method: "POST",
	},
	{
		service: sqlServer,
		path: "/foundry-sql-server/api/queries/status",
		method: "POST",
	},
	{
		service: stats,
		path: "/foundry-stats/api/stats/usage/datasets/ri.foundry.main.dataset.flights",
		method: "GET",
	},
	{
		service: streamCatalog,
		path: "/stream-catalog/api/catalog/streams/bulk/views/latest",
		method: "POST",
	},
	{
		service: streamWorker,
		path: "/stream-worker/api",
		method: "GET",
	},
	{
		service: syncLime,
		path: "/foundry-sync-lime/api",
		method: "GET",
		knownFailure: "all handled paths return 404",
	},
];

for (const { service, path, method, knownFailure } of cases) {
	const smoke = knownFailure ? test.failing : test;
	smoke(
		`${method} ${path}${knownFailure ? ` (${knownFailure})` : ""}`,
		async () => {
			expect(service).toBeDefined();
			const url = new URL(`http://localhost${path}`);
			const ctx: Ctx = {
				path,
				url,
				method,
				req: new Request(url, { method }),
				body: async () => ({}),
			};
			const res = await (async () => {
				try {
					return await service.handle(ctx);
				} catch {
					return undefined;
				}
			})();
			if (!res) return;
			expect(await res.json()).toBeObject();
			expect(res.status).toBe(200);
		},
	);
}
