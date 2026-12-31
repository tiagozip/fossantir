import { kvGet, kvSet } from "../db";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { catalog, listProviders, loadProviders } from "../lib/llm-providers";
import { branches, byRid, files, me, notifyTransactionCommit, now, resources, scheduleFlush, transactions } from "../lib/store";
import { json, type Service } from "../router";

type ImportRecord = Record<string, unknown> & { datasetRid: string; transactionRid: string; providerId: string; modelId: string };
const prefix = "/foundry-ml/api/model-import";
const namespace = "model-imports";
const bad = (message: string) => invalidArgument(undefined, { message });
const providerView = (provider: ReturnType<typeof listProviders>[number]) => ({ providerId: provider.id, displayName: provider.name, providerAccessUrl: provider.baseUrl, type: provider.type });
const modelView = (model: ReturnType<typeof catalog>[number]) => ({ providerId: model.provider.id, modelId: model.modelId, name: model.displayName, displayName: model.displayName, rid: model.rid });
const fields = (input: Record<string, unknown>) => {
 const model = (input.model ?? input.importableModel ?? {}) as Record<string, unknown>;
 return { providerId: String(input.providerId ?? model.providerId ?? ""), modelId: String(input.modelId ?? model.modelId ?? model.id ?? ""), datasetRid: input.datasetRid ?? input.modelDatasetRid, name: input.name ?? input.datasetName ?? model.name ?? model.displayName };
};
const tx = (datasetRid: string) => {
 const stamp = now();
 const transactionRid = `ri.foundry-catalog.main.transaction.${crypto.randomUUID()}`;
 transactions.push({ rid: transactionRid, datasetRid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: stamp, closedAt: stamp });
 return transactionRid;
};

export default {
 name: "model-import",
 prefix,
 handle: async ({ path, method, url, body }) => {
  const rest = path.slice(prefix.length);
  if (method === "GET" && rest === "/providers") {
   await loadProviders();
   return json({ providers: listProviders().map(providerView) });
  }
  const modelMatch = /^\/models\/([^/]+)$/.exec(rest);
  if (method === "GET" && modelMatch) {
   await loadProviders();
   const providerId = decodeURIComponent(modelMatch[1]);
   if (!listProviders().some((provider) => provider.id === providerId)) return resourceNotFound(undefined, { providerId });
   const all = catalog().filter((model) => model.provider.id === providerId).map(modelView);
   const start = Number(url.searchParams.get("pageToken") ?? 0);
   const requestedLimit = Number(url.searchParams.get("limit") ?? 100);
   if (!Number.isSafeInteger(start) || start < 0) return bad("pageToken must be a non-negative integer");
   if (!Number.isSafeInteger(requestedLimit) || requestedLimit < 1) return bad("limit must be a positive integer");
   const end = start + Math.min(500, requestedLimit);
   const models = all.slice(start, end);
   return json({ models, values: models, nextPageToken: end < all.length ? String(end) : null });
  }
  if (method !== "PUT" || (rest !== "/model/dataset" && rest !== "/model/dataset/update")) return undefined;
  const input = (await body()) ?? {};
  const requested = fields(input);
  if (!requested.providerId || !requested.modelId) return bad("providerId and modelId are required");
  await loadProviders();
  const model = catalog().find((item) => item.provider.id === requested.providerId && item.modelId === requested.modelId);
  if (!model) return resourceNotFound(undefined, { providerId: requested.providerId, modelId: requested.modelId });
  if (requested.datasetRid != null && typeof requested.datasetRid !== "string") return bad("datasetRid must be a string");
  if (input.parentRid && !["compass-folder", "compass-project"].includes(byRid(input.parentRid)?.type ?? "")) return resourceNotFound(undefined, { parentRid: input.parentRid });
  let datasetRid = requested.datasetRid;
  if (rest.endsWith("/update")) {
   if (typeof datasetRid !== "string" || byRid(datasetRid)?.type !== "dataset") return resourceNotFound(undefined, { datasetRid: datasetRid ?? "" });
  } else {
   if (datasetRid && byRid(datasetRid)) return bad("datasetRid already exists");
   datasetRid ??= `ri.foundry.main.dataset.${crypto.randomUUID()}`;
   const stamp = now();
   resources.push({ rid: datasetRid, name: String(requested.name ?? model.displayName), type: "dataset", parent: typeof input.parentRid === "string" ? input.parentRid : null, createdBy: me.id, createdAt: stamp, updatedAt: stamp });
   branches.push({ id: "master", rid: `ri.foundry.main.branch.${crypto.randomUUID()}`, datasetRid, parentBranchId: null, createdAt: stamp });
  }
  const transactionRid = tx(datasetRid);
  const record: ImportRecord = { ...input, datasetRid, transactionRid, providerId: requested.providerId, modelId: requested.modelId, importedAt: now(), createdBy: me.id };
  const content = JSON.stringify({ providerId: requested.providerId, modelId: requested.modelId, modelRid: model.rid });
  files.push({ datasetRid, transactionRid, path: "model.json", sizeBytes: Buffer.byteLength(content), content });
  await kvSet(namespace, datasetRid, record);
  notifyTransactionCommit(datasetRid);
  const resource = byRid(datasetRid);
  if (resource) resource.updatedAt = now();
  scheduleFlush();
  return json(record);
 },
} satisfies Service;

export const importedModel = (datasetRid: string) => kvGet<ImportRecord>(namespace, datasetRid);
