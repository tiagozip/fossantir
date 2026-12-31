import { kvGet, kvSet } from "../db";
import { assertAccess, requireWrite } from "../lib/access";
import { byRid } from "../lib/store";
import { createLiveDeployment, listLiveDeployments } from "./foundry-ml-live";
import { json, type Service } from "../router";

type Config = Record<string, unknown> & { modelRid: string; branch: string; revision: number; updatedAt: string };
type Preview = { liveRid: string; modelRid: string; modelVersionRid: string | null; projectRid: string | null; expiration: string; sessions: { rid: string; createdAt: string }[] };
const prefix = "/foundry-ml-live/api/deployment";
const namespace = "live-deployment-config";
const key = (model: string, branch: string) => `config:${model}:${branch}`;
const previewKey = (rid: string) => `preview:${rid}`;
const decode = (value: string) => decodeURIComponent(value);
const inputObject = (value: unknown): Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const missing = (rid: string) => json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound", parameters: { rid } }, 404);
const projectOf = (model: string): string | null => {
 const resource = byRid(model);
 if (!resource) return null;
 let parent = resource.parent;
 for (let i = 0; i < 20 && parent; i++) {
  const folder = byRid(parent);
  if (!folder) return null;
  if (folder.type === "compass-project") return folder.rid;
  parent = folder.parent;
 }
 return null;
};
const config = (model: string, branch: string) => kvGet<Config>(namespace, key(model, branch));
const preview = (rid: string) => kvGet<Preview>(namespace, previewKey(rid));

