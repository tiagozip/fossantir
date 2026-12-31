import { expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { buildRuns, saveBuildRuns } from "../lib/build-runs";
import { setDependencies } from "../lib/dependency-graph";
import { resources } from "../lib/store";
import build2 from "../services/build2";

const query = async (body: unknown) => {
	const url = new URL("http://localhost/build2/api/query");
	const response = await build2.handle({ method: "POST", path: url.pathname, url, req: new Request(url, { method: "POST" }), body: async () => body });
	expect(response?.status).toBe(200);
	return (response as Response).json();
};

test("query computation filters persisted build runs and computes lineage for requested datasets", async () => {
	const datasets = resources.filter((r) => r.type === "dataset");
	expect(datasets.length).toBeGreaterThan(1);
	const first = datasets[0].rid;
	const second = datasets[1].rid;
	const buildRid = `ri.foundry.main.build.${crypto.randomUUID()}`;
	const jobRid = `ri.foundry.main.job.${crypto.randomUUID()}`;
	buildRuns.push({ buildRid, jobRid, datasetRid: first, branch: "master", status: "SUCCEEDED", startedAt: new Date().toISOString(), finishedAt: new Date().toISOString() });
	await saveBuildRuns();
	expect(await kvGet<Array<{ buildRid: string }>>("build2", "runs")).toContainEqual(expect.objectContaining({ buildRid }));
	await setDependencies(second, [{ rid: first }]);
	const matching = await query({ datasetRids: [first], buildRids: [buildRid], status: "SUCCEEDED" });
	expect(matching.builds).toHaveLength(1);
	expect(matching.builds[0].buildRid).toBe(buildRid);
	expect(matching.jobs[0].jobRid).toBe(jobRid);
	expect(matching.edges).toContainEqual({ from: first, to: second, kind: "explicit" });
	expect(matching.policies[first].defaultBuildPolicy.type).toBe("always");
	const different = await query({ datasetRids: [second], buildRids: [buildRid] });
	expect(different.builds).toEqual([]);
	expect((await query({ datasetRids: [first], buildRids: [buildRid], pageOffset: 1 })).builds).toEqual([]);
	expect((await query({ datasetRids: [first], buildRids: [buildRid], status: "FAILED" })).builds).toEqual([]);
	expect((await query({ datasetRids: [first], buildRids: [buildRid], branch: "other" })).builds).toEqual([]);
	const policies = await kvGet<Record<string, unknown>>("build2", "policies") ?? {};
	const policy = { defaultBuildPolicy: { type: "never", never: {} }, branchBuildPolicies: {} };
	await kvSet("build2", "policies", { ...policies, [first]: policy });
	expect((await query({ datasetRid: first, buildRids: [buildRid] })).policies[first]).toEqual(policy);
	await kvSet("build2", "policies", policies);
	buildRuns.splice(buildRuns.findIndex((run) => run.buildRid === buildRid), 1);
	await saveBuildRuns();
});
