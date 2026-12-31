import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { assertAccess, READ, WRITE } from "../lib/access";
import { resourceNotFound } from "../lib/conjure";
import { deployments } from "./code-workspaces";
import { json, type Service } from "../router";

const prefix = "/foundry-container-service/api/deployments";
const namespace = "deployment-model-registrations";

export default {
 name: "model-registration",
 prefix,
 handle: async ({ path, method }) => {
  const match = /^\/([^/]+)\/(?:lms\/)?models(?:\/([^/]+))?$/.exec(path.slice(prefix.length));
  if (!match) return undefined;
  const rid = decodeURIComponent(match[1]);
  const model = match[2] && decodeURIComponent(match[2]);
  const deployment = deployments.find((entry) => entry.deploymentRid === rid);
  if (!deployment) return resourceNotFound(undefined, { deploymentRid: rid });
  await assertAccess(deployment.containerRid, method === "GET" ? READ : WRITE);
  if (!model && method === "GET") return json({ models: (await kvGet<string[]>(namespace, rid)) ?? [] });
  if (!model || !["POST", "DELETE"].includes(method)) return undefined;
  await migrate();
  return transaction(async () => {
   await pg`select pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${rid}))`;
   const models = (await kvGet<string[]>(namespace, rid)) ?? [];
   const updated = method === "POST" ? [...new Set([...models, model])] : models.filter((item) => item !== model);
   if (updated.length !== models.length || updated.some((item, index) => item !== models[index])) await kvSet(namespace, rid, updated);
   return new Response(null, { status: 204 });
  });
 },
} satisfies Service;
