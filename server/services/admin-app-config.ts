import { append, flushDocuments, readDocuments } from "../lib/app-config-store";
import { invalidArgument, permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { isRecord } from "../lib/ai-fde-store";
import { json, type Service } from "../router";

const prefix = "/ai-fde/api/admin/appconfig";
const config = "appconfig-tiles2-mt-config";
const documentId = "ri.appconfig..tiles2.mt.config";

export default {
 name: "admin-app-config",
 prefix,
 async handle({ path, method, body }) {
  const rest = path.slice(prefix.length);
  if (!["/add-tile-sources", "/all-s3-upstream-buckets", "/preview-unscoped-to-scoped-mt-migration"].includes(rest)) return undefined;
  if (!currentUser().isAdmin) return permissionDenied();
  const documents = await readDocuments();
  const entries = Object.entries(documents).filter(([key]) => key.startsWith(`${config}|`));
  const mergedDocument: Record<string, Record<string, unknown>> = { sources: {}, authProfiles: {}, s3Clients: {} };
  for (const [, revisions] of entries) {
   const content = revisions[0]?.content;
   if (!isRecord(content)) continue;
   for (const field of Object.keys(mergedDocument)) {
    if (isRecord(content[field])) Object.assign(mergedDocument[field], content[field]);
   }
  }
  if (method === "GET" && rest === "/preview-unscoped-to-scoped-mt-migration") return json({ mergedDocument });
  if (method === "GET" && rest === "/all-s3-upstream-buckets") {
   const buckets = new Set<string>();
   const collect = (value: unknown): void => {
    if (Array.isArray(value)) { for (const entry of value) collect(entry); return; }
    if (!isRecord(value)) return;
    for (const [key, child] of Object.entries(value)) {
     if ((key === "bucket" || key === "bucketName") && typeof child === "string") buckets.add(child);
     else collect(child);
    }
   };
   collect(mergedDocument);
   return json({ buckets: [...buckets].sort() });
  }
  if (method !== "PUT" || rest !== "/add-tile-sources") return undefined;
  const input = await body();
  if (!isRecord(input) || !isRecord(input.sources)) return invalidArgument(undefined, { message: "sources must be a map" });
  const scopeKey = typeof input.namespaceRid === "string" ? `namespace:${input.namespaceRid}` : "unscoped";
  const content = documents[`${config}|${scopeKey}|${documentId}`]?.[0]?.content;
  const existing = isRecord(content) ? content : {};
  const updated = { ...existing };
  for (const field of ["sources", "authProfiles", "s3Clients"]) {
   if (input[field] !== undefined && !isRecord(input[field])) return invalidArgument(undefined, { message: `${field} must be a map` });
   updated[field] = { ...(isRecord(existing[field]) ? existing[field] : {}), ...(isRecord(input[field]) ? input[field] : {}) };
  }
  append(config, scopeKey, documentId, { author: currentUser().id, timestamp: new Date().toISOString(), message: "add tile sources", content: updated });
  await flushDocuments();
  return json({});
 },
} satisfies Service;
