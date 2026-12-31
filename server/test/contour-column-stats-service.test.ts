import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import contour from "../services/contour";

registerExtraSeed();
const call = async (path: string, method = "GET", value?: unknown) => {
	const url = new URL(`http://localhost/contour/api${path}`);
	const req = new Request(url, { method });
	const response = await contour.handle({ req, url, path: url.pathname, method, body: async () => value });
	expect(response?.status).toBe(200);
	return response!.json();
};

const result = async (owner: string, job: any) => call(`/streaming-results/owning-rid/${owner}/jobs/${job.jobSucceeded.jobId}/stream`);

test("column stats and enumeration compute over real dataset and ref nodes", async () => {
	const rid = "ri.foundry.main.dataset.orders";
	const description = { type: "initial", identifier: `${rid}:master` };
	const ref = await call("/refs", "POST", { id: rid });
	const refId = ref.id.rid;
	const nodeId = ref.head.id;
	const enumJob = await call("/column-stats/enumerate", "POST", { setDescription: description, column: "status" });
	const enumeration = await result(rid, enumJob);
	expect(enumeration.columns).toEqual(["status", "AGGREGATE_COLUM_0"]);
	expect(enumeration.results[0]).toContain("delivered");
	const statsJob = await call(`/column-stats/owning-rid/${rid}/stats`, "POST", { setDescription: description, columns: ["status"] });
	const stats = await result(rid, statsJob);
	expect(stats.datasetStats.rowCount.exactValue.value).toBe("24");
	expect(Object.keys(stats.datasetStats.columns)).toEqual(["status"]);
	expect(stats.datasetStats.columns.status.stringColumnStats.frequentItems.map((item: any) => item.value)).toContain("delivered");
	const refEnumJob = await call(`/column-stats/refs/${refId}/nodes/${nodeId}/columns/status/enumerate`, "POST", {});
	const refEnumeration = await result(refId, refEnumJob);
	expect(refEnumeration.results).toEqual(enumeration.results);
	const refStatsJob = await call(`/column-stats/refs/${refId}/nodes/${nodeId}/stats`, "POST", { columns: ["quantity"] });
	const refStats = await result(refId, refStatsJob);
	expect(refStats.datasetStats.rowCount.exactValue.value).toBe("24");
	expect(Object.keys(refStats.datasetStats.columns)).toEqual(["quantity"]);
	expect(refStats.datasetStats.columns.quantity.type).toBe("numericColumnStats");
});
