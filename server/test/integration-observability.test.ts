import { expect, test } from "bun:test";
import { commitCsv, createDatasetAt } from "../lib/dataset-write";
import aiFde from "../services/ai-fde";

const call = async (path: string, input: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await aiFde.handle({
		url,
		path: url.pathname,
		method: "PUT",
		req: new Request(url, { method: "PUT" }),
		body: async () => input,
	});
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

const management = async (method: string, path: string, input: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await aiFde.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => input,
	});
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("integration observability returns latest entity positions and integration errors", async () => {
	const suffix = crypto.randomUUID();
	const integrationRid = `ri.geotime.main.integration.${suffix}`;
	const datasourceRid = `ri.geotime.main.datasource.${suffix}`;
	const datasetRid = createDatasetAt(`/observability-${suffix}`);
	commitCsv(
		datasetRid,
		"master",
		"SNAPSHOT",
		"trackId,latitude,longitude,timestamp\none,1,2,2026-01-01T00:00:00Z\none,5,6,2026-01-02T00:00:00Z\ntwo,3,4,2026-01-01T12:00:00Z\n",
		[
			{ name: "trackId", type: "STRING", nullable: false },
			{ name: "latitude", type: "DOUBLE", nullable: false },
			{ name: "longitude", type: "DOUBLE", nullable: false },
			{ name: "timestamp", type: "TIMESTAMP", nullable: false },
		],
	);
	await management("POST", "/management/register/datasource", {
		datasetRid,
		datasourceRid,
		integrationRid,
		errors: [{ timestamp: "2026-01-01T00:00:00Z", cause: "awaiting build" }],
	});
	const pending = await call("/integration/observability/latest", {
		integrationRid,
	});
	expect(pending.observations).toEqual([]);
	expect(pending.errors[0].error.cause).toBe("awaiting build");
	await management("POST", "/management/build", { datasourceRid });
	const ready = await call("/integration/observability/latestV2", {
		integrationRid,
	});
	expect(ready.observations).toEqual([
		{
			entityId: "one",
			timestamp: "2026-01-02T00:00:00.000Z",
			position: { type: "lonLat", lonLat: { latitude: 5, longitude: 6 } },
			customFields: {},
		},
		{
			entityId: "two",
			timestamp: "2026-01-01T12:00:00.000Z",
			position: { type: "lonLat", lonLat: { latitude: 3, longitude: 4 } },
			customFields: {},
		},
	]);
	expect(
		(
			await call("/integration/observability/latestV2", {
				integrationRid: `${integrationRid}-missing`,
			})
		).observations,
	).toEqual([]);
});
