import { getProvider, listProviders } from "../lib/accounts";
import { kvGet, kvSet } from "../db";
import { isAdminCaller } from "../lib/access";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { json, type Service } from "../router";

const base = "/control-panel/api";
const providerId = (rid: string) => rid.replace(/^ri\.multipass\.\.authentication-provider\./, "");

export default {
 name: "mfa-management",
 prefix: `${base}/mfa`,
 handle: async ({ path, method }) => {
  const rest = path.slice(base.length);
  if (rest === "/mfa/is-available" && method === "GET") {
   const providers = await listProviders();
   return json({ isAvailable: providers.some((provider) => provider.enabled) });
  }
  const match = rest.match(/^\/mfa\/provider\/([^/]+)(?:\/method\/([^/]+))?$/);
  if (!match) return undefined;
  const read = method === "GET" && !match[2];
  const write = method === "PUT" && !!match[2];
  if (!read && !write) return undefined;
  if (write && !isAdminCaller()) return permissionDenied();
  const rid = decodeURIComponent(match[1]);
  const provider = await getProvider(providerId(rid));
  if (!provider) return resourceNotFound("Default:NotFound", { providerRid: rid });
  if (read) return json((await kvGet<{ method: string }>("mfa-methods", provider.id))?.method ?? null);
  const value = decodeURIComponent(match[2]);
  if (value !== "TWO_FA" && value !== "EXTERNAL") return invalidArgument("Default:InvalidArgument", { mfaMethod: value });
  await kvSet("mfa-methods", provider.id, { method: value });
  return json(null);
 },
} satisfies Service;
