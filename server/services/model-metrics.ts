import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { json, type Service } from "../router";

type Subset = { uuid: string; structuredName: { type: string; propertyFiltersV1: Record<string, unknown> } };
type Value = { metric: string; metricType: string; subsetUuid: string; subset: Subset; value: unknown; stageUuid?: string };
type MetricSet = {
 metricSetDatasetRid: string;
 metricSetTransactionRid: string;
 inputDatasetRid: string;
 inputDatasetBranch?: string;
 inputDatasetTransactionRid?: string;
 model: Record<string, unknown>;
 objectiveRid?: string;
 values: Value[];
};
type Index = { subsets: Subset[]; pairs: Array<{ subsetUuid: string; metric: string; metricType: string }> };
const prefix = "/foundry-ml/api/metrics";
const namespace = "model-metric-sets";
const indexNamespace = "model-metric-index";
const keyOf = (dataset: string, tx: string) => JSON.stringify([dataset, tx]);
const bad = (message: string) => invalidArgument(undefined, { message });
const modelKey = (model: Record<string, unknown>) => {
 const type = model?.type;
 const value = model?.[String(type)] as Record<string, unknown> ?? model;
 return type === "submission" ? JSON.stringify([type, value.objectiveRid, value.submissionRid]) : JSON.stringify([type, value.datasetRid, value.transactionRid]);
};
const inputDataset = (input: Record<string, unknown>) => {
 const ref = input.inputDataset as Record<string, Record<string, unknown>> | undefined;
 const value = (ref && typeof ref.type === "string" ? ref[ref.type] : ref) as Record<string, unknown> | undefined;
 return {
  inputDatasetRid: (input.inputDatasetRid ?? value?.datasetRid) as string | undefined,
  inputDatasetBranch: (input.inputDatasetBranch ?? value?.branch ?? value?.branchName) as string | undefined,
  inputDatasetTransactionRid: (input.inputDatasetTransactionRid ?? value?.transactionRid) as string | undefined,
 };
};
const sets = async (rid: string): Promise<MetricSet[]> => {
 await migrate();
 const rows = await pg`select value from kv where namespace = ${namespace} and value->>'inputDatasetRid' = ${rid} order by key`;
 return rows.map((row) => row.value as MetricSet);
};
export const submissionMetricSets = async (objectiveRid: string): Promise<MetricSet[]> => {
 await migrate();
 const rows = await pg`select value from kv where namespace = ${namespace} and value->'model'->>'type' = 'submission' and coalesce(value->'model'->'submission'->>'objectiveRid', value->'model'->>'objectiveRid') = ${objectiveRid} order by key`;
 return rows.map((row) => row.value as MetricSet);
};
const rebuild = async (rid: string) => {
 const all = await sets(rid);
 const subsets = new Map<string, Subset>();
 const pairs = new Map<string, Index["pairs"][number]>();
 for (const set of all) for (const value of set.values) {
  subsets.set(value.subsetUuid, value.subset);
  const pair = { subsetUuid: value.subsetUuid, metric: value.metric, metricType: value.metricType };
  pairs.set(JSON.stringify(pair), pair);
 }
 const index: Index = { subsets: [...subsets.values()], pairs: [...pairs.values()] };
 await kvSet(indexNamespace, rid, index);
 return index;
};
const page = <T>(values: T[], token: string | null, size = 100) => {
 const start = Math.max(0, Number(token) || 0);
 return { values: values.slice(start, start + size), nextPageStartToken: start + size < values.length ? String(start + size) : null };
};

