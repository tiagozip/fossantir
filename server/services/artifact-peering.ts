import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { endpointNotFound, invalidArgument, resourceNotFound } from "../lib/conjure";
import { artifacts, canRead } from "./artifact-service";
import { json, type Service } from "../router";

type Config = {
 relationshipRid: string;
 producers: string[];
 peeringTagsAllowlist?: string[];
 namespaces?: Record<string, { peeringTagsAllowlist?: string[] }>;
 localServiceVersions?: Record<string, string>;
 remoteServiceVersions?: Record<string, string>;
};
type RecordState = {
 artifactId: string;
 localRelationship: string;
 lastExportStatus: string;
 lastImportStatus?: string;
 lastImport?: string;
 lastImportJobId?: string;
 lastExport?: string;
 localClock: number;
 remoteClock: number;
 retryQueueStatus: "QUEUED" | "QUARANTINED" | "IDLE";
 attempts: number;
};
const prefix = "/ai-fde/api/artifact-peer";
const namespace = "artifact-peering";
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === "string" && item.length > 0);
const recordKey = (relationship: string, artifact: string) => JSON.stringify([relationship, artifact]);
const configs = async (): Promise<Config[]> => (await pg`select value from kv where namespace = 'artifact-peering-config' order by key`).map(row => row.value);
const records = async (): Promise<RecordState[]> => (await pg`select value from kv where namespace = ${namespace} order by key`).map(row => row.value);
const group = (items: RecordState[]) => Object.fromEntries([...new Set(items.map(item => item.artifactId))].map(id => [id, items.filter(item => item.artifactId === id)]));
const emptyRecord = (artifactId: string, relationship: string): RecordState => ({ artifactId, localRelationship: relationship, lastExportStatus: "NOT_AVAILABLE", localClock: 0, remoteClock: 0, retryQueueStatus: "IDLE", attempts: 0 });

