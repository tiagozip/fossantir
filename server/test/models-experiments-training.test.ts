import { expect, test } from "bun:test";
import { DuckDBInstance } from "@duckdb/node-api";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as store from "../lib/store";
import { dispatch, loadServices } from "../router";
import { modelExperimentNode, modelExperimentNodes } from "../services/models-experiments";
import { settleTraining } from "../services/models";

await loadServices();

const call = async (path: string, method: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, body: payload ? JSON.stringify(payload) : undefined });
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const value = async (path: string, method: string, payload?: unknown) => (await call(path, method, payload)).json();

const parquetRows = async (bytes: ArrayBuffer) => {
	const dir = await mkdtemp(join(tmpdir(), "exp-test-"));
	const file = join(dir, "x.parquet");
	await writeFile(file, new Uint8Array(bytes));
	const instance = await DuckDBInstance.create(":memory:");
	const connection = await instance.connect();
	const rows = (await connection.runAndReadAll(`select * from read_parquet('${file}')`)).getRowObjectsJson();
	connection.closeSync();
	instance.closeSync();
	await rm(dir, { recursive: true, force: true });
	return rows;
};

test("a model studio training run is readable through the experiment service and graphql", async () => {
	const datasetRid = `ri.foundry.main.dataset.exp-read-${crypto.randomUUID()}`;
	const modelRid = `ri.models.main.model.exp-read-${crypto.randomUUID()}`;
	const now = new Date().toISOString();
	store.resources.push({
		rid: datasetRid,
		name: "exp-read",
		type: "dataset",
		parent: "ri.compass.main.folder.root",
		createdBy: "test",
		createdAt: now,
		updatedAt: now,
		schema: { fields: [{ name: "a", type: "DOUBLE" }, { name: "b", type: "DOUBLE" }, { name: "target", type: "DOUBLE" }] },
	});
	const transactionRid = `ri.foundry.main.transaction.${crypto.randomUUID()}`;
	store.transactions.push({ rid: transactionRid, datasetRid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
	const csv = `a,b,target\n${Array.from({ length: 60 }, (_, i) => `${i % 7},${i % 5},${2 * (i % 7) + 3 * (i % 5) + (i % 3)}`).join("\n")}\n`;
	store.files.push({ datasetRid, transactionRid, path: "data.csv", sizeBytes: csv.length, content: csv });

	const studio = (await value("/models/api/studio", "POST", { name: "Read studio" })).modelStudio;
	const config = (await value(`/models/api/studio/${studio.rid}/config`, "POST", { name: "Read config" })).config;
	await call(`/models/api/studio/${studio.rid}/config/${config.rid}`, "POST", {
		trainerId: "ri.models..trainer.tabular-regression",
		workerConfig: {
			inputs: { trainingData: { dataset: { rid: datasetRid, columnMapping: { target_column: ["target"], feature_columns: ["a", "b"] } } } },
			outputs: { model: { model: { modelRid } } },
			customConfig: { grid: { maxTrainRows: [30, 60] }, folds: 3 },
		},
	});
	await value(`/models/api/studio/${studio.rid}/config/${config.rid}/launch/v2`, "POST", {});
	await settleTraining();
	const run = (await value(`/models/api/studio/${studio.rid}/config/${config.rid}/runs`, "GET")).runs[0];
	expect(run.status).toBe("SUCCEEDED");
	const rid = run.experimentRid as string;

	const nodes = modelExperimentNodes(modelRid, "master");
	expect(nodes.map((item) => item.rid)).toEqual([rid]);
	const node = modelExperimentNode(rid);
	expect(node?.metadata.name).toBe("Read config run 1");
	expect(node?.status.__typename).toBe("ModelExperimentStatus_Committed");
	expect(node?.source.branch).toBe("master");
	const doubles = node?.seriesMetadata.filter((item) => item.type === "DOUBLE_V1").map((item) => item.name) ?? [];
	expect(doubles).toContain("score");
	expect(node?.artifacts.map((item) => item.name).sort()).toEqual(["folds", "settings"]);
	const metric = doubles.find((name) => name !== "score" && !name.startsWith("fold ")) as string;

	const read = await value("/models/api/experiments/series/read/v2", "POST", {
		experiments: [rid],
		series: { [metric]: [{ type: "series", series: {} }, { type: "last", last: {} }, { type: "min", min: {} }], score: [{ type: "paginatedSeries", paginatedSeries: { pageSize: 1, offset: 1 } }] },
	});
	const series = read.experiments[rid].series;
	expect(series[metric].series.type).toBe("doubleV1");
	expect(series[metric].series.doubleV1.series.map((point: any) => point.step)).toEqual([0, 1]);
	expect(series[metric].last.doubleV1.step).toBe(1);
	expect(typeof series[metric].min.doubleV1.value).toBe("number");
	expect(series.score.paginatedSeries.totalSeriesValues).toBe(2);
	expect(series.score.paginatedSeries.series.doubleV1.series).toHaveLength(1);

	const table = await call("/models/api/experiments/artifacts/table/read", "POST", { experimentRid: rid, artifactName: "settings", format: "JSON" });
	expect(table.headers.get("content-type")).toBe("application/octet-stream");
	const rows = JSON.parse(await table.text());
	expect(rows).toHaveLength(2);
	expect(rows.map((row: any) => row.maxTrainRows).sort()).toEqual([30, 60]);
	expect(rows[0]).toHaveProperty(metric);

	const folds = JSON.parse(await (await call("/models/api/experiments/artifacts/table/read", "POST", { experimentRid: rid, artifactName: "folds" })).text());
	expect(folds).toHaveLength(3);

	const asCsv = await (await call("/models/api/experiments/artifacts/table/read", "POST", { experimentRid: rid, artifactName: "settings", format: "CSV" })).text();
	expect(asCsv.split("\n")[0]).toContain("maxTrainRows");
	const asParquet = await parquetRows(await (await call("/models/api/experiments/artifacts/table/read", "POST", { experimentRid: rid, artifactName: "settings", format: "PARQUET" })).arrayBuffer());
	expect(asParquet).toHaveLength(2);

	const missing = await call("/models/api/experiments/artifacts/table/read", "POST", { experimentRid: rid, artifactName: "nope", format: "JSON" });
	expect(missing.status).toBe(404);

	const points = await parquetRows(await (await call("/models/api/experiments/series/read/parquet", "POST", { experiments: [rid], series: ["score"] })).arrayBuffer());
	expect(points).toHaveLength(2);
	expect(points.every((row: any) => row.series === "score" && row.experimentRid === rid)).toBe(true);

	const listed = await value("/models/api/experiments/list", "POST", { modelRid });
	expect(listed.experiments.map((item: any) => item.rid)).toEqual([rid]);
	expect((await call(`/models/api/experiments/${rid}/log/parameters`, "POST", { parameters: { x: 1 } })).status).toBe(400);
});
