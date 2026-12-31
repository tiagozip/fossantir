import { afterAll, expect, test } from "bun:test";
import { migrate } from "../db";
import { getJob } from "../lib/compute";
import { runTraining } from "../lib/model-studio-runner";
import * as store from "../lib/store";
import { setTrainingRunner, trainingRunner } from "../lib/training-runner";
import { fakeModal } from "./compute-fake-modal";

await migrate();
process.env.FOSSANTIR_COMPUTE_POLL_MS = "10";
const original = await trainingRunner();

const modal = fakeModal();

afterAll(async () => {
	modal.restore();
	await setTrainingRunner(original);
});

const makeDataset = (csv: string) => {
	const datasetRid = `ri.foundry.main.dataset.compute-${crypto.randomUUID()}`;
	const now = new Date().toISOString();
	store.resources.push({
		rid: datasetRid,
		name: "compute-dataset",
		type: "dataset",
		parent: "ri.compass.main.folder.root",
		createdBy: "test",
		createdAt: now,
		updatedAt: now,
		schema: { fields: ["a", "b", "target"].map((name) => ({ name, type: "DOUBLE" })) },
	});
	const transactionRid = `ri.foundry.main.transaction.${crypto.randomUUID()}`;
	store.transactions.push({
		rid: transactionRid,
		datasetRid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: now,
		closedAt: now,
	});
	store.files.push({ datasetRid, transactionRid, path: "data.csv", sizeBytes: csv.length, content: csv });
	return datasetRid;
};

const csv = `a,b,target\n${Array.from({ length: 40 }, (_, i) => {
	const a = (i * 7) % 11;
	const b = (i * 5) % 13;
	return `${a},${b},${2 * a + 3 * b}`;
}).join("\n")}\n`;

const config = (rid: string) => ({
	inputs: { trainingData: { dataset: { rid, columnMapping: { target_column: ["target"] } } } },
	customConfig: { grid: { features: [["a"], ["a", "b"]] }, folds: 2 },
});

test("a remote training runner ships the bundled trainer and returns the same model as local", async () => {
	const rid = makeDataset(csv);
	await setTrainingRunner("local");
	const local = await runTraining("TABULAR_REGRESSION", config(rid));
	const before = modal.jobs.size;
	await setTrainingRunner("modal");
	const remote = await runTraining("TABULAR_REGRESSION", config(rid));
	expect(remote.runner).toBe("modal");
	expect(modal.jobs.size).toBe(before + 1);
	expect(remote.settings?.map((s) => s.rank)).toEqual(local.settings?.map((s) => s.rank));
	expect(remote.model.metrics.r2).toBeCloseTo(local.model.metrics.r2, 10);
	expect(remote.model.metrics.r2).toBeGreaterThan(0.99);
	const { getExperiment } = await import("../lib/model-studio-runner");
	const run = await getExperiment(remote.experimentRid as string);
	const job = await getJob(run?.computeJobId as string);
	expect(job?.provider).toBe("modal");
	expect(job?.workload).toBe("training");
	expect(job?.logs).toContain("trained 2 settings");
});

test("a failing remote trainer surfaces the job error on the run", async () => {
	const rid = makeDataset("a,b,target\n1,2,3\n");
	await setTrainingRunner("modal");
	await expect(runTraining("TABULAR_REGRESSION", config(rid))).rejects.toThrow(
		/modal training job failed[\s\S]*two rows/,
	);
});
