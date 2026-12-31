import { authorize, claim, READ, WRITE } from "../lib/access";
import { endpointNotFound, invalidArgument, resourceNotFound } from "../lib/conjure";
import { persistentMap } from "../lib/persistent-state";
import { json, type Service } from "../router";

type Job = Record<string, unknown> & { rid: string; importRid: string; status: string; buildInfo: Record<string, unknown> };
const { map: jobs, save } = await persistentMap<string, Job>("ai-fde", "ontologize-object-jobs");
const { map: namespaces, save: saveNamespaces } = await persistentMap<string, { extractedTextsUpdatedAt: string }>("ai-fde", "ontologize-extracted-text-namespaces");
const prefix = "/ai-fde/api/ontologize";
const missing = (rid: string) => resourceNotFound(undefined, {ontologizeJobRid: rid});
const timestamp = () => new Date().toISOString();
const allowed = async (job: Job, operation: string) =>
 (await authorize(job.rid, operation)).allowed && (await authorize(job.importRid, READ)).allowed;
const visible = async (values: Job[]) => {
 const checks = await Promise.all(values.map(job => allowed(job, READ)));
 return values.filter((_, index) => checks[index]);
};
const startBuild = async (job: Job, options: Record<string, unknown> = {}) => {
 const startedAt = timestamp();
 const buildRid = `ri.build2.main.build.${crypto.randomUUID()}`;
 job.status = "QUEUED";
 job.buildInfo = {buildRid, status: "QUEUED", requestedAt: startedAt, ...options};
 jobs.set(job.rid, job);
 await save();
 return job.buildInfo;
};

export default {
 name: "ontologize-job-management",
 prefix,
 handle: async ({path, method, body}) => {
  const rest = path.slice(prefix.length);
  if (rest === "/create-ontologize-job" && method === "POST") {
   const input = await body();
   if (!input || typeof input.importRid !== "string") return invalidArgument();
   if (!(await authorize(input.importRid, READ)).allowed) return missing(input.importRid);
   const rid = `ri.ontologize.main.object-job.${crypto.randomUUID()}`;
   claim(rid, "ontologize-job");
   const job: Job = {...input, rid, ontologizeJobRid: rid, importRid: input.importRid, status: "NOT_STARTED", buildInfo: {status: "NOT_STARTED"}};
   jobs.set(rid, job); await save(); return json(job);
  }
  if (rest === "/all-object-jobs" && method === "GET") return json(await visible([...jobs.values()]));
  const byImport = rest.match(/^\/all-object-jobs\/([^/]+)$/);
  if (byImport && method === "GET") return json(await visible([...jobs.values()].filter(job => job.importRid === decodeURIComponent(byImport[1]))));
  const objectJob = rest.match(/^\/object-job\/([^/]+)$/);
  if (objectJob && method === "GET") { const job = jobs.get(decodeURIComponent(objectJob[1])); return job && await allowed(job, READ) ? json(job) : missing(objectJob[1]); }
  const namespace = rest.match(/^\/update-extracted-texts\/([^/]+)$/);
  if (namespace && method === "PUT") { const value = {extractedTextsUpdatedAt: timestamp()}; namespaces.set(decodeURIComponent(namespace[1]), value); await saveNamespaces(); return json(value); }
  if (rest === "/kickoff-build-v2" && method === "POST") {
   const input = await body(); const job = jobs.get(input?.ontologizeJobRid);
   if (!job || !(await allowed(job, WRITE))) return missing(input?.ontologizeJobRid ?? "");
   return json(await startBuild(job, {reextractAllTexts: input.reextractAllTexts === true, snapshotOntologizeJob: input.snapshotOntologizeJob}));
  }
  const match = rest.match(/^\/([^/]+)\/(build-info|delete|kickoff-build|reset-media-sets|update-extracted-texts|update-object-job)$/);
  if (!match) return endpointNotFound("OntologizeJobManagementService", method, path);
  const rid = decodeURIComponent(match[1]); const operation = match[2]; const job = jobs.get(rid);
  if (!job || !(await allowed(job, method === "GET" ? READ : WRITE))) return missing(rid);
  if (operation === "build-info" && method === "GET") return json(job.buildInfo);
  if (operation === "delete" && method === "DELETE") { jobs.delete(rid); await save(); return json({}); }
  if (operation === "kickoff-build" && method === "POST") return json(await startBuild(job));
  if (operation === "reset-media-sets" && method === "PUT") { job.mediaSets = []; job.status = "NOT_STARTED"; job.buildInfo = {status: "NOT_STARTED"}; }
  else if (operation === "update-extracted-texts" && method === "PUT") job.extractedTextsUpdatedAt = timestamp();
  else if (operation === "update-object-job" && method === "PUT") {
   const input = await body();
   if (!input || typeof input !== "object" || Array.isArray(input)) return invalidArgument();
   const media = input.mediaTypes;
   const exports = new Set((job.exportMediaTypes ?? []) as string[]);
   const extracts = new Set((job.extractTextOnlyMediaTypes ?? []) as string[]);
   if (media) {
    for (const type of media.addMediaContentTypes ?? []) exports.add(type);
    for (const type of media.stopMediaContentTypes ?? []) exports.delete(type);
    for (const type of media.addExtractTextOnlyMediaTypes ?? []) extracts.add(type);
    for (const type of media.removeExtractTextOnlyMediaTypes ?? []) extracts.delete(type);
   }
   for (const field of ["separateDocumentMediaSet", "configuration", "ontologizePropertyTypes", "atomized", "manuallyEnteredDataFilter"]) if (Object.hasOwn(input, field)) job[field] = input[field];
   if (Object.hasOwn(input, "propertyTypesToInclude")) job.sharedPropertyTypeRids = input.propertyTypesToInclude;
   job.exportMediaTypes = [...exports]; job.extractTextOnlyMediaTypes = [...extracts];
  }
  else return undefined;
  jobs.set(rid, job); await save(); return json(job);
 }
} satisfies Service;
