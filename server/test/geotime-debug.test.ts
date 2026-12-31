import { expect, test } from "bun:test";
import { kvGet, pg } from "../db";
import { userContext } from "../lib/current-user";
import { commitCsv, createDatasetAt } from "../lib/dataset-write";
import { appendRecords, registerStream } from "../lib/streams";
import aiFde from "../services/ai-fde";

const call = async (method: string, path: string, value: unknown = {}, expected = 200) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await aiFde.handle({ req: new Request(url), url, path: url.pathname, method, body: async () => value });
	if (!response) throw Error(`unhandled ${path}`);
	expect(response.status).toBe(expected);
	return response.json();
};

test("debug operations inspect caches, rebuild, prune, check access, consume streams and gate non-admins", async () => {
	const datasetRid = createDatasetAt("/geotime-debug-019");
	commitCsv(datasetRid, "master", "SNAPSHOT", "trackId,latitude,longitude,timestamp\nt1,1,2,2026-01-01T00:00:00Z\nt2,3,4,2026-01-02T00:00:00Z\n", [
		{ name: "trackId", type: "STRING", nullable: false },
		{ name: "latitude", type: "DOUBLE", nullable: false },
		{ name: "longitude", type: "DOUBLE", nullable: false },
		{ name: "timestamp", type: "TIMESTAMP", nullable: false },
	]);
	const datasourceRid = "ri.geotime.main.datasource.debug-019";
	const integrationRid = "ri.geotime.main.integration.debug-019";
	const lockedRid = "ri.geotime.main.datasource.locked-019";
	await call("POST", "/management/register/datasource", { datasetRid, datasourceRid, integrationRid, alertCriteria: [{ name: "speed" }], feeds: ["f0"], safeObservationSpecId: "safe-obs", observationSpecId: "obs", safeSourceSystemSpecId: "safe-source", sourceSystemSpecId: "source" });
	await call("POST", "/management/register/datasource", { datasetRid, datasourceRid: lockedRid, locked: true, quarantined: true });
	await pg`insert into geotime_datasources (datasource_rid, dataset_rid, branch, configuration) values ('ri.geotime.main.datasource.orphan', 'ri.foundry.main.dataset.missing', 'master', '{}'::jsonb)`;
	const before = await call("GET", "/debug/cache/observations");
	expect(before.datasources.find((d: { datasourceRid: string }) => d.datasourceRid === datasourceRid).observationCount).toBe(0);
	const rebuilt = await call("PUT", "/debug/reprocess");
	expect(rebuilt.rebuilt.find((row: { datasourceRid: string }) => row.datasourceRid === datasourceRid)).toEqual({ datasourceRid, observationCount: 2, trackCount: 2 });
	const after = await call("GET", "/debug/cache/observations");
	expect(after.datasources.find((d: { datasourceRid: string }) => d.datasourceRid === datasourceRid).observationCount).toBe(2);
	const report = await call("PUT", "/debug/securityMetricsReport/trigger");
	expect(report.orphanCount).toBe(1);
	const [counts] = await pg`select count(*)::int as count from geotime_datasources where built_at is not null`;
	expect(report.builtCount).toBe(counts.count);
	expect((await kvGet<{ builtCount: number }>("geotime-debug", "security-metrics"))?.builtCount).toBe(counts.count);
	expect((await call("PUT", "/debug/delete-orphaned-indices")).deleted).toEqual(["ri.geotime.main.datasource.orphan"]);
	expect((await call("PUT", "/debug/trace", { datasourceRid, trackId: "t2" })).observations).toHaveLength(1);
	expect((await call("PUT", "/debug/security", { integrationRid })).decisions[0].allowed).toBe(true);
	expect((await call("PUT", "/debug/access-to-tracks", { datasourceRid })).access).toEqual({ t1: true, t2: true });
	expect((await call("PUT", "/debug/access-to-tracks", { datasourceRid, tracks: ["t2"] })).access).toEqual({ t2: true });
	expect((await call("GET", `/debug/schema/${encodeURIComponent(datasetRid)}/master/obs`)).fields).toHaveLength(4);
	expect((await call("PUT", `/debug/spec/history/${encodeURIComponent(datasourceRid)}`)).changes).toHaveLength(1);
	expect((await call("PUT", "/debug/specs")).specs.some((s: { datasourceRid: string }) => s.datasourceRid === datasourceRid)).toBe(true);
	expect((await call("PUT", "/debug/resolve/observation-spec", { safeId: "safe-obs" })).specs[0].specId).toBe("obs");
	expect((await call("PUT", "/debug/resolve/source-system-spec", { safeId: "safe-source" })).specs[0].specId).toBe("source");
	expect((await call("PUT", "/debug/alert-criterion/list", { integrationRid })).criteria).toHaveLength(1);
	expect((await call("PUT", "/debug/integrations/active")).integrations).toContain(integrationRid);
	expect((await call("PUT", "/debug/v2/integrations/active")).integrations).toContain(integrationRid);
	expect((await call("PUT", "/debug/integrations/locked")).integrations).toContain(lockedRid);
	expect((await call("PUT", "/debug/v2/integrations/locked")).integrations).toContain(lockedRid);
	expect((await call("PUT", "/debug/integration/unquarantine", { datasourceRid: lockedRid })).unquarantined).toEqual([lockedRid]);
	expect((await call("PUT", "/debug/integrations/locked")).integrations).not.toContain(lockedRid);
	expect((await call("PUT", "/debug/subscriptions/loadFeeds", { datasourceRid })).feeds[0].feeds).toEqual(["f0"]);
	expect((await call("PUT", "/debug/editFeeds", { datasourceRid, feeds: ["f1", "f2"] })).updated).toEqual([datasourceRid]);
	const changes = (await call("PUT", `/debug/spec/history/${encodeURIComponent(datasourceRid)}`)).changes;
	expect(changes.map((c: { configuration: { feeds: string[] } }) => c.configuration.feeds)).toEqual([["f0"], ["f1", "f2"]]);
	expect((await call("PUT", "/debug/subscriptions/loadFeeds", { datasourceRid })).feeds[0].feeds).toEqual(["f1", "f2"]);
	const resubmitted = await call("PUT", "/debug/flink-jobs/resubmit", { datasourceRids: [datasourceRid, lockedRid] });
	expect(resubmitted.jobs.map((job: { datasourceRid: string; state: string; observationCount: number }) => [job.datasourceRid, job.state, job.observationCount])).toEqual([[datasourceRid, "COMPLETED", 2], [lockedRid, "COMPLETED", 2]]);
	const again = await call("PUT", "/debug/flink-jobs/resubmit", { integrationRid });
	expect(again.jobs[0].attempts).toBe(2);
	expect(again.jobs[0].jobId).not.toBe(resubmitted.jobs[0].jobId);
	const [stored] = await pg`select attempts, state from geotime_flink_jobs where datasource_rid = ${datasourceRid}`;
	expect(stored).toEqual({ attempts: 2, state: "COMPLETED" });
	await pg`update geotime_datasources set configuration = configuration || '{"locked":true}'::jsonb where datasource_rid = ${lockedRid}`;
	const failedJob = (await call("PUT", "/debug/flink-jobs/resubmit", { datasourceRid: lockedRid })).jobs[0];
	expect(failedJob).toMatchObject({ datasourceRid: lockedRid, attempts: 2, state: "FAILED", error: "integration is locked" });
	await call("PUT", "/debug/flink-jobs/resubmit", { datasourceRid: "ri.geotime.main.datasource.none" }, 404);
	const reset = await call("PUT", "/debug/migration/legacy-geotracker-feed-reaper/reset");
	expect(reset.pendingDatasources).toContain(datasourceRid);
	expect(reset.pendingDatasources).not.toContain(lockedRid);
	const reset2 = await call("PUT", "/debug/migration/legacy-geotracker-feed-reaper/reset");
	expect(reset2.generation).toBe(reset.generation + 1);
	expect(reset2.previousResetAt).toBe(reset.resetAt);
	expect((await kvGet<{ generation: number }>("geotime-debug", "legacy-geotracker-feed-reaper"))?.generation).toBe(reset2.generation);
	await call("PUT", "/debug/trace", { datasourceRid }, 400);
	registerStream({ viewRid: "ri.foundry.main.view.debug-019", datasetRid, branch: "master", createdBy: "admin", createdAt: new Date().toISOString(), isActive: true, settings: { partitionsCount: 1 } });
	appendRecords("ri.foundry.main.view.debug-019", 0, [{ trackId: "t1" }, { trackId: "t2" }]);
	expect((await call("GET", "/debug/consume/ri.foundry.main.view.debug-019?messages=1")).messages).toHaveLength(1);
	await userContext.run({ id: "u2", username: "viewer", displayName: "Viewer", email: "v@example.com", isAdmin: false }, () =>
		call("GET", "/debug/cache/observations", {}, 403),
	);
	await userContext.run({ id: "u2", username: "viewer", displayName: "Viewer", email: "v@example.com", isAdmin: false }, async () => {
		await call("PUT", "/debug/flink-jobs/resubmit", { datasourceRid }, 403);
		await call("PUT", "/debug/migration/legacy-geotracker-feed-reaper/reset", {}, 403);
	});
	expect((await call("DELETE", "/debug/integration", { integrationRid })).deleted).toEqual([datasourceRid]);
});
