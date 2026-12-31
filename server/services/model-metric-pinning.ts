import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { json, type Service } from "../router";

type Metric = { subsetUuid: string; metric: string; metricType?: string };
type Chart = { uuid: string; spec: Record<string, unknown> };
type Pins = { charts: Chart[]; metrics: Metric[] };
const prefix = "/foundry-ml/api/metrics";
const namespace = "model-metric-pinning";
const metricKey = (metric: Metric) => JSON.stringify([metric.subsetUuid, metric.metric, metric.metricType]);
const validMetric = (metric: Metric) => typeof metric?.subsetUuid === "string" && typeof metric?.metric === "string";
const chart = (spec: Record<string, unknown>): Chart => ({ uuid: crypto.randomUUID(), spec });

export default {
 name: "model-metric-pinning",
 prefix,
 handle: async ({ path, method, body }) => {
  const match = /^\/v([12])\/pin\/([^/]+)\/(charts|metrics)(?:\/([^/]+))?$/.exec(path.slice(prefix.length));
  if (!match) return undefined;
  const [, version, rawTarget, kind, uuid] = match;
  if ((kind === "charts" && version !== "1") || (kind === "metrics" && (uuid || (method === "GET" ? version !== "1" : version !== "2")))) return undefined;
  if (!["GET", "POST", "PUT", "DELETE"].includes(method)) return undefined;
  const target = decodeURIComponent(rawTarget);
  const input = method === "GET" || (method === "DELETE" && kind === "charts") ? undefined : await body();
  if (method === "GET") return uuid ? undefined : json((await kvGet<Pins>(namespace, target))?.[kind] ?? []);
  await migrate();
  return transaction(async () => {
   await pg`select pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${target}))`;
   const latest = (await kvGet<Pins>(namespace, target)) ?? { charts: [], metrics: [] };
   if (kind === "metrics") {
    if (method === "PUT") {
     if (!Array.isArray(input) || !input.every(validMetric)) return invalidArgument(undefined, { message: "metrics must contain subsetUuid and metric" });
     latest.metrics = [...new Map(input.map((item: Metric) => [metricKey(item), item])).values()] as Metric[];
    } else {
     if (!validMetric(input)) return invalidArgument(undefined, { message: "subsetUuid and metric are required" });
     latest.metrics = latest.metrics.filter((item) => metricKey(item) !== metricKey(input));
     if (method === "POST") latest.metrics.push(input);
    }
   } else if (uuid) {
    const index = latest.charts.findIndex((item) => item.uuid === decodeURIComponent(uuid));
    if (index < 0) return resourceNotFound("Default:NotFound", { chartUuid: uuid });
    if (method === "DELETE") latest.charts.splice(index, 1);
    else if (method === "PUT") {
     if (!input || typeof input !== "object" || Array.isArray(input)) return invalidArgument(undefined, { message: "chart spec is required" });
     latest.charts[index].spec = input;
    } else return undefined;
   } else if (method === "POST") {
    if (!input || typeof input !== "object" || Array.isArray(input)) return invalidArgument(undefined, { message: "chart spec is required" });
    const created = chart(input);
    latest.charts.push(created);
    await kvSet(namespace, target, latest);
    return json(created);
   } else if (method === "PUT") {
    if (!Array.isArray(input) || input.some((item) => !item || typeof item !== "object" || Array.isArray(item))) return invalidArgument(undefined, { message: "charts must be a list of objects" });
    if (input.some((item) => item.uuid !== undefined && (typeof item.uuid !== "string" || !item.uuid || !item.spec || typeof item.spec !== "object" || Array.isArray(item.spec)))) return invalidArgument(undefined, { message: "pinned charts require a string uuid and object spec" });
    const next: Chart[] = input.map((item) => item.uuid !== undefined ? item : chart(item));
    if (new Set(next.map((item) => item.uuid)).size !== next.length) return invalidArgument(undefined, { message: "chart uuids must be unique" });
    latest.charts = next;
   } else return undefined;
   await kvSet(namespace, target, latest);
   return new Response(null, { status: 204 });
  });
 },
} satisfies Service;
