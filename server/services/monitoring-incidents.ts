import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { assertAccess, WRITE } from "../lib/access";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { json, type Service } from "../router";

type Category = { id: string; name: string };
type Target = { target: { rid: string; type: string }; scopeSpecifiers?: Array<{ key: string; value: string }> };
type Associations = Record<string, Target[]>;
type Incident = {
 rid: string;
 monitoringViewRid: string;
 title: string;
 description: string;
 severity: string;
 affectedResources: Associations;
 affectedHealthChecks: string[];
 rootCauseCategoryIds: string[];
 automaticClosureEnabled: boolean;
 createdAt: string;
 closedAt: string | null;
};
const prefix = "/data-health/api/monitoring/incidents";
const namespace = "monitoring-incidents";
const categoriesNamespace = "monitoring-incident-categories";
const missing = (rid: string, kind = "MonitoringIncident") => resourceNotFound(`MonitoringIncidentsService:${kind}NotFound`, { rid });
const bad = (message: string) => invalidArgument(undefined, { message });
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === "string");
const resources = (value: unknown): value is Associations => !!value && typeof value === "object" && !Array.isArray(value) && Object.values(value).every((targets) => Array.isArray(targets) && targets.every((target) => typeof target?.target?.rid === "string" && typeof target?.target?.type === "string" && (target.scopeSpecifiers === undefined || (Array.isArray(target.scopeSpecifiers) && target.scopeSpecifiers.every((scope: unknown) => !!scope && typeof scope === "object" && "key" in scope && typeof scope.key === "string" && "value" in scope && typeof scope.value === "string")))));
const targetKey = ({ target, scopeSpecifiers }: Target) => JSON.stringify([target.rid, target.type, (scopeSpecifiers ?? []).map(({ key, value }) => [key, value]).sort()]);
const updateTargets = (current: Target[], add: Target[] = [], remove: Target[] = []) => {
 const removed = new Set(remove.map(targetKey));
 return [...new Map([...current.filter((target) => !removed.has(targetKey(target))), ...add].map((target) => [targetKey(target), target])).values()];
};
const updateSet = (current: string[], add: string[] = [], remove: string[] = []) => [...new Set([...current.filter((id) => !remove.includes(id)), ...add])];
const categories = async (view: string) => (await kvGet<Category[]>(categoriesNamespace, view)) ?? [];
const present = async (incident: Incident) => ({ ...incident, rootCauseCategories: (await categories(incident.monitoringViewRid)).filter((c) => incident.rootCauseCategoryIds.includes(c.id)) });
const list = async (view: string): Promise<Incident[]> => {
 await migrate();
 const rows = await pg`select value from kv where namespace = ${namespace} and value->>'monitoringViewRid' = ${view} order by value->>'createdAt', key`;
 return rows.map((row) => row.value as Incident);
};
const locked = async (scope: string, run: () => Promise<Response | undefined>) => {
 await migrate();
 return transaction(async () => {
  await pg`select pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${scope}))`;
  return run();
 });
};

