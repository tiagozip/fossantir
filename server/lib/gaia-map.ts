import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { currentUser } from "./current-user";
import { conjureErrorResponse } from "./conjure";
import { json, type Ctx } from "../router";
import { executeRender } from "../services/map-tiles";
import { authorize, WRITE } from "./access";
import { resources, now, byRid, flush } from "./store";

type Obj = Record<string, any>;
type GaiaMap = { mapId: string; owner: string; title: string; description?: string; tags: unknown[]; layers: Obj[]; annotations: Obj[]; connections: string[]; requiredSecurity: Obj; discretionarySecurity: Obj };
const rec = (value: unknown): Obj => value && typeof value === "object" && !Array.isArray(value) ? value as Obj : {};
const invalid = (message: string) => conjureErrorResponse("INVALID_ARGUMENT", undefined, { message });
const missing = () => conjureErrorResponse("NOT_FOUND", undefined, { message: "map or item not found" });
const denied = () => conjureErrorResponse("PERMISSION_DENIED", undefined, { message: "map is not accessible" });
const idOf = (body: Obj) => typeof body.mapId === "string" ? body.mapId : typeof body.mapGid === "string" ? body.mapGid : "";
const itemId = (item: Obj) => {
 const id = item.id ?? item.layerId ?? item.annotationId;
 return typeof id === "string" ? id : "";
};
const uniqueItems = (existing: Obj[], additions: Obj[]) => {
 const ids = [...existing, ...additions].map(itemId);
 return new Set(ids).size === ids.length;
};
const isRecord = (item: unknown): item is Obj => item !== null && typeof item === "object" && !Array.isArray(item);
const withId = (item: Obj) => itemId(item) ? item : { ...item, id: crypto.randomUUID() };
const load = (id: string) => kvGet<GaiaMap>("gaia-map", id);
const allowed = (map: GaiaMap) => currentUser().isAdmin || currentUser().id === map.owner;
const dataLayerIds = (map: GaiaMap) => [...new Set(map.layers.flatMap((layer) => typeof layer.dataLayerId === "string" ? [layer.dataLayerId] : []))];
const create = async (input: Obj, source?: GaiaMap) => {
 const mapId = `ri.gaia.main.map.${crypto.randomUUID()}`;
 const map: GaiaMap = source ? { ...structuredClone(source), mapId, owner: currentUser().id, title: String(input.title ?? `${source.title} (copy)`), connections: [] } : {
  mapId, owner: currentUser().id, title: input.title.trim(), description: input.description,
  tags: Array.isArray(input.tags) ? input.tags : [], layers: (input.layers ?? []).map((layer: unknown) => withId(rec(layer))), annotations: [], connections: [], requiredSecurity: rec(input.requiredSecurity), discretionarySecurity: rec(input.discretionarySecurity)
 };
 await kvSet("gaia-map", mapId, map);
 return json({ mapId, map });
};

const convert = async (map: GaiaMap, input: Obj) => {
 const parent = byRid(String(input.parentFolderRid ?? map.requiredSecurity.namespace ?? ""));
 const rid = `ri.opus.main.map.${crypto.randomUUID()}`;
 const layers = Object.fromEntries(map.layers.map((layer) => [itemId(layer), structuredClone(layer)]));
 const rendering = await executeRender({ inputs: map.layers.flatMap((layer) => typeof layer.datasetRid === "string" ? [layer.datasetRid] : []) });
 const definition = { layers, layerGroups: {}, styles: {}, annotations: structuredClone(map.annotations), flyTo: { type: "auto" }, ui: { leftPanel: "LAYERS", isTimelineOpen: false } };
 await kvSet("opus-map", rid, definition);
 const stamp = now();
 resources.push({ rid, name: map.title, type: "opus-map", parent: parent?.rid ?? null, createdBy: currentUser().id, createdAt: stamp, updatedAt: stamp });
 await flush();
 return { mapId: map.mapId, mapRid: rid, definition, rendering };
};

