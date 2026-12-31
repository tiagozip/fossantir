import { kvGet, kvSet } from "../db";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { persistentMap } from "../lib/persistent-state";
import { json, type Service } from "../router";
import { artifacts, saveArtifacts, type StoredArtifact } from "./artifact-service";

const prefix = "/ai-fde/api/admin-artifact";
const namespace = "artifact-admin";
const { map: graveyard, save: saveGraveyard } = await persistentMap<string, StoredArtifact>(namespace, "graveyard");
const graveIndex = new Map(graveyard);
type Queue = "quarantine" | "retry-queue";
type Job = { id: string; artifactIds: string[]; edit: Edit; status: "PENDING" | "COMPLETED"; updated?: number };
type Edit = { name?: string; security?: Data; delete?: boolean };
type Data = Record<string, unknown>;
const { map: jobs, save: saveJobs } = await persistentMap<string, Job>(namespace, "jobs");
const record = (value: unknown): Data => value && typeof value === "object" && !Array.isArray(value) ? value as Data : {};
const strings = (value: unknown): string[] => Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === "string" && item.length > 0))] : typeof value === "string" && value ? [value] : [];
const idsOf = (raw: unknown) => {
 const input = record(raw);
 return strings(input.artifactIds ?? input.artifactGids ?? input.ids ?? input.artifactId ?? input.artifactGid ?? raw);
};
const invalid = (message: string) => invalidArgument("ArtifactAdmin:InvalidRequest", { message });
const noContent = () => new Response(null, { status: 204 });
const data = (artifact: StoredArtifact) => record(artifact.data);
const security = (artifact: StoredArtifact) => record(data(artifact).security);
const selected = (ids: string[]) => ids.flatMap((id) => {
 const artifact = artifacts.get(id);
 return artifact ? [artifact] : [];
});
const patch = (artifact: StoredArtifact, changes: Data) => artifacts.set(artifact.id, { ...artifact, modifiedAt: new Date().toISOString(), ...(typeof changes.name === "string" ? { name: changes.name } : {}), data: { ...data(artifact), ...changes } });
const byId = <V>(items: StoredArtifact[], value: (item: StoredArtifact) => V) => Object.fromEntries(items.map((item) => [item.id, value(item)]));

const queueAction = async (operation: string, method: string, raw: unknown) => {
 const match = /^(get-artifacts-in|clear-artifacts|remove-artifacts-from|check-artifacts-in)-rtp-(quarantine|retry-queue)(-for-systems)?(-v2)?$/.exec(operation);
 if (!match) return undefined;
 const [, action, queue, systems, v2] = match as unknown as [string, string, Queue, string?, string?];
 if (systems ? action !== "check-artifacts-in" : action === "check-artifacts-in") return undefined;
 if (queue === "retry-queue" && (action === "check-artifacts-in" || action === "remove-artifacts-from")) return undefined;
 const encoding = v2 ? "peerRids" : "systemIds";
 const inputs = record(raw);
 const destinations = strings(inputs[encoding] ?? (systems ? raw : undefined));
 const ids = idsOf(raw);
 const entries = [...artifacts.values()].flatMap((item) => {
  const targets = strings(record(data(item).rtp)[queue]);
  return targets.length ? [{ item, targets }] : [];
 });
 if (action === "get-artifacts-in" && method === "GET") {
  return json({ artifacts: entries.map(({ item, targets }) => ({ artifactId: item.id, [encoding]: targets })) });
 }
 if (action === "check-artifacts-in" && method === "PUT") {
  if (!destinations.length) return invalid(`${encoding} are required`);
  const artifactsByDestination = Object.fromEntries(destinations.map((destination) => [destination, entries.filter(({ item, targets }) => targets.includes(destination) && (!ids.length || ids.includes(item.id))).map(({ item }) => item.id)]));
  return json(artifactsByDestination);
 }
 if ((action === "clear-artifacts" && method === "DELETE") || (action === "remove-artifacts-from" && method === "PUT")) {
  if (action === "remove-artifacts-from" && !ids.length) return invalid("artifact IDs are required");
  for (const { item, targets } of entries) {
   if (action === "remove-artifacts-from" && !ids.includes(item.id)) continue;
   const next = targets.filter((target) => destinations.length && !destinations.includes(target));
   patch(item, { rtp: { ...record(data(item).rtp), [queue]: next } });
  }
  await saveArtifacts();
  return noContent();
 }
 return undefined;
};

const runBulkEdit = async () => {
 for (const job of jobs.values()) {
  if (job.status !== "PENDING") continue;
  const targets = selected(job.artifactIds);
  for (const item of targets) {
   if (job.edit.delete) {
    graveyard.set(item.id, item);
    graveIndex.set(item.id, item);
    artifacts.delete(item.id);
   } else patch(item, job.edit);
  }
  jobs.set(job.id, { ...job, status: "COMPLETED", updated: targets.length });
 }
 await saveGraveyard();
 await saveArtifacts();
 await saveJobs();
 return noContent();
};

