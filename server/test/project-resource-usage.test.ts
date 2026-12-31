import { expect, test } from "bun:test";
import { buildRuns, saveBuildRuns } from "../lib/build-runs";
import { commitCsv, createDatasetAt } from "../lib/dataset-write";
import { flush, me, resources } from "../lib/store";
import usage from "../services/usage-aggregator";

const call = async (path: string, data?: unknown) => {
	const url = new URL(`http://localhost/usage-aggregator/api${path}`);
	const method = data === undefined ? "GET" : "POST";
	const response = await usage.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => data });
	if (!response) throw new Error(`Unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("project usage totals and Resource Management buckets measure runs and storage without cross-project leakage", async () => {
	const suffix = crypto.randomUUID();
	const name = `Usage-${suffix}`;
	const project = `ri.compass.main.folder.${suffix}`;
	const timestamp = new Date().toISOString();
	const day = `${timestamp.slice(0, 10)}T00:00:00.000Z`;
	resources.push({ rid: project, name, type: "compass-project", parent: null, createdBy: me.id, createdAt: timestamp, updatedAt: timestamp });
	const datasetRid = createDatasetAt(`/${name}/Measured`);
	const outside = createDatasetAt(`/Home/Outside-${suffix}`);
	const csv = "id,value\n1,alpha\n2,beta\n";
	const fields = [{ name: "id", type: "INTEGER", nullable: false }, { name: "value", type: "STRING", nullable: false }];
	const txn = commitCsv(datasetRid, "master", "SNAPSHOT", csv, fields);
	commitCsv(outside, "master", "SNAPSHOT", csv.repeat(2), fields);
	const run = {
		buildRid: `ri.foundry.main.build.${suffix}`,
		jobRid: `ri.foundry.main.job.${suffix}`,
		datasetRid,
		branch: "master",
		status: "SUCCEEDED" as const,
		startedAt: `${timestamp.slice(0, 10)}T01:00:00.000Z`,
		finishedAt: `${timestamp.slice(0, 10)}T01:02:30.000Z`,
		transactionRid: txn,
	};
	const unrelated = { ...run, datasetRid: outside, buildRid: `${run.buildRid}-outside`, transactionRid: undefined };
	const pending = { ...run, status: "RUNNING" as const, buildRid: `${run.buildRid}-pending`, transactionRid: undefined };
	buildRuns.push(run, unrelated, pending);
	await saveBuildRuns();
	await flush();
	try {
		const result = await call(`/projects/${project}/usage`);
		expect(result.projectRid).toBe(project);
		expect(result.totals.computeSeconds).toBe(150);
		expect(result.totals.storageBytes).toBe(Buffer.byteLength(csv));
		expect(await call(`/usage/granular/project/${project}`, { period: "DAILY" })).toEqual({
			batchCompute: { data: { [day]: 150 } },
			catalogStorage: { data: { [day]: Buffer.byteLength(csv) } },
		});
		expect((await call(`/usage/granular/dataset/${datasetRid}`, { period: "DAILY" })).batchCompute.data[day]).toBe(150);
	} finally {
		for (const entry of [run, unrelated, pending]) buildRuns.splice(buildRuns.indexOf(entry), 1);
		await saveBuildRuns();
	}
});
