import { expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (method: string, path: string, payload?: unknown) => {
 const url = new URL(`http://localhost/foundry-ml/api${path}`);
 const request = new Request(url, { method, body: payload === undefined ? undefined : JSON.stringify(payload) });
 const response = await dispatch(request, url, url.pathname);
 if (!response) throw new Error(`Unhandled ${method} ${url.pathname}`);
 return response;
};

test("v2 returns all matching values without a v1 page token", async () => {
 const inputDatasetRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
 const values = Array.from({ length: 101 }, (_, i) => ({ metric: `metric-${i}`, metricType: "NUMERIC", subsetUuid: "all", value: i }));
 const post = await call("POST", "/metrics/v1/values", {
  inputDatasetRid,
  metricSetDatasetRid: inputDatasetRid,
  metricSetTransactionRid: "metrics-tx",
  model: { type: "submission", submission: { objectiveRid: "objective", submissionRid: "submission" } },
  values,
 });
 expect(post.status).toBe(200);
 const firstPage = await call("POST", "/metrics/v1/values/query", { inputDatasetRid });
 expect(firstPage.status).toBe(200);
 expect(await firstPage.json()).toMatchObject({ values: expect.any(Array), nextPageStartToken: "100" });
 const all = await call("POST", "/metrics/v1/values/v2/query", { inputDatasetRid });
 expect(all.status).toBe(200);
 const result = await all.json();
 expect(result.values.map((item: { value: number }) => item.value)).toEqual(values.map(({ value }) => value));
});

test("metric sets are posted, indexed, queried, loaded and cleaned by input dataset", async () => {
 const inputDatasetRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
 const metricSetDatasetRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
 const metricSetTransactionRid = `ri.foundry.main.transaction.${crypto.randomUUID()}`;
 const model = { type: "submission", submission: { objectiveRid: "objective", submissionRid: "submission" } };
 const subset = { uuid: "all", structuredName: { type: "propertyFiltersV1", propertyFiltersV1: {} } };
 const payload = { metricSetDatasetRid, metricSetTransactionRid, inputDatasetRid, inputDatasetBranch: "master", inputDatasetTransactionRid: "input-tx", model, values: [{ metric: "loss", metricType: "NUMERIC", subset, value: { type: "double", double: 0.25 } }, { metric: "accuracy", metricType: "NUMERIC", subset, value: { type: "double", double: 0.9 } }, { metric: "legacy", metricType: "LEGACY_BP_CHART", subset, value: { type: "string", string: "chart" } }] };
 expect((await (await call("POST", "/metrics/v1/values", payload)).json()).metricCount).toBe(3);
 expect((await (await call("GET", `/metrics/v1/values/dataset/${metricSetDatasetRid}/transaction/${metricSetTransactionRid}`)).json()).values).toHaveLength(3);
 const query = await (await call("POST", "/metrics/v1/values/query", { inputDataset: { type: "datasetAndTransaction", datasetAndTransaction: { datasetRid: inputDatasetRid, transactionRid: "input-tx" } }, model })).json();
 expect(query.values.map((value: { metric: string }) => value.metric)).toEqual(["loss", "accuracy", "legacy"]);
 const branchQuery = await (await call("POST", "/metrics/v1/values/query", { inputDataset: { type: "datasetAndBranch", datasetAndBranch: { datasetRid: inputDatasetRid, branchName: "master" } }, model })).json();
 expect(branchQuery.values).toHaveLength(3);
 const otherBranch = await (await call("POST", "/metrics/v1/values/query", { inputDataset: { type: "datasetAndBranch", datasetAndBranch: { datasetRid: inputDatasetRid, branchName: "other" } }, model })).json();
 expect(otherBranch.values).toEqual([]);
 expect((await (await call("POST", "/metrics/v1/values/v2/query", { inputDatasetRid, inputDatasetBranch: "master", inputDatasetTransactionRid: "input-tx", model, metrics: ["accuracy"] })).json()).values[0].value.double).toBe(0.9);
 expect(await (await call("POST", "/metrics/v1/inputDataset/transactions", { inputDatasetRid })).json()).toEqual({ transactions: ["input-tx"] });
 expect((await (await call("GET", `/metrics/v1/subsets/inputDataset/${inputDatasetRid}/subsetNames`)).json()).values).toEqual([subset]);
 expect((await (await call("GET", `/metrics/v1/subsets/inputDataset/${inputDatasetRid}/subsetMetricPairs`)).json()).values).toHaveLength(3);
 expect((await (await call("GET", `/metrics/v1/subsets/inputDataset/${inputDatasetRid}/subsetMetricPairs?includeLegacy=false`)).json()).values.map((pair: { metric: string }) => pair.metric)).toEqual(["loss", "accuracy"]);
 await kvSet("model-metric-index", inputDatasetRid, { subsets: [], pairs: [] });
 expect((await (await call("GET", `/metrics/v1/subsets/inputDataset/${inputDatasetRid}/subsetMetricPairs`)).json()).values).toEqual([]);
 expect((await (await call("POST", `/metrics/v1/subsets/inputDataset/${inputDatasetRid}/reindex`)).json()).pairs).toHaveLength(3);
 expect((await (await call("GET", `/metrics/v1/subsets/inputDataset/${inputDatasetRid}/subsetMetricPairs`)).json()).values.map((pair: { metric: string }) => pair.metric)).toEqual(["loss", "accuracy", "legacy"]);
 expect((await (await call("POST", "/metrics/v1/values/query?includeLegacy=false", { inputDatasetRid, model })).json()).values.map((value: { metric: string }) => value.metric)).toEqual(["loss", "accuracy"]);
 expect((await (await call("POST", "/metrics/v1/values/query", { inputDatasetRid, model: { type: "submission", submission: { objectiveRid: "objective", submissionRid: "other" } } })).json()).values).toEqual([]);
 const replacement = { ...payload, values: [{ metric: "precision", metricType: "NUMERIC", subsetUuid: "positive", value: { type: "double", double: 0.75 } }] };
 expect((await (await call("POST", "/metrics/v1/values", replacement)).json()).metricCount).toBe(1);
 expect((await (await call("GET", `/metrics/v1/subsets/inputDataset/${inputDatasetRid}/subsetMetricPairs`)).json()).values).toEqual([{ metric: "precision", metricType: "NUMERIC", subsetUuid: "positive" }]);
 expect((await (await call("POST", "/metrics/v1/values/query", { inputDatasetRid, metrics: ["accuracy"] })).json()).values).toEqual([]);
 const clean = await call("POST", `/metrics/v1/subsets/inputDataset/${inputDatasetRid}/clean`);
 expect(clean.status).toBe(200);
 expect(await clean.json()).toEqual({ removedMetricSets: 1 });
 expect(await kvGet("model-metric-sets", JSON.stringify([metricSetDatasetRid, metricSetTransactionRid]))).toBeUndefined();
 expect(await kvGet("model-metric-index", inputDatasetRid)).toEqual({ subsets: [], pairs: [] });
 expect(await (await call("POST", "/metrics/v1/inputDataset/transactions", { inputDatasetRid })).json()).toEqual({ transactions: [] });
 expect((await (await call("GET", `/metrics/v1/subsets/inputDataset/${inputDatasetRid}/subsetNames`)).json()).values).toEqual([]);
 expect((await (await call("POST", "/metrics/v1/values/query", { inputDatasetRid, model })).json()).values).toEqual([]);
 expect((await call("GET", `/metrics/v1/values/dataset/${metricSetDatasetRid}/transaction/${metricSetTransactionRid}`)).status).toBe(404);
 expect((await call("POST", "/metrics/v1/values", { ...payload, values: [null] })).status).toBe(400);
 expect((await call("POST", "/metrics/v1/values/query", { inputDatasetRid, metrics: "loss" })).status).toBe(400);
 expect((await call("POST", "/metrics/v1/values/v2/query", { inputDatasetRid, subsetUuids: [null] })).status).toBe(400);
});
