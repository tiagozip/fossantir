import { isDeepStrictEqual } from "node:util";
import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { type Ctx, json, type Service } from "../router";
import enrollmentPermissions from "./enrollments-permissions";

type Monitor = Record<string, unknown> & { id: string; enrollmentRid: string; events: Array<Record<string, unknown>> };
const prefix = "/usage-aggregator/api/monitor/enrollment";
const namespace = "usage-monitors";
const response = (monitors: Monitor[]) => json({ monitors });
const monitorNotFound = (enrollmentRid: string, monitorRid: string) =>
 resourceNotFound("MonitorService:MonitorNotFound", { enrollmentRid, monitorRid });

export default {
 name: "usage-monitors",
 prefix,
 handle: async (ctx: Ctx) => {
  const { path, method, body } = ctx;
  const match = /^\/([^/]+)(?:\/(create|monitor\/([^/]+)(?:\/(edit|delete|events))?))?$/.exec(path.slice(prefix.length));
  if (!match) return undefined;
  const enrollmentRid = decodeURIComponent(match[1]);
  const monitorRid = match[3] ? decodeURIComponent(match[3]) : undefined;
  const action = match[4];
  const writing = match[2] === "create" || action === "edit" || action === "delete";
  const permPath = `${enrollmentPermissions.prefix}/${writing ? "edit" : "view"}-metric-widgets/${encodeURIComponent(enrollmentRid)}`;
  const permRes = await enrollmentPermissions.handle({ ...ctx, path: permPath, method: "GET", url: new URL(permPath, ctx.url) });
  if (!permRes || !(await permRes.json())) return permissionDenied();
  const input = method === "POST" ? await body() : undefined;
  if (!match[2] && (method === "GET" || method === "POST")) {
   const monitors = (await kvGet<Monitor[]>(namespace, enrollmentRid)) ?? [];
   if (method === "GET") return response(monitors);
   if (input?.scope !== undefined) {
    return response(monitors.filter((monitor) => isDeepStrictEqual(monitor.scope, input.scope) || monitor.resourceRid === input.scope));
   }
   if (input?.resourceRid !== undefined) {
    return response(monitors.filter((monitor) => monitor.resourceRid === input.resourceRid || monitor.scope === input.resourceRid));
   }
   return response(monitors);
  }
  if (monitorRid && !action && method === "GET") {
   const monitor = ((await kvGet<Monitor[]>(namespace, enrollmentRid)) ?? []).find((m) => m.id === monitorRid);
   return monitor ? json(monitor) : monitorNotFound(enrollmentRid, monitorRid);
  }
  if (monitorRid && action === "events" && method === "GET") {
   const monitor = ((await kvGet<Monitor[]>(namespace, enrollmentRid)) ?? []).find((m) => m.id === monitorRid);
   return monitor ? json({ events: monitor.events }) : monitorNotFound(enrollmentRid, monitorRid);
  }
  if (method !== "POST" && method !== "DELETE") return undefined;
  if (!((!monitorRid && match[2] === "create" && method === "POST") || (monitorRid && ((action === "edit" && method === "POST") || (action === "delete" && method === "DELETE"))))) return undefined;
  if (method === "POST" && (!input || typeof input !== "object" || Array.isArray(input))) return invalidArgument(undefined, { message: "monitor details are required" });
  await migrate();
  return transaction(async () => {
   await pg`select pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${enrollmentRid}))`;
   const monitors = (await kvGet<Monitor[]>(namespace, enrollmentRid)) ?? [];
   if (!monitorRid) {
    const monitor: Monitor = { ...input, id: `ri.usage-aggregator.main.monitor.${crypto.randomUUID()}`, enrollmentRid, events: [{ type: "CREATED", timestamp: new Date().toISOString() }] };
    monitors.push(monitor);
    await kvSet(namespace, enrollmentRid, monitors);
    return json(monitor);
   }
   const index = monitors.findIndex((m) => m.id === monitorRid);
   if (index === -1) return monitorNotFound(enrollmentRid, monitorRid);
   if (action === "delete") monitors.splice(index, 1);
   else monitors[index] = { ...monitors[index], ...input, id: monitorRid, enrollmentRid, events: [...monitors[index].events, { type: "EDITED", timestamp: new Date().toISOString() }] };
   await kvSet(namespace, enrollmentRid, monitors);
   return action === "delete" ? new Response(null, { status: 204 }) : json(monitors[index]);
  });
 },
} satisfies Service;
