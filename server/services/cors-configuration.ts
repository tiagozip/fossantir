import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { invalidArgument } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const namespace = "cors-configurations";
export const corsConfiguration: Service = {
 name: "cors-configuration",
 prefix: "/control-panel/api/cors/enrollment",
 handle: async ({ path, method, body }) => {
  const match = path.match(/^\/control-panel\/api\/cors\/enrollment\/([^/]+)(\/is-available)?$/);
  if (!match || (method !== "GET" && (method !== "PUT" || match[2]))) return undefined;
  const enrollment = decodeURIComponent(match[1]);
  if (!currentUser().isAdmin) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied", parameters: {} }, 403);
  const read = async () => (await kvGet<Record<string, unknown>>(namespace, enrollment)) ?? {};
  if (method === "GET") {
   const configurations = await read();
   return json(match[2] ? Object.keys(configurations).length > 0 : configurations);
  }
  const patch = await body();
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return invalidArgument();
  if (patch.configuration != null && (typeof patch.configuration !== "object" || Array.isArray(patch.configuration))) return invalidArgument();
  const domain = String(patch.domain ?? patch.domainName ?? "").trim().toLowerCase();
  if (!/^[a-z0-9.-]+$/.test(domain)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Fossantir:InvalidCorsDomain", parameters: { domain } }, 400);
  const entry = patch.configuration ?? patch;
  const origins = entry?.allowedOrigins ?? entry?.origins;
  if (Array.isArray(origins) && origins.some((origin: unknown) => !/^https?:\/\/[^\s/]+$/.test(String(origin)))) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Fossantir:InvalidCorsOrigin", parameters: { domain } }, 400);
  await migrate();
  return transaction(async () => {
   await pg`select pg_advisory_xact_lock(hashtext(${`cors-configuration:${enrollment}`}))`;
   const next = { ...await read() };
   if (patch.configuration === null || patch.allowedOrigins === null) delete next[domain];
   else next[domain] = Array.isArray(origins) ? { ...entry, allowedOrigins: [...new Set(origins.map((origin: unknown) => String(origin).replace(/\/+$/, "")))] } : entry;
   await kvSet(namespace, enrollment, next);
   return json(next);
  });
 },
};
