import { expect, test } from "bun:test";
import type { Ctx, Service } from "../router";
import compass from "../services/compass";
import catalog from "../services/foundry-catalog";
import dataProxy from "../services/foundry-data-proxy";
import metadata from "../services/foundry-metadata";
import schemaInference from "../services/foundry-schema-inference";
import sqlServer from "../services/foundry-sql-server";

const datasetRid = "ri.foundry.main.dataset.flights";

const cases: {
	service: Service;
	path: string;
	method: string;
	status: number;
	keys: string[];
}[] = [
	{
		service: compass,
		path: "/compass/api/folders/home/v2",
		method: "GET",
		status: 200,
		keys: ["rid", "name", "type", "path", "operations"],
	},
	{
		service: compass,
		path: "/compass/api/folders/ri.compass.main.folder.datasets/children",
		method: "GET",
		status: 200,
		keys: ["values", "nextPageToken"],
	},
	{
		service: compass,
		path: `/compass/api/resources/${datasetRid}`,
		method: "GET",
		status: 200,
		keys: ["rid", "name", "type", "namedAncestors"],
	},
	{
		service: catalog,
		path: `/foundry-catalog/api/catalog/datasets/${datasetRid}`,
		method: "GET",
		status: 200,
		keys: ["rid", "fileSystemId"],
	},
	{
		service: catalog,
		path: `/foundry-catalog/api/catalog/datasets/${datasetRid}/branches2/master`,
		method: "GET",
		status: 200,
		keys: ["id", "branchId", "datasetRid", "transactionRid"],
	},
	{
		service: catalog,
		path: `/foundry-catalog/api/catalog/datasets/${datasetRid}/views/master/files`,
		method: "GET",
		status: 200,
		keys: ["values", "nextPageToken"],
	},
	{
		service: metadata,
		path: `/foundry-metadata/api/schemas/datasets/${datasetRid}/branches/master`,
		method: "GET",
		status: 200,
		keys: ["branchId", "schema", "versionId", "transactionRid"],
	},
	{
		service: metadata,
		path: "/foundry-metadata/api/schemas/batch/schemas",
		method: "POST",
		status: 200,
		keys: ["entries"],
	},
	{
		service: schemaInference,
		path: `/foundry-schema-inference/api/datasets/${datasetRid}/branches/master/schema`,
		method: "POST",
		status: 200,
		keys: ["status", "message", "data"],
	},
	{
		service: schemaInference,
		path: `/foundry-schema-inference/api/datasets/${datasetRid}/branches/master/validate`,
		method: "POST",
		status: 200,
		keys: ["status", "message", "data"],
	},
	{
		service: dataProxy,
		path: `/foundry-data-proxy/api/dataproxy/datasets/${datasetRid}/branches/master/preview`,
		method: "GET",
		status: 200,
		keys: ["foundrySchema", "isTruncated", "columns", "rows", "schema"],
	},
	{
		service: dataProxy,
		path: "/foundry-data-proxy/api/dataproxy/query",
		method: "POST",
		status: 200,
		keys: ["foundrySchema", "isTruncated", "columns", "rows"],
	},
	{
		service: sqlServer,
		path: "/foundry-sql-server/api/queries/info",
		method: "GET",
		status: 200,
		keys: ["dialects", "defaultDialect", "supportsAsync"],
	},
	{
		service: sqlServer,
		path: "/foundry-sql-server/api/queries",
		method: "POST",
		status: 400,
		keys: ["status", "errorType", "message"],
	},
	{
		service: sqlServer,
		path: "/foundry-sql-server/api/queries/results",
		method: "POST",
		status: 404,
		keys: ["status", "message"],
	},
];

for (const { service, path, method, status, keys } of cases) {
	test(`${service.name}: ${method} ${path}`, async () => {
		const url = new URL(`http://localhost${path}`);
		const ctx: Ctx = {
			path,
			url,
			method,
			req: new Request(url, { method }),
			body: async () => ({}),
		};
		const response = await service.handle(ctx);
		expect(response).toBeInstanceOf(Response);
		if (!response) throw new Error(`${service.name} did not handle ${path}`);
		expect(response.status).toBe(status);
		const payload = await response.json();
		expect(payload).not.toBeNull();
		expect(typeof payload).toBe("object");
		expect(Array.isArray(payload)).toBe(false);
		expect(Object.keys(payload)).toEqual(expect.arrayContaining(keys));
	});
}
