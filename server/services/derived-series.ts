import { createHash } from "node:crypto";
import { kvGet } from "../db";
import { findRecord } from "../lib/dataset-records";
import { assertAccess, READ, requireWrite, WRITE } from "../lib/access";
import objectsWriteback, { allActionTypes } from "./objects-writeback";
import { objectTypes } from "./phonograph2-objects";
import seriesCatalog from "./series-catalog";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { json, type Ctx, type Service } from "../router";
import quiver, { quiverArtifacts } from "./quiver";

type Json = Record<string, unknown>;
const record = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const invoke = (service: Service, ctx: Ctx, suffix: string, input: unknown) => {
 const path = `${service.prefix}${suffix}`;
 return service.handle({...ctx, path, url: new URL(`http://localhost${path}`), body: async () => input});
};
const delegate = (ctx: Ctx, suffix: string, input: unknown) => invoke(quiver, ctx, suffix, input);
const invalid = (message: string) => invalidArgument("Default:InvalidArgument", {message});
let writes: Promise<unknown> = Promise.resolve();
const exclusive = <T>(task: () => Promise<T>) => {
 const next = writes.then(task, task);
 writes = next.catch(() => undefined);
 return next;
};
const ontologyWrite = async (ctx: Ctx, operation: string, input: Json, artifact: Json, registration?: Json) => {
 const rid = String(input.derivedSeriesArtifactRid);
 const value = artifact.value as Json;
 const spec = value.singleDerivedSeriesArtifactValue;
 if (!record(spec)) return invalid("only single derived sensor artifacts are supported for ontology writes");
 const type = objectTypes().find((item) => item.rid === spec.boundObjectTypeRid);
 if (!type) return resourceNotFound("Default:NotFound", {objectTypeRid: spec.boundObjectTypeRid});
 if (registration?.sensorObjectTypeRid && registration.sensorObjectTypeRid !== type.rid) return invalid("delete the existing sensor before changing its object type");
 await requireWrite(rid, type.datasetRid);
 const request = input.ontologyRequest;
 const deleting = operation === "delete-from-ontology";
 const tag = deleting ? "deleteSensorObjectsRequest" : "writeToSensorObjectTypeRequest";
 if (!record(request) || request.type !== tag || !record(request[tag])) return invalid(`ontologyRequest.${tag} is required`);
 const options = request[tag] as Json;
 const key = registration?.sensorPrimaryKey ?? createHash("sha256").update(rid).digest("hex");
 const existing = await findRecord(type.datasetRid, type.primaryKey, String(key));
 const kind = deleting ? "delete" : existing ? "modify" : "create";
 const actionRid = options[`${kind === "create" ? "add" : kind}ObjectActionTypeRid`];
 if (typeof actionRid !== "string") return invalid(`an ${kind} object action type is required`);
 const definition = allActionTypes().find((item) => item.metadata.rid === actionRid);
 if (!definition) return resourceNotFound("Default:NotFound", {actionTypeRid: actionRid});
 const objectRid = `ri.phonograph2-objects.main.object.${type.id}.${encodeURIComponent(String(key))}`;
 const values: Json = {[type.primaryKey]: key, objectRid};
 if (!deleting) {
  const info = spec.boundObjectOntologyInfo;
  if (!record(info) || info.type !== "sensorObjectType" || !record(info.sensorObjectType) || !record(info.sensorObjectType.propertyValueMap)) return invalid("sensorObjectType.propertyValueMap is required");
  for (const [propertyRid, value] of Object.entries(info.sensorObjectType.propertyValueMap)) {
   const field = type.fields.find((field) => propertyRid === field.name || propertyRid === `ri.ontology.main.property.${type.id}.${field.name}`);
   if (!field || field.name === type.primaryKey || !record(value)) return invalid(`invalid sensor property ${propertyRid}`);
   if (!["stringValue", "booleanValue", "nullValue"].includes(String(value.type))) return invalid(`unsupported sensor value ${propertyRid}`);
   const plain = value.type === "nullValue" ? null : value[String(value.type)];
   if (value.type === "stringValue" && typeof plain !== "string" || value.type === "booleanValue" && typeof plain !== "boolean") return invalid(`invalid sensor value ${propertyRid}`);
   values[field.name] = plain;
  }
 }
 const rules = definition.actionTypeLogic?.logic?.rules ?? [];
 const rule = rules.find((rule: {type: string}) => rule.type === `${kind === "create" ? "add" : kind}ObjectRule`);
 const parameters: Json = {};
 if (rule) {
  const config = rule[rule.type];
  if (config.objectTypeId !== type.id) return invalid("action object type does not match the sensor type");
  for (const [property, reference] of Object.entries(config.propertyValues ?? {})) {
   if (record(reference) && typeof reference.parameterId === "string") parameters[reference.parameterId] = values[property];
  }
  const target = config.objectToModify ?? config.objectToDelete;
  if (target) parameters[target] = objectRid;
 } else {
  if (actionRid !== `ri.actions.main.action-type.${kind}-${type.id}`) return invalid("unsupported sensor action rule");
  Object.assign(parameters, values);
 }
 if (!deleting || existing) {
  const response = await invoke(objectsWriteback, ctx, "/actions", {actionTypeRid: actionRid, parameters});
  if (!response?.ok) return response;
 }
 const response = deleting
  ? await invoke(seriesCatalog, ctx, "/derived/batch-delete", [rid])
  : await invoke(seriesCatalog, ctx, "/derived", {derivedSeriesId: rid, sensorPrimaryKey: key, sensorObjectTypeRid: type.rid, artifactVersion: artifact.artifactVersion, versionedCodexTemplate: spec.versionedCodexTemplate});
 if (!response?.ok) return response;
 return new Response(null, {status: 204});
};