export default {
 name: "model-metrics",
 prefix,
 handle: async ({ path, method, body, url }) => {
  const rest = path.slice(prefix.length);
  const indexMatch = /^\/v1\/subsets\/inputDataset\/([^/]+)\/(subsetNames|subsetMetricPairs|reindex|clean)$/.exec(rest);
  if (indexMatch) {
   const rid = decodeURIComponent(indexMatch[1]);
   const action = indexMatch[2];
   if (method === "GET" && (action === "subsetNames" || action === "subsetMetricPairs")) {
    const index = (await kvGet<Index>(indexNamespace, rid)) ?? { subsets: [], pairs: [] };
    const pairs = url.searchParams.get("includeLegacy") === "false" ? index.pairs.filter((pair) => pair.metricType !== "LEGACY_BP_CHART") : index.pairs;
    return json(page(action === "subsetNames" ? index.subsets as unknown[] : pairs, url.searchParams.get("pageStartToken")));
   }
   if (method !== "POST" || (action !== "clean" && action !== "reindex")) return undefined;
   await migrate();
   return transaction(async () => {
    await pg`select pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${rid}))`;
    if (action === "reindex") return json(await rebuild(rid));
    const removed = await pg`delete from kv where namespace = ${namespace} and value->>'inputDatasetRid' = ${rid} returning key`;
    await rebuild(rid);
    return json({ removedMetricSets: removed.length });
   });
  }
  const datasetMatch = /^\/v1\/values\/dataset\/([^/]+)\/transaction\/([^/]+)$/.exec(rest);
  if (datasetMatch && method === "GET") {
   const dataset = decodeURIComponent(datasetMatch[1]);
   const tx = decodeURIComponent(datasetMatch[2]);
   const set = await kvGet<MetricSet>(namespace, keyOf(dataset, tx));
   return set ? json({ values: set.values }) : resourceNotFound(undefined, { metricSetDatasetRid: dataset, metricSetTransactionRid: tx });
  }
  if (method !== "POST") return undefined;
  if (!["/v1/values", "/v1/values/query", "/v1/values/v2/query", "/v1/inputDataset/transactions"].includes(rest)) return undefined;
  const input = (await body()) ?? {};
  const reference = inputDataset(input);
  if (typeof reference.inputDatasetRid !== "string") return bad("inputDatasetRid is required");
  if (rest === "/v1/values") {
   if (!input.model || typeof input.model !== "object" || typeof input.metricSetDatasetRid !== "string" || typeof input.metricSetTransactionRid !== "string" || !Array.isArray(input.values)) return bad("model, metric set dataset, transaction and values are required");
   if (input.values.some((v: Value | null) => !v || typeof v.metric !== "string" || typeof v.metricType !== "string" || typeof (v.subset ? v.subset.uuid : v.subsetUuid) !== "string" || v.value === undefined)) return bad("invalid metric value");
   const values: Value[] = input.values.map((value: Value) => {
    const subset = value.subset ?? { uuid: value.subsetUuid, structuredName: { type: "propertyFiltersV1", propertyFiltersV1: {} } };
    return { ...value, subset, subsetUuid: subset.uuid };
   });
   const set: MetricSet = { ...reference, metricSetDatasetRid: input.metricSetDatasetRid, metricSetTransactionRid: input.metricSetTransactionRid, model: input.model, objectiveRid: input.objectiveRid, values };
   await migrate();
   return transaction(async () => {
    const key = keyOf(set.metricSetDatasetRid, set.metricSetTransactionRid);
    await pg`select pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${key}))`;
    const previous = await kvGet<MetricSet>(namespace, key);
    if (previous && previous.inputDatasetRid !== set.inputDatasetRid) return bad("cannot change the input dataset of a metric set transaction");
    await pg`select pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${set.inputDatasetRid}))`;
    await kvSet(namespace, key, set);
    await rebuild(set.inputDatasetRid);
    return json({ metricCount: values.length });
   });
  }
  if ([input.subsetUuids, input.metrics].some((filter) => filter !== undefined && (!Array.isArray(filter) || filter.some((value) => typeof value !== "string")))) return bad("metric and subset filters must be arrays of strings");
  const all = await sets(reference.inputDatasetRid);
  const selected = all.filter((set) => (!reference.inputDatasetBranch || set.inputDatasetBranch === reference.inputDatasetBranch) && (!reference.inputDatasetTransactionRid || set.inputDatasetTransactionRid === reference.inputDatasetTransactionRid) && (!input.model || modelKey(set.model) === modelKey(input.model)) && (!input.objectiveRid || set.objectiveRid === input.objectiveRid));
  if (rest === "/v1/inputDataset/transactions") return json({ transactions: [...new Set(selected.map((set) => set.inputDatasetTransactionRid).filter(Boolean))] });
  const values = selected.flatMap((set) => set.values).filter((value) => (url.searchParams.get("includeLegacy") !== "false" || value.metricType !== "LEGACY_BP_CHART") && (!input.subsetUuids || input.subsetUuids.includes(value.subsetUuid)) && (!input.metrics || input.metrics.includes(value.metric)));
  if (rest === "/v1/values/v2/query") return json({ values, nextPageStartToken: null });
  return json(page(values, url.searchParams.get("pageStartToken")));
 },
} satisfies Service;
