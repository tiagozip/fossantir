import { append, configs, documentIds, history, latest, scopeKeyOf, scopesForDocument } from "./app-config-store";
import { kvGet, kvSet } from "../db";
import { currentUser } from "./current-user";
import { json, type Ctx } from "../router";

const config = "video-app-config";
const base = "/ai-fde/api/application/configs/custom/video-app-config/";
type Body = Record<string, unknown>;
const record = (value: unknown): Body | undefined =>
 value !== null && typeof value === "object" && !Array.isArray(value) ? value as Body : undefined;

const schema = {
 type: "object",
 properties: { cameras: { type: "array", items: { anyOf: [{ type: "string" }, { type: "object" }] } } },
 additionalProperties: true,
};
type Descriptor = { scope: string; schema: typeof schema };
if (!await kvGet<Descriptor>("app-config-schemas", config)) await kvSet("app-config-schemas", config, { scope: configs[config].scope, schema });
const descriptor = () => kvGet<Descriptor>("app-config-schemas", config);
const validate = (value: unknown) => {
 const object = record(value);
 if (!object) return [{ path: "", message: "configuration must be an object" }];
 if (object.cameras === undefined) return [];
 if (!Array.isArray(object.cameras)) return [{ path: "/cameras", message: "expected an array" }];
 return object.cameras.flatMap((item, i) => typeof item === "string" || record(item) ? [] : [{ path: `/cameras/${i}`, message: "expected a camera id or object" }]);
};

const error = (status: number, message: string) => json({ errorCode: status === 404 ? "NOT_FOUND" : "INVALID_ARGUMENT", errorName: status === 404 ? "ApplicationConfig:DocumentNotFound" : "Default:InvalidArgument", parameters: { message } }, { status });
const entry = (revision: ReturnType<typeof latest>) => revision && ({ history: { version: revision.version, author: revision.author, timestamp: revision.timestamp, ...(revision.message === null ? {} : { message: revision.message }) } });
const load = (scope: unknown, id: string, version?: unknown) => {
 const key = scopeKeyOf(scope);
 if (!key) return error(400, "scope is required");
 const revisions = history(config, key, id);
 const revision = version == null ? revisions[0] : revisions.find(r => String(r.version) === String(version));
 if (version != null && !revision) return error(404, "version not found");
 return json({ documentId: id, ...(revision ? { content: revision.content } : {}), metadata: { locator: { documentId: id, scopeId: scope, ...(revision ? { version: revision.version } : {}) }, permissions: currentUser().isAdmin ? ["READ", "WRITE", "CREATE", "MANAGE_SECURITY"] : ["READ"] } });
};

export const videoConfigRoute = async ({ path, method, body, url }: Ctx) => {
 if (!path.startsWith(base)) return undefined;
 const action = path.slice(base.length);
 if (method === "GET" && action === "type/schema/scope") return json((await descriptor())?.scope);
 if (method === "GET" && action === "type/schema") return json((await descriptor())?.schema);
 const input = method === "PUT" ? record(await body()) ?? {} : {};
 const queryScope = url.searchParams.get("scope");
 let scope: unknown = input.scope;
 if (queryScope) { try { scope = JSON.parse(queryScope); } catch { return error(400, "invalid scope"); } }
 const key = scopeKeyOf(scope);
 const get = /^document\/([^/]+)(?:\/([^/]+))?$/.exec(action);
 if (method === "GET" && get) {
  const id = decodeURIComponent(get[1]);
  if (!scope) {
   const scopes = scopesForDocument(config, id);
   if (scopes.length !== 1) return error(404, "document has no unique scope");
   const split = scopes[0].indexOf(":");
   const type = split < 0 ? scopes[0] : scopes[0].slice(0, split);
   scope = { type, ...(split < 0 ? {} : { [type]: scopes[0].slice(split + 1) }) };
  }
  if (get[2] === "history") return page(scope, id, url.searchParams.get("startingAfterVersion"), Number(url.searchParams.get("pageSize")));
  return load(scope, id, get[2] ? decodeURIComponent(get[2]) : undefined);
 }
 if (method !== "PUT") return undefined;
 if (action === "document/load") {
  if (typeof input.documentId !== "string") return error(400, "documentId is required");
  return load(scope, input.documentId, input.version);
 }
 if (action === "document/history") return page(scope, input.documentId, input.startingAfterVersion, input.pageSize);
 if (action === "document" || action === "document/full") {
  if (!key) return error(400, "scope is required");
  const all = documentIds(config, key);
  const offset = Math.max(0, Number(url.searchParams.get("pagingToken")) || 0);
  const size = Math.min(500, Math.max(1, Number(url.searchParams.get("pageSize")) || 50));
  const documents = all.slice(offset, offset + size).map(id => {
   const revision = latest(config, key, id);
   const metadata = { locator: { documentId: id, scopeId: scope, ...(revision ? { version: revision.version } : {}) }, permissions: currentUser().isAdmin ? ["READ", "WRITE", "CREATE", "MANAGE_SECURITY"] : ["READ"] };
   return action === "document/full" ? { documentId: id, ...(revision ? { content: revision.content } : {}), metadata } : metadata;
  });
  return json({ documents, ...(offset + size < all.length ? { pagingToken: String(offset + size) } : {}) });
 }
 const intent = record(input.intent);
 const id = intent?.updateDocument ?? record(intent?.createDocument)?.documentId ?? intent?.createDocument ?? input.documentId;
 const payload = record(input.writePayload);
 if (action === "validate-content" || action === "validate") {
  const errors = validate(payload?.content ?? input.content);
  if (action === "validate" && (!key || typeof id !== "string")) errors.push({ path: "/scope", message: "scope and documentId are required" });
  return json({ valid: errors.length === 0, errors });
 }
 if (["write", "reset", "import-marketplace-payload"].includes(action)) {
  if (!currentUser().isAdmin) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, { status: 403 });
  if (!key || typeof id !== "string" || !id) return error(400, "scope and documentId are required");
  const current = latest(config, key, id);
  const metadata = record(payload?.metadata ?? input.metadata);
  if (metadata?.ifLatestVersion != null && String(metadata.ifLatestVersion) !== String(current?.version)) return json({ errorCode: "CONFLICT", errorName: "ApplicationConfig:VersionMismatch" }, { status: 409 });
  const reset = action === "reset";
  if (reset && !current) return error(404, "document not found");
  const source = reset && input.version != null ? history(config, key, id).find(r => String(r.version) === String(input.version)) : undefined;
  if (reset && input.version != null && !source) return error(404, "version not found");
  const content = reset ? source?.content ?? {} : action === "write" ? payload?.content : record(input.marketplacePayload)?.content;
  const errors = validate(content);
  if (errors.length > 0) return error(400, errors.map(e => `${e.path}: ${e.message}`).join("; "));
  const revision = append(config, key, id, { author: currentUser().id, timestamp: new Date().toISOString(), message: typeof metadata?.message === "string" ? metadata.message : reset ? "Reset configuration" : null, content });
  return json(entry(revision));
 }
 return undefined;
};

const page = (scope: unknown, id: unknown, after: unknown, size: unknown) => {
 const key = scopeKeyOf(scope);
 if (!key || typeof id !== "string") return error(400, "scope and documentId are required");
 const limit = Math.min(500, Math.max(1, Number(size) || 20));
 const revisions = history(config, key, id).filter(r => after == null || r.version < Number(after));
 const slice = revisions.slice(0, limit);
 return json({ history: slice.map(entry), ...(revisions.length > limit ? { pagingToken: String(slice.at(-1)?.version) } : {}) });
};
