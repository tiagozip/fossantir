import { assertAccess, requireWrite } from "../lib/access";
import { persistentMap } from "../lib/persistent-state";
import { endpointNotFound } from "../lib/conjure";
import { json, type Service } from "../router";

type Job = Record<string, unknown> & { id: string; ontologizeJobRid: string; importRid: string };
const { map: jobs, save } = await persistentMap<string, Job>("ai-fde", "links-ontologize-jobs");
const prefix = "/ai-fde/api/ontologize/links";
const missing = (id: string) => json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound", parameters: { id } }, 404);

export default {
 name: "links-ontologize-jobs",
 prefix,
 handle: async ({ path, method, body }) => {
  const rest = path.slice(prefix.length);
  if (rest === "" && method === "POST") {
   const input = await body() as Record<string, unknown>;
   if (!input || typeof input.importRid !== "string" || !input.importRid.trim())
    return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", parameters: { field: "importRid" } }, 400);
   await requireWrite(input.importRid);
   const id = `ri.ontologize.main.links-job.${crypto.randomUUID()}`;
   const job: Job = { ...input, id, ontologizeJobRid: id, importRid: input.importRid };
   jobs.set(id, job);
   await save();
   return json(job);
  }
  const parts = rest.split("/").filter(Boolean).map(decodeURIComponent);
  const v2 = parts[0] === "v2";
  const key = parts[v2 ? 1 : 0];
  if (key && parts.length === (v2 ? 3 : 2) && parts.at(-1) === "all" && method === "GET") {
   await assertAccess(key);
   const found = [...jobs.values()].filter((job) => job.importRid === key);
   return json({ jobs: found });
  }
  if (key && parts.length === (v2 ? 2 : 1)) {
   const existing = jobs.get(key);
   if (existing && method === "GET") await assertAccess(existing.importRid);
   if (existing && method === "DELETE") await requireWrite(existing.importRid);
   if (method === "GET") return existing ? json(existing) : missing(key);
   if (!v2 && method === "DELETE") {
    if (!jobs.delete(key)) return missing(key);
    await save();
    return json({});
   }
  }
  if (!v2 && key && parts.length === 2 && parts[1] === "update-links-job" && method === "PUT") {
   const job = jobs.get(key);
   if (!job) return missing(key);
   await requireWrite(job.importRid);
   const update = await body() as Record<string, unknown>;
   for (const field of ["sparkProfiles", "dsrLoadLevels", "manuallyEnteredDataFilter"])
    if (Object.hasOwn(update, field)) job[field] = update[field];
   jobs.set(key, job);
   await save();
   return json(job);
  }
  return endpointNotFound("LinksOntologizeJobsService", method, path);
 },
} satisfies Service;