export const gaiaMapRoute = async (ctx: Ctx): Promise<Response | undefined> => {
 const path = ctx.path.slice("/ai-fde/api".length);
 const connections = /^\/public\/connections\/([^/]+)$/.exec(path);
 const filter = /^\/public\/getMapReadFilter\/([^/]+)$/.exec(path);
 const deletion = /^\/public\/([^/]+)\/delete$/.exec(path);
 const slide = /^\/public\/slides\/([^/]+)\/([^/]+)$/.exec(path);
 const actions = ["createMap", "cloneMap", "copyMap", "addLayers", "duplicateLayer", "updateMetadata", "addAnnotations", "editAnnotations", "deleteAnnotations", "linkMaps", "getDataLayerIdsFromFilter", "addArtifactsToMap", "addAsAcmeObjectsToMap", "convertToMrs/v0", "bulkConvertToMrs/v0"];
 const action = path.startsWith("/public/") ? path.slice(8) : "";
 if (!(connections && ctx.method === "GET") && !(slide && ctx.method === "PUT") && !(ctx.method === "POST" && (filter || deletion || actions.includes(action)))) return undefined;
 const body = connections || slide || deletion ? {} : rec(await ctx.body());
 if (typeof body.parentFolderRid === "string" && (action === "convertToMrs/v0" || action === "bulkConvertToMrs/v0")) {
  const folder = byRid(body.parentFolderRid);
  if (!folder || !["compass-folder", "compass-project"].includes(folder.type)) return missing();
  if (!(await authorize(folder.rid, WRITE)).allowed) return denied();
 }
 await migrate();
 if (action === "createMap") {
  if (typeof body.title !== "string" || !body.title.trim()) return invalid("title is required");
  if (body.layers !== undefined && (!Array.isArray(body.layers) || !body.layers.every(isRecord))) return invalid("layers must be an array of objects");
  const layers = (body.layers ?? []).map(withId);
  if (!uniqueItems([], layers)) return invalid("duplicate layer IDs");
  body.layers = layers;
  return create(body);
 }
 if (action === "bulkConvertToMrs/v0") {
  if (!Array.isArray(body.mapIds)) return invalid("mapIds must be an array");
  const maps: GaiaMap[] = [];
  for (const mapId of body.mapIds) {
   if (typeof mapId !== "string") return invalid("mapIds must contain strings");
   const map = await load(mapId);
   if (!map) return missing();
   if (!allowed(map)) return denied();
   const parent = byRid(String(body.parentFolderRid ?? map.requiredSecurity.namespace ?? ""));
   if (parent && !(await authorize(parent.rid, WRITE)).allowed) return denied();
   maps.push(map);
  }
  const converted = [];
  for (const map of maps) converted.push(await convert(map, body));
  return json({ maps: converted });
 }
 if (action === "getDataLayerIdsFromFilter") {
  const map = await load(idOf(body));
  if (!map) return missing();
  if (!allowed(map)) return denied();
  const ids = Array.isArray(body.layerIds) ? new Set(body.layerIds.map(String)) : null;
  const selected = map.layers.filter((layer) => !ids || ids.has(itemId(layer)));
  return json({ dataLayerIds: dataLayerIds({ ...map, layers: selected }) });
 }
 const id = decodeURIComponent((connections ?? filter ?? deletion ?? slide)?.[1] ?? idOf(body));
 if (!id) return invalid("mapId is required");
 if (action === "convertToMrs/v0") {
  const map = await load(id);
  if (!map) return missing();
  if (!allowed(map)) return denied();
  const parent = byRid(String(body.parentFolderRid ?? map.requiredSecurity.namespace ?? ""));
  if (parent && !(await authorize(parent.rid, WRITE)).allowed) return denied();
  return json(await convert(map, body));
 }
 return transaction(async () => {
  const [row] = await pg`select value from kv where namespace = 'gaia-map' and key = ${id} for update`;
  if (!row) return missing();
  const map = row.value as GaiaMap;
  if (!allowed(map)) return denied();
  if (connections) {
   const visible = [];
   for (const targetId of map.connections) {
    const target = await load(targetId);
    if (target && allowed(target)) visible.push(targetId);
   }
   return json({ connections: visible });
  }
  if (slide) {
   const item = map.annotations.find((annotation) => itemId(annotation) === decodeURIComponent(slide[2]));
   if (!item) return missing();
   return json({ slideId: slide[2], mapId: id, annotation: item, layers: map.layers });
  }
  if (filter) return json({ mapId: id, layerIds: map.layers.map(itemId), dataLayerIds: dataLayerIds(map), requiredSecurity: map.requiredSecurity });
  if (deletion) {
   await pg`delete from kv where namespace = 'gaia-map' and key = ${id}`;
   return json({ mapId: id });
  }
  if (action === "cloneMap" || action === "copyMap") return create(body, map);
  if (action === "updateMetadata") {
   const metadata = rec(body.metadata);
   const title = body.title ?? metadata.title;
   if (title !== undefined && (typeof title !== "string" || !title.trim())) return invalid("title must be nonempty");
   if (title !== undefined) map.title = title.trim();
   if (body.description !== undefined || metadata.description !== undefined) map.description = body.description ?? metadata.description;
   if (body.tags !== undefined || metadata.tags !== undefined) {
    const tags = body.tags ?? metadata.tags;
    if (!Array.isArray(tags)) return invalid("tags must be an array");
    map.tags = tags;
   }
  } else if (action === "addLayers") {
   if (!Array.isArray(body.layers) || body.layers.some((item: unknown) => !item || typeof item !== "object" || Array.isArray(item))) return invalid("layers must be an array of objects");
   const layers = body.layers.map((item: Obj) => withId(item));
   if (!uniqueItems(map.layers, layers)) return invalid("layer already exists");
   map.layers.push(...layers);
  } else if (action === "duplicateLayer") {
   const layer = map.layers.find((item) => itemId(item) === body.layerId);
   if (!layer) return missing();
   const duplicate = { ...structuredClone(layer), id: crypto.randomUUID() };
   delete duplicate.layerId;
   map.layers.push(duplicate);
  } else if (action === "addArtifactsToMap" || action === "addAsAcmeObjectsToMap") {
   const field = action === "addArtifactsToMap" ? "artifacts" : "objects";
   if (!Array.isArray(body[field])) return invalid(`${field} must be an array`);
   for (const entry of body[field]) {
    const value = rec(entry);
    if (!Object.keys(value).length) return invalid(`${field} entries must be objects`);
    map.layers.push({ id: crypto.randomUUID(), type: field, reference: value });
   }
  } else if (action === "addAnnotations") {
   if (!Array.isArray(body.annotations) || body.annotations.some((item: unknown) => !item || typeof item !== "object" || Array.isArray(item))) return invalid("annotations must be an array of objects");
   const annotations = body.annotations.map((item: Obj) => withId(item));
   if (!uniqueItems(map.annotations, annotations)) return invalid("annotation already exists");
   map.annotations.push(...annotations);
  } else if (action === "editAnnotations") {
   if (!Array.isArray(body.annotations)) return invalid("annotations must be an array");
   for (const raw of body.annotations) {
    const item = rec(raw); const index = map.annotations.findIndex((old) => itemId(old) && itemId(old) === itemId(item));
    if (index < 0) return missing();
    map.annotations[index] = { ...map.annotations[index], ...item };
   }
  } else if (action === "deleteAnnotations") {
   if (!Array.isArray(body.annotationIds)) return invalid("annotationIds must be an array");
   const ids = new Set(body.annotationIds.map(String));
   map.annotations = map.annotations.filter((item) => !ids.has(itemId(item)));
  } else if (action === "linkMaps") {
   const targetId = String(body.targetMapId ?? "");
   if (!targetId || targetId === id) return invalid("a different targetMapId is required");
   const target = await load(targetId);
   if (!target) return missing();
   if (!allowed(target)) return denied();
   if (!map.connections.includes(targetId)) map.connections.push(targetId);
  }
  await kvSet("gaia-map", id, map);
  return json({ mapId: id, map });
 });
};
