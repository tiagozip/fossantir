import { beforeAll, expect, test } from "bun:test";
import { execute } from "../query/executor";
import { scan } from "../query/plan";
import { branches, files, resources, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { settleTraining } from "../services/models";
import { settleBatchInference } from "../services/ml-batch-inference";

await loadServices();

const call = async (path: string, method: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		body: payload ? JSON.stringify(payload) : undefined,
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return {
		status: response.status,
		value: await response.json(),
	};
};

const base = "/foundry-ml-live/api/batchInference";
const rows = 5000;
const modelRid = `ri.models.main.model.batch-${crypto.randomUUID()}`;
const inputRid = `ri.foundry.main.dataset.batch-in-${crypto.randomUUID()}`;
const outputRid = `ri.foundry.main.dataset.batch-out-${crypto.randomUUID()}`;
const renamedRid = `ri.foundry.main.dataset.batch-renamed-${crypto.randomUUID()}`;
const emptyOutRid = `ri.foundry.main.dataset.batch-empty-${crypto.randomUUID()}`;

const addDataset = (rid: string, csv?: string) => {
	const time = new Date().toISOString();
	resources.push({
		rid,
		name: rid.split(".").at(-1) as string,
		type: "dataset",
		parent: "ri.compass.main.folder.root",
		createdBy: "test",
		createdAt: time,
		updatedAt: time,
		schema: { fields: [] },
	});
	branches.push({
		id: "master",
		rid: `ri.foundry-catalog.main.branch.${crypto.randomUUID()}`,
		datasetRid: rid,
		parentBranchId: null,
		createdAt: time,
	});
	if (!csv) return;
	const transactionRid = `ri.foundry.main.transaction.${crypto.randomUUID()}`;
	transactions.push({
		rid: transactionRid,
		datasetRid: rid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: time,
		closedAt: time,
	});
	files.push({
		datasetRid: rid,
		transactionRid,
		path: "data.csv",
		sizeBytes: Buffer.byteLength(csv),
		content: csv,
	});
};

const truth = (a: number, b: number) => 3 * a - 2 * b + 5;
const point = (index: number) => ({
	a: (index * 7) % 101,
	b: (index * 13) % 53,
});

const csvOf = (header: string[], pick: (index: number) => number[]) =>
	`${[header.join(","), ...Array.from({ length: rows }, (_, i) => `${i},${pick(i).join(",")}`)].join("\n")}\n`;

const outputRows = async (rid: string) => {
	const result = await execute(scan(rid), { maxRows: 0 });
	return {
		names: result.columns.map((c) => c.name),
		rows: result.rows as unknown[][],
	};
};

beforeAll(async () => {
	const training = csvOf(["id", "a", "b", "y"], (i) => {
		const { a, b } = point(i);
		return [a, b, truth(a, b)];
	});
	const trainRid = `ri.foundry.main.dataset.batch-train-${crypto.randomUUID()}`;
	addDataset(trainRid, training);
	addDataset(inputRid, csvOf(["id", "a", "b"], (i) => {
		const { a, b } = point(i + 3);
		return [a, b];
	}));
	addDataset(renamedRid, csvOf(["id", "x1", "x2"], (i) => {
		const { a, b } = point(i + 3);
		return [a, b];
	}));
	addDataset(outputRid);
	addDataset(emptyOutRid);

	const studio = (await call("/models/api/studio", "POST", { name: "batch studio" })).value.modelStudio;
	const config = (await call(`/models/api/studio/${studio.rid}/config`, "POST", { name: "batch config" })).value.config;
	await call(`/models/api/studio/${studio.rid}/config/${config.rid}`, "POST", {
		trainerId: "ri.models..trainer.tabular-regression",
		workerConfig: {
			inputs: {
				trainingData: {
					dataset: {
						rid: trainRid,
						columnMapping: { target_column: ["y"], feature_columns: ["a", "b"] },
					},
				},
			},
			outputs: { model: { model: { modelRid } } },
			customConfig: { presets: "medium_quality", metric: "mean_squared_error", time_limit: 7200 },
		},
	});
	await call(`/models/api/studio/${studio.rid}/config/${config.rid}/launch/v2`, "POST", {});
	await settleTraining();
});

test("batch job predicts a 5k row dataset and commits the output", async () => {
	const created = await call(base, "POST", {
		modelRid,
		inputDatasetRid: inputRid,
		branch: "master",
		outputDatasetRid: outputRid,
		featureMapping: {},
		outputColumn: "prediction",
		chunkSize: 700,
	});
	expect(created.status).toBe(200);
	expect(created.value.status).toBe("QUEUED");
	await settleBatchInference();

	const job = (await call(`${base}/${created.value.rid}`, "GET")).value;
	expect(job.status).toBe("SUCCEEDED");
	expect(job.rowsTotal).toBe(rows);
	expect(job.rowsProcessed).toBe(rows);
	expect(job.progress).toBe(1);
	expect(job.transactionRid).toStartWith("ri.foundry-catalog.main.transaction.");
	expect(job.modelVersionRid).toStartWith("ri.models.main.model-version.");

	const listed = (await call(base, "GET")).value.values;
	expect(listed.map((item: { rid: string }) => item.rid)).toContain(job.rid);

	const out = await outputRows(outputRid);
	expect(out.names).toEqual(["id", "a", "b", "prediction"]);
	expect(out.rows).toHaveLength(rows);
	const direct = (
		await call(`/models/api/models/${encodeURIComponent(modelRid)}/predict`, "POST", {
			rows: out.rows.slice(0, 200).map((row) => ({ a: row[1], b: row[2] })),
		})
	).value.predictions as number[];
	const sorted = [...out.rows].sort((x, y) => Number(x[0]) - Number(y[0]));
	sorted.forEach((row, index) => {
		const { a, b } = point(Number(row[0]) + 3);
		expect(Number(row[1])).toBe(a);
		expect(Math.abs(Number(row[3]) - truth(a, b))).toBeLessThan(1e-3);
		if (index < 200) expect(Number(row[3])).toBeCloseTo(Number(direct[out.rows.findIndex((r) => r[0] === row[0])]), 9);
	});
});

test("feature mapping reads differently named columns", async () => {
	const created = (
		await call(base, "POST", {
			modelRid,
			inputDatasetRid: renamedRid,
			outputDatasetRid: emptyOutRid,
			featureMapping: { a: "x1", b: "x2" },
			outputColumn: "score",
		})
	).value;
	await settleBatchInference();
	const job = (await call(`${base}/${created.rid}`, "GET")).value;
	expect(job.status).toBe("SUCCEEDED");
	const out = await outputRows(emptyOutRid);
	expect(out.names).toEqual(["id", "x1", "x2", "score"]);
	const first = out.rows.find((row) => Number(row[0]) === 0) as unknown[];
	expect(Math.abs(Number(first[3]) - truth(Number(first[1]), Number(first[2])))).toBeLessThan(1e-3);
});

test("a missing feature column fails the job", async () => {
	const created = (
		await call(base, "POST", {
			modelRid,
			inputDatasetRid: renamedRid,
			outputDatasetRid: emptyOutRid,
			outputColumn: "score2",
		})
	).value;
	await settleBatchInference();
	const job = (await call(`${base}/${created.rid}`, "GET")).value;
	expect(job.status).toBe("FAILED");
	expect(job.error).toContain("missing columns: a, b");
	expect(job.transactionRid).toBeNull();
});

test("cancel stops a running job before it commits", async () => {
	const before = transactions.filter((t) => t.datasetRid === outputRid).length;
	const created = (
		await call(base, "POST", {
			modelRid,
			inputDatasetRid: inputRid,
			outputDatasetRid: outputRid,
			outputColumn: "cancelled",
			chunkSize: 50,
		})
	).value;
	const canceled = await call(`${base}/${created.rid}/cancel`, "POST");
	expect(canceled.status).toBe(200);
	expect(canceled.value.status).toBe("CANCELED");
	expect(canceled.value.transactionRid).toBeNull();
	expect(transactions.filter((t) => t.datasetRid === outputRid).length).toBe(before);
	const again = await call(`${base}/${created.rid}/cancel`, "POST");
	expect(again.status).toBe(409);
});

test("invalid requests and unknown jobs are rejected", async () => {
	expect((await call(base, "POST", { modelRid })).status).toBe(400);
	const missingDataset = await call(base, "POST", {
		modelRid,
		inputDatasetRid: "ri.foundry.main.dataset.nope",
		outputDatasetRid: outputRid,
		outputColumn: "p",
	});
	expect(missingDataset.status).toBe(400);
	expect((await call(`${base}/ri.nope`, "GET")).status).toBe(404);
	const unknownModel = (
		await call(base, "POST", {
			modelRid: "ri.models.main.model.never-trained",
			inputDatasetRid: inputRid,
			outputDatasetRid: outputRid,
			outputColumn: "p",
		})
	).value;
	await settleBatchInference();
	const job = (await call(`${base}/${unknownModel.rid}`, "GET")).value;
	expect(job.status).toBe("FAILED");
	expect(job.error).toContain("no trained versions");
});

test("batch inference runs on the provider picked for the workload", async () => {
	const { setWorkloadProvider, getJob } = await import("../lib/compute");
	const { fakeModal } = await import("./compute-fake-modal");
	process.env.FOSSANTIR_COMPUTE_POLL_MS = "10";
	const remoteOut = `ri.foundry.main.dataset.batch-remote-${crypto.randomUUID()}`;
	addDataset(remoteOut);
	const modal = fakeModal();
	await setWorkloadProvider("batch-inference", "modal");
	try {
		const created = await call(base, "POST", {
			modelRid,
			inputDatasetRid: inputRid,
			branch: "master",
			outputDatasetRid: remoteOut,
			featureMapping: {},
			outputColumn: "prediction",
			chunkSize: 2000,
		});
		await settleBatchInference();
		const job = (await call(`${base}/${created.value.rid}`, "GET")).value;
		expect(job.status).toBe("SUCCEEDED");
		expect(job.rowsProcessed).toBe(rows);
		expect((await getJob(job.computeJobId))?.provider).toBe("modal");
		expect(modal.jobs.size).toBeGreaterThan(0);
		const out = await outputRows(remoteOut);
		expect(out.names).toEqual(["id", "a", "b", "prediction"]);
		for (const row of out.rows.slice(0, 50)) {
			const { a, b } = point(Number(row[0]) + 3);
			expect(Math.abs(Number(row[3]) - truth(a, b))).toBeLessThan(1e-3);
		}
	} finally {
		await setWorkloadProvider("batch-inference", "local");
		modal.restore();
	}
});
