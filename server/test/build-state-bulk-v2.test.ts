import { expect, test } from "bun:test";
import { kvGet } from "../db";
import type { BuildRun } from "../lib/build-runs";
import type { Ctx } from "../router";
import { startRun } from "../services/build2";
import jobTracker from "../services/job-tracker";

const call = async (payload: unknown) => {
	const url = new URL("http://localhost/job-tracker/api/builds/bulkV2");
	const response = await jobTracker.handle({
		path: url.pathname, url, method: "POST", req: new Request(url, { method: "POST" }),
		body: async () => payload,
	} satisfies Ctx);
	expect(response?.status).toBe(200);
	return response?.json();
};

test("bulkV2 filters persisted build runs per request, limits and sorts results", async () => {
	const datasetRid = "ri.foundry.main.dataset.flights";
	const first = await startRun(datasetRid, "master");
	const second = await startRun(datasetRid, "master");
	expect((await kvGet<BuildRun[]>("build2", "runs"))?.some((run) => run.buildRid === second.buildRid)).toBe(true);
	const overview = await call([
		{ buildFilter: { filter: { buildIds: [first.buildRid, second.buildRid] } }, limit: 1, sort: { type: "BY_STARTED_TIME", direction: "DESCENDING" } },
		{ buildFilter: { filter: { buildIds: ["nonexistent"] } }, limit: 1 },
	]);
	expect(overview[0].buildCount).toBe(2);
	expect(overview[0].buildDetails).toHaveLength(1);
	expect(overview[0].buildDetails[0].buildId).toBe(second.buildRid);
	expect(overview[0].buildDetails[0].jobs[0].outputDatasetRids).toEqual([datasetRid]);
	expect(overview[1].buildCount).toBe(0);
	expect(overview[1].buildDetails).toEqual([]);
	const filtered = await call([{ buildFilter: { type: "or", filters: [
		{ type: "filter", filter: { buildIds: [first.buildRid] } },
		{ type: "filter", filter: { buildIds: [second.buildRid] } },
	] } }]);
	expect(filtered[0].buildDetails.map((build: { buildId: string }) => build.buildId)).toEqual([first.buildRid, second.buildRid]);
});
