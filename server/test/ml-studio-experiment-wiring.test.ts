import { expect, test } from "bun:test";
import * as store from "../lib/store";
import { dispatch, loadServices } from "../router";
import { experimentNode } from "../services/model-studio-graphql";
import { experimentOfVersion, settleTraining } from "../services/models";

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
		value: response.status === 204 ? undefined : await response.json(),
	};
};

test("a model studio run keeps its experiment and the model version exposes it", async () => {
	const datasetRid = `ri.foundry.main.dataset.studio-exp-${crypto.randomUUID()}`;
	const now = new Date().toISOString();
	store.resources.push({
		rid: datasetRid,
		name: "exp-dataset",
		type: "dataset",
		parent: "ri.compass.main.folder.root",
		createdBy: "test",
		createdAt: now,
		updatedAt: now,
		schema: { fields: [{ name: "a", type: "DOUBLE" }, { name: "b", type: "DOUBLE" }, { name: "target", type: "DOUBLE" }] },
	});
	const transactionRid = `ri.foundry.main.transaction.${crypto.randomUUID()}`;
	store.transactions.push({ rid: transactionRid, datasetRid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
	const csv = `a,b,target\n${Array.from({ length: 40 }, (_, i) => `${i % 7},${i % 5},${2 * (i % 7) + 3 * (i % 5)}`).join("\n")}\n`;
	store.files.push({ datasetRid, transactionRid, path: "data.csv", sizeBytes: csv.length, content: csv });

	const studio = (await call("/models/api/studio", "POST", { name: "Experiment studio" })).value.modelStudio;
	const config = (await call(`/models/api/studio/${studio.rid}/config`, "POST", { name: "Experiment config" })).value.config;
	await call(`/models/api/studio/${studio.rid}/config/${config.rid}`, "POST", {
		trainerId: "ri.models..trainer.tabular-regression",
		workerConfig: {
			inputs: { trainingData: { dataset: { rid: datasetRid, columnMapping: { target_column: ["target"], feature_columns: ["a", "b"] } } } },
			outputs: { model: { model: { modelRid: "ri.models.main.model.exp-wired" } } },
			customConfig: { grid: { maxTrainRows: [20, 40] }, folds: 2 },
		},
	});
	const launched = (await call(`/models/api/studio/${studio.rid}/config/${config.rid}/launch/v2`, "POST", {})).value;
	await settleTraining();
	const run = (await call(`/models/api/studio/${studio.rid}/config/${config.rid}/runs`, "GET")).value.runs[0];
	expect(run.rid).toBe(launched.rid);
	expect(run.status).toBe("SUCCEEDED");
	expect(run.experimentRid).toStartWith("ri.models.main.experiment.");
	expect(run.settings).toHaveLength(2);

	const found = experimentOfVersion(run.modelVersionRid);
	expect(found?.experiment?.rid).toBe(run.experimentRid);

	const node = experimentNode(run.modelVersionRid) as Record<string, any>;
	expect(node.rid).toBe(run.experimentRid);
	expect(node.status.__typename).toBe("ModelExperimentStatus_Succeeded");
	expect(node.parameters.map((p: any) => p.name)).toContain("folds");
	expect(node.parameters.find((p: any) => p.name === "folds").value.longValue).toBe("2");
	expect(node.seriesMetadata.map((s: any) => s.name)).toContain("r2");
	expect(experimentNode("ri.models.main.model-version.unknown")).toBeNull();

	const listed = (await call("/models/api/experiments/list", "POST", { modelRid: "ri.models.main.model.exp-wired" })).value;
	const logged = listed.experiments.find((item: any) => item.rid === run.experimentRid);
	expect(logged.seriesMetadata.find((item: any) => item.name === "r2").size).toBe(2);
	expect(logged.artifacts.map((item: any) => item.name)).toContain("settings");
	const read = (await call("/models/api/experiments/series/read/v2", "POST", {
		experiments: [run.experimentRid],
		series: { r2: [{ pageSize: 10, offset: 0 }] },
	})).value;
	expect(read.experiments[run.experimentRid].series.r2.paginatedSeries.totalSeriesValues).toBe(2);
});
