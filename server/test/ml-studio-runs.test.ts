import { expect, test } from "bun:test";
import {
	cancelExperiment,
	getExperiment,
	listExperiments,
	runTraining,
	settleExperiment,
	startExperiment,
} from "../lib/model-studio-runner";
import * as store from "../lib/store";

const makeDataset = (csv: string, fields: string[]) => {
	const datasetRid = `ri.foundry.main.dataset.runs-${crypto.randomUUID()}`;
	const now = new Date().toISOString();
	store.resources.push({
		rid: datasetRid,
		name: "runs-dataset",
		type: "dataset",
		parent: "ri.compass.main.folder.root",
		createdBy: "test",
		createdAt: now,
		updatedAt: now,
		schema: { fields: fields.map((name) => ({ name, type: "DOUBLE" })) },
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
	store.files.push({
		datasetRid,
		transactionRid,
		path: "data.csv",
		sizeBytes: csv.length,
		content: csv,
	});
	return datasetRid;
};

const rowsCsv = (count: number) =>
	`a,b,target\n${Array.from({ length: count }, (_, i) => {
		const a = (i * 7) % 11;
		const b = (i * 5) % 13;
		return `${a},${b},${2 * a + 3 * b}`;
	}).join("\n")}\n`;

const configOf = (
	datasetRid: string,
	target: string,
	custom: Record<string, unknown> = {},
) => ({
	inputs: {
		trainingData: {
			dataset: {
				rid: datasetRid,
				columnMapping: { target_column: [target] },
			},
		},
	},
	customConfig: custom,
});

const poll = async (rid: string) => {
	for (let i = 0; i < 400; i++) {
		const run = await getExperiment(rid);
		if (run && !["QUEUED", "RUNNING"].includes(run.status)) return run;
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
	throw new Error("run did not finish");
};

const bigGrid = {
	grid: {
		maxTrainRows: [10, 20, 30, 40, 50, 60],
		features: [["a"], ["b"], ["a", "b"]],
	},
	folds: 5,
};

test("a grid run records metrics per setting and picks the best model", async () => {
	const rid = makeDataset(rowsCsv(60), ["a", "b", "target"]);
	const started = await startExperiment(
		"TABULAR_REGRESSION",
		configOf(rid, "target", {
			grid: { features: [["a"], ["a", "b"], ["b"]] },
			folds: 3,
			seed: 7,
		}),
	);
	expect(started.status).toBe("QUEUED");
	expect(started.queuedAt).toBeTruthy();
	const run = await poll(started.rid);
	expect(run.status).toBe("SUCCEEDED");
	expect(run.progress).toBe(1);
	expect(run.startedAt).toBeTruthy();
	expect(run.finishedAt).toBeTruthy();
	expect(run.rows).toBe(60);
	expect(run.settings).toHaveLength(3);
	for (const setting of run.settings) {
		expect(setting.validation.rmse).toBeGreaterThanOrEqual(0);
		expect(setting.crossValidation?.folds).toHaveLength(3);
		expect(setting.crossValidation?.mean.rmse).toBeGreaterThanOrEqual(0);
	}
	expect(run.best?.index).toBe(1);
	expect(run.best?.params.features).toEqual(["a", "b"]);
	expect(run.best?.metrics.r2).toBeGreaterThan(0.99);
	expect(run.best?.metrics.cv_rmse).toBeLessThan(0.1);
	expect(run.settings.find((s) => s.index === 1)?.rank).toBe(1);
	expect(run.settings.map((s) => s.rank).sort()).toEqual([1, 2, 3]);
	expect(run.best?.model.kind).toBe("linear");
	expect((await listExperiments()).some((item) => item.rid === run.rid)).toBe(
		true,
	);
});

test("the same seed gives the same split and metrics", async () => {
	const rid = makeDataset(rowsCsv(40), ["a", "b", "target"]);
	const config = configOf(rid, "target", {
		grid: { features: [["a"], ["b"]] },
		seed: 3,
	});
	const first = await poll(
		(await startExperiment("TABULAR_REGRESSION", config)).rid,
	);
	const second = await poll(
		(await startExperiment("TABULAR_REGRESSION", config)).rid,
	);
	expect(second.settings.map((s) => s.validation)).toEqual(
		first.settings.map((s) => s.validation),
	);
});

test("a missing column fails the run with a message", async () => {
	const rid = makeDataset(rowsCsv(20), ["a", "b", "target"]);
	const run = await poll(
		(await startExperiment("TABULAR_REGRESSION", configOf(rid, "nope"))).rid,
	);
	expect(run.status).toBe("FAILED");
	expect(run.error).toContain('column "nope"');
	expect(run.finishedAt).toBeTruthy();
	expect(run.best).toBeNull();
	await expect(
		runTraining("TABULAR_REGRESSION", configOf(rid, "nope")),
	).rejects.toThrow('column "nope"');
});

test("an empty dataset fails the run", async () => {
	const rid = makeDataset("a,b,target\n", ["a", "b", "target"]);
	const run = await poll(
		(await startExperiment("TABULAR_REGRESSION", configOf(rid, "target"))).rid,
	);
	expect(run.status).toBe("FAILED");
	expect(run.error).toContain("no rows");
});

test("a bad grid parameter fails before training", async () => {
	const rid = makeDataset(rowsCsv(20), ["a", "b", "target"]);
	const run = await startExperiment(
		"TABULAR_REGRESSION",
		configOf(rid, "target", { grid: { depth: [1, 2] } }),
	);
	expect(run.status).toBe("FAILED");
	expect(run.error).toContain("depth");
});

test("a run can be cancelled while queued", async () => {
	const rid = makeDataset(rowsCsv(80), ["a", "b", "target"]);
	const queued = await startExperiment(
		"TABULAR_REGRESSION",
		configOf(rid, "target", bigGrid),
	);
	await cancelExperiment(queued.rid);
	const run = await poll(queued.rid);
	expect(run.status).toBe("CANCELLED");
	expect(run.best).toBeNull();
});

test("a run can be cancelled while running", async () => {
	const rid = makeDataset(rowsCsv(80), ["a", "b", "target"]);
	const running = await startExperiment(
		"TABULAR_REGRESSION",
		configOf(rid, "target", bigGrid),
	);
	for (let i = 0; i < 1000 && running.progress === 0; i++)
		await new Promise((resolve) => setTimeout(resolve, 1));
	expect(running.status).toBe("RUNNING");
	await cancelExperiment(running.rid);
	const run = await settleExperiment(running.rid);
	expect(run?.status).toBe("CANCELLED");
	expect(run?.progress).toBeLessThan(1);
	expect(run?.finishedAt).toBeTruthy();
});

test("runTraining keeps its signature and returns the best model", async () => {
	const rid = makeDataset(rowsCsv(30), ["a", "b", "target"]);
	const result = await runTraining(
		"TABULAR_REGRESSION",
		configOf(rid, "target", { grid: { features: [["a"], ["a", "b"]] } }),
	);
	expect(result.runner).toBe("local");
	expect(result.rows).toBe(30);
	expect(result.settings).toHaveLength(2);
	expect(result.model.metrics.r2).toBeGreaterThan(0.99);
});
