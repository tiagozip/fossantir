import { beforeAll, expect, test } from "bun:test";
import { removeProvider, saveProvider } from "../lib/llm-providers";
import { branchesOf, byRid, files, txnsOf } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { importedModel } from "../services/model-import";

beforeAll(async () => { await loadServices(); });

const call = async (method: string, path: string, payload?: unknown) => {
 const url = new URL(`http://localhost/foundry-ml/api${path}`);
 const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, ...(method === "GET" ? {} : { body: JSON.stringify(payload ?? {}) }) }), url, url.pathname);
 if (!response) throw new Error(`Unhandled ${method} ${url.pathname}`);
 return response;
};

test("configured providers expose paginated models and imports create and update model datasets", async () => {
 const providerId = `import-test-${crypto.randomUUID()}`;
 const stamp = new Date().toISOString();
 await saveProvider({ id: providerId, name: "Local models", type: "echo", baseUrl: "echo://local", apiKey: null, keyHint: null, models: ["tiny-a", "tiny-b"], createdAt: stamp, updatedAt: stamp });
 try {
  const providersResponse = await call("GET", "/model-import/providers");
  expect(providersResponse.status).toBe(200);
  const providers = await providersResponse.json();
  expect(providers.providers.find((p: { providerId: string }) => p.providerId === providerId).displayName).toBe("Local models");
  const models = await (await call("GET", `/model-import/models/${providerId}?limit=1`)).json();
  expect(models.models.map((m: { modelId: string }) => m.modelId)).toEqual(["tiny-a"]);
  expect(models.nextPageToken).toBe("1");
  const unlimited = await (await call("GET", `/model-import/models/${providerId}?limit=500`)).json();
  expect(unlimited.models.map((model: { modelId: string }) => model.modelId)).toEqual(["tiny-a", "tiny-b"]);
  expect(unlimited.nextPageToken).toBeNull();
  const second = await (await call("GET", `/model-import/models/${providerId}?limit=1&pageToken=1`)).json();
  expect(second.models[0].modelId).toBe("tiny-b");
  expect(second.nextPageToken).toBeNull();
  for (const query of ["limit=1.5", "limit=0", "limit=NaN", "pageToken=-1", "pageToken=Infinity", "pageToken=1.5"]) {
   expect((await call("GET", `/model-import/models/${providerId}?${query}`)).status).toBe(400);
  }
  const exhausted = await call("GET", `/model-import/models/${providerId}?pageToken=2`);
  expect(exhausted.status).toBe(200);
  expect(await exhausted.json()).toEqual({ models: [], values: [], nextPageToken: null });
  const creation = await call("PUT", "/model-import/model/dataset", { providerId, modelId: "tiny-a", name: "Inference model" });
  expect(creation.status).toBe(200);
  const created = await creation.json();
  expect(byRid(created.datasetRid)?.name).toBe("Inference model");
  expect(branchesOf(created.datasetRid)).toHaveLength(1);
  expect(txnsOf(created.datasetRid)[0].rid).toBe(created.transactionRid);
  const update = await call("PUT", "/model-import/model/dataset/update", { datasetRid: created.datasetRid, providerId, modelId: "tiny-b" });
  expect(update.status).toBe(200);
  const updated = await update.json();
  expect(updated.datasetRid).toBe(created.datasetRid);
  expect(updated.transactionRid).not.toBe(created.transactionRid);
  expect(txnsOf(created.datasetRid)).toHaveLength(2);
  expect((await importedModel(created.datasetRid))?.modelId).toBe("tiny-b");
  const artifact = files.find(file => file.datasetRid === updated.datasetRid && file.transactionRid === updated.transactionRid && file.path === "model.json");
  expect(JSON.parse(artifact?.content ?? "{}")).toMatchObject({ providerId, modelId: "tiny-b" });
  const originalArtifact = files.find(file => file.datasetRid === created.datasetRid && file.transactionRid === created.transactionRid && file.path === "model.json");
  expect(JSON.parse(originalArtifact?.content ?? "{}")).toMatchObject({ providerId, modelId: "tiny-a" });
  expect((await call("PUT", "/model-import/model/dataset", { providerId, modelId: "missing" })).status).toBe(404);
  expect((await call("GET", `/model-import/models/missing-${providerId}`)).status).toBe(404);
  expect((await call("PUT", "/model-import/model/dataset/update", { datasetRid: "ri.foundry.main.dataset.missing", providerId, modelId: "tiny-a" })).status).toBe(404);
  expect((await importedModel(created.datasetRid))?.modelId).toBe("tiny-b");
  await saveProvider({ id: providerId, name: "Updated local models", type: "echo", baseUrl: "echo://local", apiKey: null, keyHint: null, models: ["tiny-c"], createdAt: stamp, updatedAt: new Date().toISOString() });
  const refreshed = await (await call("GET", `/model-import/models/${providerId}`)).json();
  expect(refreshed.models.map((model: { modelId: string }) => model.modelId)).toEqual(["tiny-c"]);
  expect((await (await call("GET", "/model-import/providers")).json()).providers.find((provider: { providerId: string }) => provider.providerId === providerId).displayName).toBe("Updated local models");
  await removeProvider(providerId);
  expect((await (await call("GET", "/model-import/providers")).json()).providers.some((provider: { providerId: string }) => provider.providerId === providerId)).toBe(false);
  expect((await call("GET", `/model-import/models/${providerId}`)).status).toBe(404);
  expect((await call("PUT", "/model-import/model/dataset/update", { datasetRid: created.datasetRid, providerId, modelId: "tiny-c" })).status).toBe(404);
  expect((await importedModel(created.datasetRid))?.transactionRid).toBe(updated.transactionRid);
  expect(txnsOf(created.datasetRid)).toHaveLength(2);
 } finally {
  await removeProvider(providerId);
 }
});