export default {
 name: namespace,
 prefix,
 async handle({ path, method, body }) {
  const operation = path.slice(prefix.length);
  if (method === "GET" && ["/media-export-options", "/media-export-options-v2"].includes(operation)) {
   const settings = await kvGet<{ mediaExportOptions?: Record<string, unknown> }>("artifact-service", "settings");
   return json(settings?.mediaExportOptions ?? {});
  }
  if (method !== "PUT") return endpointNotFound("ArtifactPeeringService", method, path);
  const input = await body();
  if (!input || typeof input !== "object" || Array.isArray(input)) return invalidArgument("Default:InvalidArgument");
  const ids = input.artifactIds ?? input.ids ?? [];
  const relationships = input.relationshipRids ?? (input.relationshipRid ? [input.relationshipRid] : []);
  if (!strings(ids) || !strings(relationships)) return invalidArgument("Default:InvalidArgument");
  await migrate();
  const configuration = await configs();
  const selectedConfigs = configuration.filter(config => !relationships.length || relationships.includes(config.relationshipRid));
  const readable = new Map<string, boolean>();
  const mayRead = async (id: string) => {
   if (!artifacts.has(id)) return true;
   if (!readable.has(id)) readable.set(id, await canRead(artifacts.get(id)));
   return readable.get(id) as boolean;
  };
  const selected: RecordState[] = [];
  for (const item of await records()) {
   if ((relationships.length && !relationships.includes(item.localRelationship)) || (ids.length && !ids.includes(item.artifactId))) continue;
   if (await mayRead(item.artifactId)) selected.push(item);
  }
  if (operation === "/filter-peerable-artifact-ids-v2") {
   const peerable: string[] = [];
   for (const id of ids) if (artifacts.has(id) && artifacts.get(id)?.data.peerable !== false && (await mayRead(id))) peerable.push(id);
   return json(peerable);
  }
  if (operation === "/get-nexus-ids-from-pos-ids") {
   if (!strings(input.posIds)) return invalidArgument("Default:InvalidArgument");
   const found: [string, string][] = [];
   for (const id of input.posIds) {
    const artifact = [...artifacts.values()].find(item => item.data.posId === id || item.data.localId === id);
    if (artifact && await mayRead(artifact.id)) found.push([id, artifact.data.nexusId ?? artifact.id]);
   }
   return json(Object.fromEntries(found));
  }
  if (["/get-peering-tags-allowlist-v2", "/get-peering-tags-allowlist-v3", "/get-service-config-peering-tags-allowlist", "/get-peering-tags-allowlist-for-namespace", "/get-peering-tags-allowlist-for-namespace-v2"].includes(operation)) {
   const namespaceRid = input.namespaceRid ?? input.gothamNamespaceRid;
   if (operation.includes("for-namespace") && (typeof namespaceRid !== "string" || !namespaceRid)) return invalidArgument("Default:InvalidArgument");
   return json([...new Set(selectedConfigs.flatMap(config => namespaceRid ? config.namespaces?.[namespaceRid]?.peeringTagsAllowlist ?? [] : config.peeringTagsAllowlist ?? []))].sort());
  }
  if (["/get-local-service-versions-for-relationships", "/get-remote-service-versions-for-relationships"].includes(operation)) {
   const field = operation.includes("/get-local") ? "localServiceVersions" : "remoteServiceVersions";
   return json(Object.fromEntries(selectedConfigs.map(config => [config.relationshipRid, config[field] ?? {}])));
  }
  if (["/get-statuses", "/get-statuses-v2"].includes(operation)) return json({ statuses: group(selected) });
  if (operation === "/list-statuses") {
   const limit = input.limit ?? 100;
   const offset = input.pagingToken === undefined ? 0 : Number(input.pagingToken);
   if (!Number.isInteger(limit) || limit < 1 || limit > 1000 || !Number.isSafeInteger(offset) || offset < 0 || (input.statuses !== undefined && !strings(input.statuses)) || (input.recordType !== undefined && !["LAST_IMPORT", "LAST_EXPORT"].includes(input.recordType))) return invalidArgument("Default:InvalidArgument");
   const statusField = input.recordType === "LAST_IMPORT" ? "lastImportStatus" : "lastExportStatus";
   const matching = selected.filter(item => !input.statuses?.length || input.statuses.includes(item[statusField])).sort((a,b) => a.artifactId.localeCompare(b.artifactId) || a.localRelationship.localeCompare(b.localRelationship));
   return json({ statuses: group(matching.slice(offset, offset + limit)), ...(offset + limit < matching.length ? { pagingToken: String(offset + limit) } : {}) });
  }
  if (["/get-artifact-retry-queue-statuses", "/get-artifact-retry-queue-statuses-bulk", "/get-artifact-retry-queue-statuses-bulk-v2"].includes(operation)) return json({ statuses: group(selected.map(item => ({ ...item, status: item.retryQueueStatus }))) });
  if (["/get-clock-comparisons", "/get-clock-comparisons-v2"].includes(operation)) return json({ comparisons: Object.fromEntries(selected.map(item => [item.artifactId, { localRelationship: item.localRelationship, localClock: item.localClock, remoteClock: item.remoteClock, comparison: item.localClock === item.remoteClock ? "EQUAL" : item.localClock > item.remoteClock ? "LOCAL_AHEAD" : "REMOTE_AHEAD" }])) });
  if (operation === "/peers-v2") return json({ peers: Object.fromEntries(ids.map((id: string) => [id, selected.filter(item => item.artifactId === id).map(item => item.localRelationship)])) });
  if (["/export-immediately", "/repeer-artifacts", "/retry-quarantined-artifacts", "/retry-quarantined-artifacts-v2"].includes(operation)) {
   if (!ids.length || !relationships.length) return invalidArgument("Default:InvalidArgument");
   for (const relationship of relationships) if (!configuration.some(config => config.relationshipRid === relationship)) return resourceNotFound("Default:NotFound", { relationshipRid: relationship });
   for (const id of ids) {
    if (!artifacts.has(id) || !(await mayRead(id))) return resourceNotFound("Artifact:ArtifactNotFound", { artifactId: id });
    if (artifacts.get(id)?.data.peerable === false) return invalidArgument("Default:InvalidArgument");
   }
   await transaction(async () => {
    for (const relationship of [...new Set<string>(relationships)].sort()) for (const id of [...new Set<string>(ids)].sort()) {
     const key = recordKey(relationship, id);
     await pg`select pg_advisory_xact_lock(hashtextextended(${`${namespace}:${key}`}, 0))`;
     const previous = await kvGet<RecordState>(namespace, key) ?? emptyRecord(id, relationship);
     if (operation.includes("retry-quarantined") && previous.retryQueueStatus !== "QUARANTINED") continue;
     await kvSet(namespace, key, { ...previous, lastExportStatus: "NOT_AVAILABLE", retryQueueStatus: "QUEUED", localClock: previous.localClock + (operation.includes("retry-quarantined") ? 0 : 1), attempts: previous.attempts + 1 });
    }
   });
   return new Response(null, { status: 204 });
  }
  return endpointNotFound("ArtifactPeeringService", method, path);
 },
} satisfies Service;
