import { expect, test } from "bun:test";
import { pg } from "../db";
import { commitCsv } from "../lib/dataset-write";
import { createDatasetAt } from "../lib/dataset-write";
import management from "../services/geotime-management";

const call = async (method: string, path: string, value: unknown = {}) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await management.handle({ req: new Request(url), url, path: url.pathname, method, body: async () => value });
	if (!response) throw Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("datasource registration, build, metadata, both resolutions and deletion operate on a real dataset", async () => {
	const datasetRid = createDatasetAt("/geotime-management-019");
	commitCsv(datasetRid, "master", "SNAPSHOT", "trackId,latitude,longitude,timestamp\na,1,2,2026-01-01T00:00:00Z\n", [
		{ name: "trackId", type: "STRING", nullable: false },
		{ name: "latitude", type: "DOUBLE", nullable: false },
		{ name: "longitude", type: "DOUBLE", nullable: false },
		{ name: "timestamp", type: "TIMESTAMP", nullable: false },
	]);
	const datasourceRid = "ri.geotime.main.datasource.management-019";
	const integrationRid = "ri.geotime.main.integration.management-019";
	expect((await call("POST", "/management/register/datasource", { datasourceRid, integrationRid, datasetRid, trackIdColumn: "trackId" })).datasourceRid).toBe(datasourceRid);
	expect((await call("GET", "/management/datasources")).datasources.some((d: { datasourceRid: string }) => d.datasourceRid === datasourceRid)).toBe(true);
	expect((await call("GET", `/management/metadata?datasourceRid=${datasourceRid}`)).schema).toHaveLength(4);
	expect((await call("PUT", "/management/resolve", { integrationRids: [integrationRid, "missing"] })).datasourceRids).toEqual({ [integrationRid]: datasourceRid });
	expect((await call("PUT", "/management/resolve/datasource", { datasourceRids: [datasourceRid] })).mapping[datasourceRid].datasetRid).toBe(datasetRid);
	const built = await call("POST", "/management/build", { datasourceRid });
	expect(built.schema).toHaveLength(4);
	expect(built.observationCount).toBe(1);
	expect(built.trackCount).toBe(1);
	const [stored] = await pg`select observations, built_at from geotime_datasources where datasource_rid = ${datasourceRid}`;
	expect(stored.observations[0].trackId).toBe("a");
	expect(stored.built_at).toBeTruthy();
	await call("DELETE", `/management/datasource/${datasourceRid}`);
	expect((await call("PUT", "/management/resolve", { integrationRids: [integrationRid] })).datasourceRids).toEqual({});
});