export default {
 name: "live-deployment-config",
 prefix,
 async handle({ path, method, body }: Parameters<Service["handle"]>[0]) {
  const rest = path.slice(prefix.length);
  const rebase = /^\/model\/([^/]+)\/branch\/([^/]+)\/rebase-onto\/([^/]+)\/config\/(rebase|status)$/.exec(rest);
  if (rebase) {
   const [, rawModel, rawSource, rawTarget, action] = rebase;
   const [model, source, target] = [rawModel, rawSource, rawTarget].map(decode);
   const id = `rebase:${model}:${source}:${target}`;
   if (action === "rebase" && method === "POST") {
    await requireWrite(model);
    const request = inputObject(await body());
    const previous = await config(model, source);
    const destination = await config(model, target);
    const updated: Config = { ...destination, ...previous, modelRid: model, branch: target, revision: Math.max(previous?.revision ?? 0, destination?.revision ?? 0) + 1, updatedAt: new Date().toISOString() };
    await kvSet(namespace, key(model, target), updated);
    const status = { status: "SUCCEEDED", modelRid: model, sourceBranch: source, targetBranch: target, strategy: request.strategy ?? "THEIRS", revision: updated.revision };
    await kvSet(namespace, id, status);
    return json(status);
   }
   if (action === "status" && method === "GET") {
    await assertAccess(model);
    return json((await kvGet(namespace, id)) ?? { status: "NOT_STARTED", modelRid: model, sourceBranch: source, targetBranch: target });
   }
  }
  const checks = /^\/model\/([^/]+)\/global-branch\/([^/]+)\/checks$/.exec(rest);
  if (checks && method === "GET") {
   const model = decode(checks[1]);
   const branch = decode(checks[2]);
   await assertAccess(model);
   const active = await config(model, branch);
   const defaultConfig = await config(model, "master");
   return json({ checks: [{ name: "liveDeploymentConfig", status: active || defaultConfig ? "PASSED" : "NOT_APPLICABLE", revision: active?.revision ?? defaultConfig?.revision ?? null }], modelRid: model, globalBranchRid: branch });
  }
  const modelConfig = /^\/model\/([^/]+)\/live-deployment-config$/.exec(rest);
  if (modelConfig) {
   const model = decode(modelConfig[1]);
   if (method === "GET") {
    await assertAccess(model);
    return json((await config(model, "master")) ?? { modelRid: model, configured: false });
   }
   if (method === "POST") {
    await requireWrite(model);
    const input = inputObject(await body());
    const branch = typeof input.branch === "string" ? input.branch : "master";
    const previous = await config(model, branch);
    const updated: Config = { ...previous, ...input, modelRid: model, branch, revision: (previous?.revision ?? 0) + 1, updatedAt: new Date().toISOString() };
    await kvSet(namespace, key(model, branch), updated);
    return json(updated);
   }
  }
  if (rest === "/notify-model-version" && method === "POST") {
   const input = inputObject(await body());
   if (typeof input.modelRid !== "string" || typeof input.modelVersionRid !== "string") return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
   await requireWrite(input.modelRid);
   const previous = await kvGet<string[]>(namespace, `versions:${input.modelRid}`) ?? [];
   const versions = [...new Set([...previous, input.modelVersionRid])];
   await kvSet(namespace, `versions:${input.modelRid}`, versions);
   return json({ modelRid: input.modelRid, modelVersionRids: versions });
  }
  if (rest === "/preview" && method === "POST") {
   const input = inputObject(await body());
   const modelRid = String(input.modelRid ?? input.modelVersionRid ?? "");
   if (!modelRid) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
   const modelVersionRid = typeof input.modelVersionRid === "string" ? input.modelVersionRid : null;
   await requireWrite(modelRid);
   const existingId = await kvGet<string>(namespace, `preview-for:${modelRid}:${modelVersionRid ?? ""}`);
   const existing = existingId ? await preview(existingId) : null;
   if (existing && Date.parse(existing.expiration) > Date.now()) return json(existing);
   const deployment = await createLiveDeployment({ modelRid, modelVersionRid, name: `Preview ${modelRid}`, replicas: 1 });
   const deployed = await deployment.json() as { liveDeploymentRid: string };
   const created: Preview = { liveRid: deployed.liveDeploymentRid, modelRid, modelVersionRid, projectRid: projectOf(modelRid), expiration: new Date(Date.now() + 60 * 60 * 1000).toISOString(), sessions: [] };
   await kvSet(namespace, previewKey(created.liveRid), created);
   await kvSet(namespace, `preview-for:${modelRid}:${modelVersionRid ?? ""}`, created.liveRid);
   if (created.projectRid) {
    const current = await kvGet<string[]>(namespace, `project:${created.projectRid}`) ?? [];
    await kvSet(namespace, `project:${created.projectRid}`, [...new Set([...current, created.liveRid])]);
   }
   return json(created);
  }
  const expiration = /^\/preview\/([^/]+)\/expiration$/.exec(rest);
  if (expiration && method === "GET") {
   const item = await preview(decode(expiration[1]));
   if (item) await assertAccess(item.modelRid);
   return item ? json({ expiration: item.expiration, liveRid: item.liveRid }) : missing(decode(expiration[1]));
  }
  if (rest === "/preview/session" && method === "POST") {
   const input = inputObject(await body());
   const liveRid = String(input.liveRid ?? input.liveDeploymentRid ?? "");
   const item = await preview(liveRid);
   if (!item || Date.parse(item.expiration) <= Date.now()) return missing(liveRid);
   await assertAccess(item.modelRid);
   const session = { rid: `ri.foundry-ml-live.main.session.${crypto.randomUUID()}`, createdAt: new Date().toISOString() };
   item.sessions.push(session);
   await kvSet(namespace, previewKey(liveRid), item);
   return json({ sessionRid: session.rid, liveRid, expiration: item.expiration });
  }
  const project = /^\/project\/([^/]+)\/all-(deployment-rids|deployments)$/.exec(rest);
  if (project && method === "GET") {
   const projectRid = decode(project[1]);
   await assertAccess(projectRid);
   const rids = await kvGet<string[]>(namespace, `project:${projectRid}`) ?? [];
   const previews = (await Promise.all(rids.map(preview))).filter((item): item is Preview => item !== undefined);
   const live = listLiveDeployments().filter((item) => projectOf(item.modelRid) === projectRid);
   const allRids = [...new Set([...previews.map((item) => item.liveRid), ...live.map((item) => item.liveDeploymentRid)])];
   return json(project[2] === "deployment-rids" ? { deploymentRids: allRids } : { deployments: live.map((item) => ({ ...item, ...previews.find((preview) => preview.liveRid === item.liveDeploymentRid) })) });
  }
  return undefined;
 },
} satisfies Service;
