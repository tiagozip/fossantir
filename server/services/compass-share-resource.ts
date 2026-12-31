import { kvGet, kvSet, pg } from "../db";
import { assertAccess, inOrganization } from "../lib/access";
import { saveState } from "../lib/compass-state";
import { conflict, invalidArgument, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { byRid, childrenOf, flush } from "../lib/store";
import { json, type Service } from "../router";
import { isTrashed } from "./compass";
import { applyGrantPatches, grantsOf } from "./compass-extras";

type AccessRequest = {
 resourceIdentifier: string;
 requester: string;
 message: string;
 requestedAt: string;
 approval: Array<{approver: string; role: string}>;
 decliners: string[];
};
const namespace = "compass-resource-access-requests";
const pageSize = 100;
const requestsPage = async (rid: string, offset: number): Promise<AccessRequest[]> =>
 (await pg`select value from kv where namespace = ${`${namespace}:${rid}`} order by key collate "C" limit ${pageSize + 1} offset ${offset}`).map((row) => row.value);
const missing = () => resourceNotFound("Compass:NotFound");
const invalid = () => invalidArgument();
const resourcesOf = (input: unknown): string[] | undefined => {
 const list = (input as {resources?: unknown})?.resources;
 return Array.isArray(list) && list.length <= 1000 && list.every((rid) => typeof rid === "string") ? [...new Set(list)] : undefined;
};
type SharePatch = {patchOperation?: string; roleGrant?: {role?: string; principal?: {type?: string; id?: string}}};
const validPatch = (patch: SharePatch | null) => {
 const grant = patch?.roleGrant;
 if (!grant || !["ADD", "REMOVE"].includes(patch?.patchOperation ?? "")) return false;
 if (typeof grant.role !== "string" || !grant.role.trim()) return false;
 const principal = grant.principal;
 if (principal?.type === "EVERYONE") return true;
 return (principal?.type === "USER" || principal?.type === "GROUP") && typeof principal.id === "string" && Boolean(principal.id.trim());
};
const requestOf = (rid: string, requester: string) => kvGet<AccessRequest>(`${namespace}:${rid}`, requester);
const requestAccess = async (rid: string, input: {message?: string}) => {
 const requester = currentUser().id;
 const request = (await requestOf(rid, requester)) ?? {resourceIdentifier: rid, requester, message: "", requestedAt: new Date().toISOString(), approval: [], decliners: []};
 request.message = input.message ?? "";
 await kvSet(`${namespace}:${rid}`, requester, request);
 return request;
};

const service: Service = {
 name: "CompassShareResourceService",
 prefix: "/compass/api/shares/resource",
 async handle({path, method, body, url}) {
  const rest = path.slice(service.prefix.length);
  const user = currentUser();
  if (method === "POST" && (rest === "/batch/request" || rest === "/batch/request/requester")) {
   const input = await body();
   const rids = resourcesOf(input);
   if (!rids || input.message != null && typeof input.message !== "string") return invalid();
   for (const rid of rids) if (!byRid(rid) || !inOrganization(user, rid)) return missing();
   const entries = await Promise.all(rids.map(async (rid) => [rid, rest === "/batch/request" ? await requestAccess(rid, input) : (await requestOf(rid, user.id)) ?? null]));
   return json({requests: Object.fromEntries(entries)});
  }
  const requestPath = rest.match(/^\/request\/([^/]+)(?:\/requester(?:\/([^/]+))?)?$/);
  if (requestPath) {
   const rid = decodeURIComponent(requestPath[1]);
   if (!byRid(rid) || !inOrganization(user, rid)) return missing();
   const requester = requestPath[2] ? decodeURIComponent(requestPath[2]) : user.id;
   const mine = rest.endsWith("/requester");
   if (method === "POST" && !mine && !requestPath[2]) {
    const input = await body();
    if (!input || input.message != null && typeof input.message !== "string") return invalid();
    return json(await requestAccess(rid, input));
   }
   if (!mine && (method === "PUT" || requester !== user.id || !requestPath[2])) await assertAccess(rid, "compass:manage");
   if (method === "GET") {
    if (mine || requestPath[2]) return json((await requestOf(rid, requester)) ?? null);
    const start = Number(url.searchParams.get("startPage") ?? 0);
    if (!Number.isSafeInteger(start) || start < 0) return invalid();
    const values = await requestsPage(rid, start);
    return json({requests: values.slice(0, pageSize), nextPage: values.length > pageSize ? start + pageSize : null});
   }
   if (method === "PUT" && requestPath[2]) {
    const input = await body();
    if (!input || input.role != null && (typeof input.role !== "string" || !input.role)) return invalid();
    const request = await requestOf(rid, requester);
    if (!request) return missing();
    request.approval = request.approval.filter((entry) => entry.approver !== user.id);
    request.decliners = request.decliners.filter((id) => id !== user.id);
    if (input.role == null) request.decliners.push(user.id);
    else {
     applyGrantPatches(rid, [{patchOperation: "ADD", roleGrant: {role: input.role, principal: {type: "USER", id: requester}}}]);
     await saveState();
     request.approval.push({approver: user.id, role: input.role});
    }
    await kvSet(`${namespace}:${rid}`, requester, request);
    return json(request);
   }
   return undefined;
  }
  const resourcePath = rest.match(/^\/([^/]+)$/) ?? rest.match(/^\/roles\/([^/]+)\/share$/);
  if (!resourcePath || method !== "POST") return undefined;
  const rid = decodeURIComponent(resourcePath[1]);
  const resource = byRid(rid);
  if (!resource) return missing();
  await assertAccess(rid, "compass:share-resource");
  const input = await body();
  if (!input || typeof input !== "object") return invalid();
  const sharing = rest.startsWith("/roles/");
  if (sharing && !Array.isArray(input.patches)) return invalid();
  if (input.patches != null && (!Array.isArray(input.patches) || !input.patches.every(validPatch))) return invalid();
  if (!sharing) {
   await assertAccess(rid, "compass:write-resource");
   if (input.name != null && (typeof input.name !== "string" || !input.name.trim() || input.name.includes("/"))) return invalid();
   if (input.name != null && [".", ".."].includes(input.name.trim())) return invalid();
   if (input.description != null && typeof input.description !== "string") return invalid();
   if (input.name != null && resource.parent && childrenOf(resource.parent).some((child) => child.rid !== rid && child.name === input.name.trim() && !isTrashed(child))) return conflict("Compass:DuplicateName");
  }
  if (Array.isArray(input.patches)) {
   applyGrantPatches(rid, input.patches);
   await saveState();
  }
  if (!sharing) {
   if (input.name != null) resource.name = input.name.trim();
   if (input.description != null) resource.description = input.description;
   resource.updatedAt = new Date().toISOString();
   await flush();
  }
  return json({resource, grants: grantsOf(rid)});
 }
};
export default service;