export default {
 name: "derived-series",
 prefix: "/ai-fde/api/derived-series",
 handle: async (ctx) => {
  if (ctx.method !== "POST") return undefined;
  const operation = ctx.path.split("/").at(-1);
  if (!["create", "update", "write-to-ontology", "delete-from-ontology", "status"].includes(operation ?? "")) return undefined;
  const input = await ctx.body();
  if (!record(input)) return invalidArgument("Default:InvalidArgument", {});
  if (operation === "create") {
   if (typeof input.name !== "string" || !record(input.value) || typeof input.value.type !== "string" || !input.value.type.toLowerCase().includes("derivedseries")) return invalidArgument("Default:InvalidArgument", {message: "name and derived series artifact value are required"});
   const folder = record(input.parent) ? input.parent.folderRid : undefined;
   if (typeof folder === "string") await requireWrite(folder);
   const response = await delegate(ctx, "/artifacts/v1", {...input, metadata: {type: input.value.type === "singleDerivedSeriesArtifactValue" ? "singleDerivedSeriesMetadata" : "derivedSeriesMetadata"}});
   if (!response?.ok) return response;
   const {id} = await response.json();
   const published = await delegate(ctx, `/artifacts/v1/${id}/publish`, input);
   if (!published?.ok) return published;
   return json({derivedSeriesArtifactRid: id, ...(await published.json())});
  }
  const rid = input.derivedSeriesArtifactRid;
  if (typeof rid !== "string") return invalidArgument("Default:InvalidArgument", {message: "derivedSeriesArtifactRid is required"});
  await assertAccess(rid, operation === "status" ? READ : WRITE);
  const artifact = quiverArtifacts().filter((item) => item.artifactRid === rid).at(-1);
  if (!artifact?.metadata.type.toLowerCase().includes("derivedseries")) return resourceNotFound("Default:NotFound", {derivedSeriesArtifactRid: rid});
  if (operation === "update") {
   if (!record(input.value) || typeof input.value.type !== "string" || !input.value.type.toLowerCase().includes("derivedseries")) return invalidArgument("Default:InvalidArgument", {message: "derived series artifact value is required"});
   return delegate(ctx, `/artifacts/v1/${rid}/publish`, input);
  }
  if (operation === "status") {
   const catalog = await kvGet<{derived?: Record<string, Json>}>("time-series-catalog", "catalog");
   const registration = catalog?.derived?.[rid];
   const type = objectTypes().find((item) => item.rid === registration?.sensorObjectTypeRid);
   const sensor = type && typeof registration?.sensorPrimaryKey === "string" ? await findRecord(type.datasetRid, type.primaryKey, registration.sensorPrimaryKey) : undefined;
   const state = !registration ? {type: "emptyOntologyStatus", emptyOntologyStatus: {}}
    : registration.sensorPrimaryKey ? {type: "singleDerivedSensorOntologyStatus", singleDerivedSensorOntologyStatus: !sensor ? {type: "missingSensorObject", missingSensorObject: {}} : registration.artifactVersion === artifact.artifactVersion ? {type: "upToDateObject", upToDateObject: {}} : {type: "sensorObjectOutOfDate", sensorObjectOutOfDate: {}}}
    : {type: "emptyOntologyStatus", emptyOntologyStatus: {}};
   return json({...state, status: registration && (!registration.sensorPrimaryKey || sensor) ? "LIVE" : "UNKNOWN", artifactVersion: artifact.artifactVersion});
  }
  if (operation !== "write-to-ontology" && operation !== "delete-from-ontology") return undefined;
  return exclusive(async () => {
   const latest = await kvGet<{derived?: Record<string, Json>}>("time-series-catalog", "catalog");
   return ontologyWrite(ctx, operation, input, artifact as unknown as Json, latest?.derived?.[rid]);
  });
 }
} satisfies Service;