export default {
 name: "artifact-admin",
 prefix,
 handle: async ({ path, method, body }) => {
  if (!currentUser().isAdmin) return permissionDenied();
  const action = path.slice(prefix.length + 1);
  const raw: unknown = method === "GET" || method === "DELETE" ? undefined : await body();
  if (action.includes("-rtp-")) return queueAction(action, method, raw);
  const input = record(raw);
  const ids = idsOf(raw);
  switch (`${method} ${action}`) {
   case "PUT analysis-locale": {
    const locale = input.analysisLocale ?? input.locale ?? raw;
    if (typeof locale !== "string") return invalid("analysis locale is required");
    try {
     const canonical = Intl.getCanonicalLocales(locale)[0];
     await kvSet(namespace, "settings", { analysisLocale: canonical });
    } catch (error) {
     if (error instanceof RangeError) return invalid("analysis locale must be a language tag");
     throw error;
    }
    return noContent();
   }
   case "GET settings":
    return json((await kvGet(namespace, "settings")) ?? { analysisLocale: "en" });
   case "PUT search": {
    const needle = typeof input.query === "string" ? input.query.trim().toLowerCase() : "";
    const source = input.deleted === true ? graveIndex : artifacts;
    const matches = [...source.values()].filter((item) =>
     (!ids.length || ids.includes(item.id)) && (!input.artifactType || input.artifactType === item.type) &&
     (!needle || `${item.name} ${item.id}`.toLowerCase().includes(needle)),
    ).sort((a, b) => a.id.localeCompare(b.id));
    const offset = Math.max(0, Number(input.pageToken) || 0);
    const end = offset + Math.max(1, Math.min(100, Number(input.pageSize) || 50));
    return json({ artifacts: matches.slice(offset, end), nextPageToken: end < matches.length ? String(end) : null });
   }
   case "PUT load_for_debugging": {
    if (!ids.length) return invalid("artifact IDs are required");
    return json({ artifacts: Object.fromEntries(ids.flatMap((id) => {
     const item = artifacts.get(id) ?? graveyard.get(id);
     return item ? [[id, { ...item, deleted: !artifacts.has(id) }]] : [];
    })) });
   }
   case "PUT load-lost-access": {
    if (!ids.length) return invalid("artifact IDs are required");
    const userId = input.userId;
    if (typeof userId !== "string" || !userId) return invalid("user ID is required");
    return json({ artifacts: byId(selected(ids).filter((item) => item.createdBy !== userId && !strings(security(item).discretionary).includes(userId)), (item) => ({ id: item.id, name: item.name, type: item.type })) });
   }
   case "PUT artifact-security":
    if (!ids.length) return invalid("artifact IDs are required");
    return json({ artifactSecurities: byId(selected(ids), security) });
   case "PUT fix-invalid-artifact-security":
   case "PUT add-admin-to-discretionary":
   case "PUT redact-security-as-admin": {
    if (!ids.length) return invalid("artifact IDs are required");
    const keys = strings(input.fields ?? input.redactFields);
    if (action === "redact-security-as-admin" && !keys.length) return invalid("security fields are required");
    for (const item of selected(ids)) {
     const current = security(item);
     const discretionary = strings(current.discretionary);
     const updated = action === "redact-security-as-admin" ? Object.fromEntries(Object.entries(current).filter(([key]) => keys.includes(key) === false)) : { ...current, discretionary: action === "add-admin-to-discretionary" ? [...new Set([...discretionary, currentUser().id])] : discretionary };
     patch(item, { security: updated });
    }
    await saveArtifacts();
    return noContent();
   }
   case "POST hard-delete": {
    if (!ids.length) return invalid("artifact IDs are required");
    for (const id of ids) {
     artifacts.delete(id);
     graveyard.delete(id);
     graveIndex.delete(id);
    }
    await saveArtifacts();
    await saveGraveyard();
    return noContent();
   }
   case "PUT undelete-artifact": {
    if (!ids.length) return invalid("artifact IDs are required");
    const missing = ids.find((id) => !graveyard.has(id) || artifacts.has(id));
    if (missing) return resourceNotFound("ArtifactAdmin:DeletedArtifactNotFound", { artifactId: missing });
    for (const id of ids) {
     const item = graveyard.get(id);
     if (!item) continue;
     artifacts.set(id, item);
     graveyard.delete(id);
     graveIndex.delete(id);
    }
    await saveArtifacts();
    await saveGraveyard();
    return noContent();
   }
   case "POST reindex_graveyard": {
    graveIndex.clear();
    for (const [id, item] of graveyard) graveIndex.set(id, item);
    return json({ indexedArtifacts: graveIndex.size });
   }
   case "PUT bulk-edit": {
    const requested = record(input.edit ?? input.changes);
    const edit: Edit = {
     ...(typeof requested.name === "string" ? { name: requested.name } : {}),
     ...(requested.security && typeof requested.security === "object" && !Array.isArray(requested.security) ? { security: record(requested.security) } : {}),
     ...(requested.delete === true ? { delete: true } : {}),
    };
    if (!ids.length || !Object.keys(edit).length) return invalid("artifact IDs and a supported edit are required");
    const job: Job = { id: crypto.randomUUID(), artifactIds: ids, edit, status: "PENDING" };
    jobs.set(job.id, job);
    await saveJobs();
    return json(job);
   }
   case "GET bulk-edit-jobs":
    return json({ jobs: [...jobs.values()] });
   case "PUT run-bulk-edit":
    return runBulkEdit();
   default:
    return undefined;
  }
 },
} satisfies Service;