export default {
 name: "monitoring-incidents",
 prefix,
 handle: async ({ path, method, body }) => {
  const parts = path.slice(prefix.length).split("/").filter(Boolean).map(decodeURIComponent);
  if (parts[0] === "monitoring-view" && parts.length >= 3) {
   const [, view, action, categoryId] = parts;
   if (action === "root-cause-categories" && method === "GET" && parts.length === 3) return json(await categories(view));
   if (action === "root-cause-category" && ["POST", "DELETE"].includes(method) && parts.length <= 4) {
    const input = method === "POST" ? await body() : undefined;
    const name = typeof input === "string" ? input.trim() : typeof input?.name === "string" ? input.name.trim() : "";
    if (method === "POST" && !name) return bad("name is required");
    if (method === "DELETE" && !categoryId) return undefined;
    return locked(view, async () => {
     const all = await categories(view);
     const index = categoryId ? all.findIndex((c) => c.id === categoryId) : -1;
     if (categoryId && index === -1) return missing(categoryId, "RootCauseCategory");
     const category = { id: categoryId ?? crypto.randomUUID(), name };
     if (method === "DELETE") all.splice(index, 1);
     else if (index >= 0) all[index] = category;
     else all.push(category);
     await kvSet(categoriesNamespace, view, all);
     return method === "DELETE" ? new Response(null, { status: 204 }) : json(category);
    });
   }
   if (parts.length !== 3 || method !== "POST") return undefined;
   const input = (await body()) ?? {};
   if (action === "open-incident") {
    if (typeof input.title !== "string" || !input.title.trim()) return bad("title is required");
    if (input.automaticClosureEnabled != null && typeof input.automaticClosureEnabled !== "boolean") return bad("automaticClosureEnabled must be a boolean");
    if (!strings(input.affectedHealthChecks ?? []) || !resources(input.affectedResources ?? {}) || !strings(input.rootCauseCategoryIds ?? [])) return bad("invalid incident associations");
    return locked(view, async () => {
     const known = await categories(view);
     if ((input.rootCauseCategoryIds ?? []).some((id: string) => !known.some((c) => c.id === id))) return bad("unknown root cause category");
     const incident: Incident = {
      rid: `ri.data-health.main.monitoring-incident.${crypto.randomUUID()}`,
      monitoringViewRid: view,
      title: input.title,
      description: input.description ?? "",
      severity: input.severity ?? "MEDIUM",
      affectedResources: input.affectedResources ?? {},
      affectedHealthChecks: input.affectedHealthChecks ?? [],
      rootCauseCategoryIds: input.rootCauseCategoryIds ?? [],
      automaticClosureEnabled: input.automaticClosureEnabled ?? false,
      createdAt: new Date().toISOString(),
      closedAt: null,
     };
     await kvSet(namespace, incident.rid, incident);
     return json(await present(incident));
    });
   }
   if (!["incidents", "search", "searchByHybridReportKey"].includes(action)) return undefined;
   const filter = input.filter ?? input;
   const key = input.hybridReportKey ?? input;
   const values = (await list(view)).filter((incident) => {
    if (action === "incidents" && incident.closedAt !== null) return false;
    if (filter.isOpen !== undefined && filter.isOpen !== (incident.closedAt === null)) return false;
    if (filter.query && !`${incident.title} ${incident.description}`.toLowerCase().includes(String(filter.query).toLowerCase())) return false;
    if (filter.severities?.length && !filter.severities.includes(incident.severity)) return false;
    if (filter.incidentRids && !filter.incidentRids.includes(incident.rid)) return false;
    if (action === "searchByHybridReportKey") {
     const checkRid = key.healthCheckRid ?? key.healthCheck?.checkRid;
     const resourceRid = key.resourceRid ?? key.monitoring?.resourceRid;
     const ruleRid = key.monitorRuleRid ?? key.monitoring?.monitorRuleRid;
     if (Boolean(resourceRid) !== Boolean(ruleRid) || (!checkRid && !resourceRid)) return false;
     if (checkRid && !incident.affectedHealthChecks.includes(checkRid)) return false;
     if (resourceRid && (!Object.hasOwn(incident.affectedResources, ruleRid) || !incident.affectedResources[ruleRid].some(({ target }) => target.rid === resourceRid))) return false;
     return true;
    }
    return true;
   });
   const start = Math.max(0, Number(input.pageToken) || 0);
   const size = Math.min(500, Math.max(1, Number(input.pageSize) || 100));
   return json({ values: await Promise.all(values.slice(start, start + size).map(present)), nextPageToken: start + size < values.length ? String(start + size) : null });
  }
  if (parts.length < 1 || parts.length > 2) return undefined;
  const [rid, action] = parts;
  if (!((method === "DELETE" && !action) || (method === "PUT" && (!action || action === "close" || action === "reopen")))) return undefined;
  const input = method === "PUT" && !action ? (await body()) ?? {} : {};
  return locked(rid, async () => {
   const incident = await kvGet<Incident>(namespace, rid);
   if (!incident) return missing(rid);
   await assertAccess(incident.monitoringViewRid, WRITE);
   if (method === "DELETE") {
    await pg`delete from kv where namespace = ${namespace} and key = ${rid}`;
    return new Response(null, { status: 204 });
   }
   if (action === "close") incident.closedAt ??= new Date().toISOString();
   else if (action === "reopen") incident.closedAt = null;
   else {
    for (const field of ["affectedHealthChecksToAdd", "affectedHealthChecksToRemove", "rootCauseCategoryIdsToAdd", "rootCauseCategoryIdsToRemove"]) if (input[field] != null && !strings(input[field])) return bad(`${field} must be a string list`);
    if (!resources(input.affectedResourcesToAdd ?? {}) || !resources(input.affectedResourcesToRemove ?? {})) return bad("invalid resource associations");
    for (const field of ["title", "description", "severity"] as const) if (input[field] != null) {
     if (typeof input[field] !== "string") return bad(`${field} must be a string`);
     incident[field] = input[field];
    }
    if (input.automaticClosureEnabled != null) {
     if (typeof input.automaticClosureEnabled !== "boolean") return bad("automaticClosureEnabled must be a boolean");
     incident.automaticClosureEnabled = input.automaticClosureEnabled;
    }
    incident.affectedHealthChecks = updateSet([...incident.affectedHealthChecks, ...(input.affectedHealthChecksToAdd ?? [])], [], input.affectedHealthChecksToRemove);
    const known = await categories(incident.monitoringViewRid);
    if ((input.rootCauseCategoryIdsToAdd ?? []).some((id: string) => !known.some((c) => c.id === id))) return bad("unknown root cause category");
    incident.rootCauseCategoryIds = updateSet(incident.rootCauseCategoryIds, input.rootCauseCategoryIdsToAdd, input.rootCauseCategoryIdsToRemove);
    const add: Associations = input.affectedResourcesToAdd ?? {};
    const remove: Associations = input.affectedResourcesToRemove ?? {};
    incident.affectedResources = Object.fromEntries([...new Set([...Object.keys(incident.affectedResources), ...Object.keys(add), ...Object.keys(remove)])].map((rule) => [rule, updateTargets(Object.hasOwn(incident.affectedResources, rule) ? incident.affectedResources[rule] : [], Object.hasOwn(add, rule) ? add[rule] : [], Object.hasOwn(remove, rule) ? remove[rule] : [])]));
   }
   await kvSet(namespace, rid, incident);
   return json(await present(incident));
  });
 },
} satisfies Service;
