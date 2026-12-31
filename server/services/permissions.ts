import { kvGet } from "../db";
import { operationsForResource, refreshCustomRoles, resolvePrincipal } from "../lib/authz";
import { invalidArgument, permissionDenied } from "../lib/conjure";
import type { RoleGrant } from "../lib/compass-state";
import { currentUser } from "../lib/current-user";
import { missingMarkings } from "../lib/markings-enforce";
import { byRid } from "../lib/store";
import { json, type Service } from "../router";
import markings from "./markings";

const prefix = "/monocle/api/permissions";
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === "string");
const handle: Service["handle"] = async (ctx) => {
 if (ctx.method !== "POST") return undefined;
 if (ctx.path.endsWith("/v1/permissions/batch/permissions")) {
  const input = await ctx.body();
  const requests = Array.isArray(input) ? input : object(input) ? input.requests ?? input.seriesIds ?? input.resources : undefined;
  if (!Array.isArray(requests)) return invalidArgument();
  const series = (await kvGet<Record<string, {node?: {raw?: {datasetRid?: string}; datasetSeries?: {datasetRid?: string}}; createdBy?: string}>>("time-series-catalog", "series")) ?? {};
  const syncs = (await kvGet<{syncs?: Record<string, {id: string}>}>("time-series-sync", "state"))?.syncs ?? {};
  const principal = await resolvePrincipal();
  await refreshCustomRoles();
  const permissions: Record<string, boolean> = {};
  const responses = await Promise.all(requests.map(async item => {
   const key = typeof item === "string" ? item : String(item?.seriesId ?? item?.datasetSeries?.seriesId ?? item?.resourceRid ?? "");
   const node = series[key]?.node;
   const storedRid = node?.raw?.datasetRid ?? node?.datasetSeries?.datasetRid ?? (syncs[key] ? key : undefined);
   const rid = storedRid ?? item?.datasetSeries?.datasetRid ?? item?.datasetRid ?? item?.syncRid ?? item?.resourceRid ?? (byRid(key) ? key : undefined);
   const target = typeof rid === "string" && byRid(rid) ? rid : undefined;
   const operations = target ? (await missingMarkings(principal, target)).length ? [] : operationsForResource(target, principal, ["compass:view", "compass:edit"], true) : !rid && series[key] && !principal.disabled && (principal.isAdmin || series[key].createdBy === principal.id) ? ["compass:view"] : [];
   const allowed = operations.includes("compass:view");
   if (key) permissions[key] = allowed;
   return {key, seriesId: key, hasPermission: allowed, canView: allowed, canEdit: operations.includes("compass:edit"), operations};
  }));
  return json({permissions, responses});
 }
 const operation = ctx.path.slice(ctx.path.indexOf("/permissions") + "/permissions".length);
 if (!["/containers", "/data", "/markings", "/markings-with-changes", "/operations-with-changes", "/operations-with-changes/shared"].includes(operation)) return undefined;
 const input = await ctx.body();
 if (!object(input)) return invalidArgument();
 const userId = input.userIdToImpersonate;
 if (userId !== undefined && typeof userId !== "string") return invalidArgument();
 if (userId && userId !== currentUser().id && !currentUser().isAdmin) return permissionDenied();
 const resources = input.rids ?? input.resources ?? [];
 if (!strings(resources)) return invalidArgument();
 const changes = operation.includes("-with-changes") && object(input.changes) ? input.changes : {};
 const roleOverrides: Record<string, RoleGrant[]> = Object.fromEntries(Object.entries(changes).flatMap(([rid, change]) => {
  if (!object(change) || !Array.isArray(change.roleGrants)) return [];
  return [[rid, change.roleGrants.filter((grant): grant is RoleGrant => object(grant) && typeof grant.role === "string" && object(grant.principal) && typeof grant.principal.id === "string" && ["USER", "GROUP", "EVERYONE"].includes(String(grant.principal.type)))]];
 }));
 if (operation === "/markings" || operation === "/markings-with-changes") {
  const converted = Object.fromEntries(Object.entries(changes).map(([rid, raw]) => {
   const patches = Array.isArray(raw) ? raw : [];
   return [rid, {markingIdsToAdd: patches.flatMap(patch => patch?.type === "addMarkings" ? patch.addMarkings?.markingIds ?? [] : []), markingIdsToRemove: patches.flatMap(patch => patch?.type === "removeMarkings" ? patch.removeMarkings?.markingIds ?? [] : [])}];
  }));
  return markings.handle({...ctx, path: `/multipass/api/authz/markings/resources/summaries${operation.endsWith("with-changes") ? "/changes" : ""}`, body: async () => ({...input, resources, changes: converted})});
 }
 const principal = await resolvePrincipal(userId as string | undefined);
 await refreshCustomRoles();
 const evaluate = async (rid: string) => {
  if (!byRid(rid)) return {operations: [] as string[], access: "NOT_APPLICABLE"};
   const requested = strings(input.operations) ? input.operations : [];
   const operations = operationsForResource(rid, principal, requested, true, roleOverrides);
   const missing = operation === "/data" ? await missingMarkings(principal, rid) : [];
   const usable = missing.length > 0 ? [] : operations;
   const access = usable.includes("compass:change-resource-permission") ? "OWNER" : usable.includes("compass:edit") ? "EDIT" : usable.includes("compass:view") ? "VIEW" : usable.includes("compass:discover") ? "DISCOVER" : "NONE";
   return {operations: usable, access};
 };
 const evaluated = await Promise.all(resources.map(async rid => [rid, await evaluate(rid)] as const));
 if (operation === "/containers" || operation === "/data") return json({permissions: Object.fromEntries(evaluated.map(([rid, result]) => [rid, result.access]))});
 const operations = Object.fromEntries(evaluated.map(([rid, result]) => [rid, result.operations]));
 if (operation.endsWith("/shared")) {
  const lists = Object.values(operations);
  return json({operations: lists.length ? lists[0].filter(op => lists.every(list => list.includes(op))) : []});
 }
 return json({resourceToOperationsMap: operations});
};
export default {name: "monocle-permissions", prefix, handle} satisfies Service;
export const multipassPermissions = {name: "multipass-permissions", prefix: "/multipass/api/permissions", handle} satisfies Service;
export const compassPermissions = {name: "compass-permissions", prefix: "/compass/api/permissions", handle} satisfies Service;
export const monocleSeriesPermissions = {name: "monocle-series-permissions", prefix: "/monocle/api/v1/permissions/batch/permissions", handle} satisfies Service;
export const multipassSeriesPermissions = {name: "multipass-series-permissions", prefix: "/multipass/api/v1/permissions/batch/permissions", handle} satisfies Service;
export const codexHubSeriesPermissions = {name: "codex-hub-series-permissions", prefix: "/codex-hub/api/v1/permissions/batch/permissions", handle} satisfies Service;
export const compassSeriesPermissions = {name: "compass-series-permissions", prefix: "/compass/api/v1/permissions/batch/permissions", handle} satisfies Service;
