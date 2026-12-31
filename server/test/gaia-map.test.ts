import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { resources } from "../lib/store";
import { fallbackUser, userContext } from "../lib/current-user";
import aiFde from "../services/ai-fde";
import opus from "../services/opus-server";

const call = async (method: string, path: string, body: unknown = {}, status = 200) => {
 const url = new URL(`http://localhost/ai-fde/api${path}`);
 const response = await aiFde.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => body });
 expect(response?.status).toBe(status);
 if (!response) throw new Error(`unhandled ${path}`);
 return response.json();
};
type StoredMap = { title: string; description?: string; layers: Array<Record<string, unknown>>; annotations: Array<Record<string, unknown>>; connections: string[] };
const stored = async (id: string) => await kvGet<StoredMap>("gaia-map", id);

test("Gaia maps persist metadata, layers, annotations and independent copies", async () => {
 const { mapId } = await call("POST", "/public/createMap", { title: "Field survey", description: "original", tags: ["survey"], layers: [{ id: "terrain", type: "data", dataLayerId: "elevation" }], requiredSecurity: { namespace: "survey" } });
 expect((await stored(mapId)).title).toBe("Field survey");
 await call("POST", "/public/updateMetadata", { mapId, title: "Survey revised", tags: ["updated"] });
 expect((await stored(mapId)).title).toBe("Survey revised");
 expect((await stored(mapId)).description).toBe("original");
 await call("POST", "/public/addLayers", { mapId, layers: [{ id: "roads", type: "data", dataLayerId: "streets" }] });
 expect((await stored(mapId)).layers.map((layer: any) => layer.id)).toEqual(["terrain", "roads"]);
 const duplicated = await call("POST", "/public/duplicateLayer", { mapId, layerId: "roads" });
 expect(duplicated.map.layers).toHaveLength(3);
 expect(duplicated.map.layers[2].id).not.toBe("roads");
 expect(duplicated.map.layers[2].dataLayerId).toBe("streets");
 await call("POST", "/public/addAnnotations", { mapId, annotations: [{ id: "pin", text: "start", geometry: { type: "Point", coordinates: [10, 20] } }, { id: "end", text: "end" }] });
 await call("POST", "/public/editAnnotations", { mapId, annotations: [{ id: "pin", text: "finish" }] });
 expect((await stored(mapId)).annotations[0]).toMatchObject({ text: "finish", geometry: { coordinates: [10, 20] } });
 await call("POST", "/public/deleteAnnotations", { mapId, annotationIds: ["end"] });
 expect((await stored(mapId)).annotations.map((item: any) => item.id)).toEqual(["pin"]);
 const clone = await call("POST", "/public/cloneMap", { mapId, title: "Clone" });
 const copy = await call("POST", "/public/copyMap", { mapId, title: "Copy" });
 expect(clone.mapId).not.toBe(mapId);
 expect(copy.mapId).not.toBe(clone.mapId);
 expect((await stored(clone.mapId)).layers).toEqual((await stored(mapId)).layers);
 await call("POST", "/public/editAnnotations", { mapId: clone.mapId, annotations: [{ id: "pin", text: "clone only" }] });
 expect((await stored(mapId)).annotations[0].text).toBe("finish");
 expect((await stored(copy.mapId)).annotations[0].text).toBe("finish");
 await call("POST", `/public/${clone.mapId}/delete`);
 expect(await stored(clone.mapId)).toBeUndefined();
 expect(await stored(mapId)).toBeDefined();
});

test("Gaia references, read filters, links and slide previews depend on stored state", async () => {
 const { mapId } = await call("POST", "/public/createMap", { title: "References", layers: [{ id: "visible", dataLayerId: "dataset" }] });
 const other = await call("POST", "/public/createMap", { title: "Linked" });
 await call("POST", "/public/addArtifactsToMap", { mapId, artifacts: [{ artifactGid: "artifact-1" }] });
 await call("POST", "/public/addAsAcmeObjectsToMap", { mapId, objects: [{ objectRid: "object-1" }] });
 expect((await stored(mapId))?.layers.slice(1).map((item) => item.reference)).toEqual([{ artifactGid: "artifact-1" }, { objectRid: "object-1" }]);
 await call("POST", "/public/linkMaps", { mapId, targetMapId: other.mapId });
 expect((await call("GET", `/public/connections/${mapId}`)).connections).toEqual([other.mapId]);
 expect((await call("GET", `/public/connections/${other.mapId}`)).connections).toEqual([]);
 const filter = await call("POST", `/public/getMapReadFilter/${mapId}`);
 expect(filter.layerIds).toHaveLength(3);
 const selected = await call("POST", "/public/getDataLayerIdsFromFilter", { mapId, layerIds: ["visible", "missing"] });
 expect(selected.dataLayerIds).toEqual(["dataset"]);
 expect((await call("POST", "/public/getDataLayerIdsFromFilter", { mapId, layerIds: [] })).dataLayerIds).toEqual([]);
 await call("POST", `/public/${other.mapId}/delete`);
 expect((await call("GET", `/public/connections/${mapId}`)).connections).toEqual([]);
 await call("POST", "/public/addAnnotations", { mapId, annotations: [{ id: "overview", text: "Slide title" }] });
 const preview = await call("PUT", `/public/slides/${mapId}/overview`);
 expect(preview.annotation.text).toBe("Slide title");
 expect(preview.layers).toHaveLength(3);
});

test("Gaia conversion produces persisted maps readable through Opus", async () => {
 const parent = resources.find((resource) => resource.type === "compass-project");
 expect(parent).toBeDefined();
 const first = await call("POST", "/public/createMap", { title: "Converted map", layers: [{ id: "roads", dataLayerId: "streets" }], requiredSecurity: { namespace: parent?.rid } });
 const second = await call("POST", "/public/createMap", { title: "Second map", layers: [{ id: "buildings" }] });
 const converted = await call("POST", "/public/convertToMrs/v0", { mapId: first.mapId });
 expect(converted.definition.layers.roads.dataLayerId).toBe("streets");
 const url = new URL(`http://localhost/opus-server/api/map-v2/${converted.mapRid}`);
 const response = await opus.handle({ method: "GET", path: url.pathname, url, req: new Request(url), body: async () => ({}) });
 expect(response?.status).toBe(200);
 const actual = await response?.json();
 expect(actual.map.name).toBe("Converted map");
 expect(actual.map.definition.layers.roads.dataLayerId).toBe("streets");
 const bulk = await call("POST", "/public/bulkConvertToMrs/v0", { mapIds: [first.mapId, second.mapId], parentFolderRid: parent?.rid });
 expect(bulk.maps).toHaveLength(2);
 const opusMap = await kvGet<{ layers: Record<string, unknown> }>("opus-map", bulk.maps[1].mapRid);
 expect(Object.keys(opusMap?.layers ?? {})).toEqual(["buildings"]);
 expect(bulk.maps[0].mapRid).not.toBe(converted.mapRid);
});

test("Gaia rejects invalid input and missing maps without corrupting stored data", async () => {
 await call("POST", "/public/createMap", { title: "" }, 400);
 await call("POST", "/public/addLayers", { mapId: "missing", layers: [] }, 404);
 const { mapId } = await call("POST", "/public/createMap", { title: "Validation", layers: [] });
 await call("POST", "/public/addLayers", { mapId, layers: "not an array" }, 400);
 await call("POST", "/public/updateMetadata", { mapId, title: "" }, 400);
 await call("POST", "/public/duplicateLayer", { mapId, layerId: "missing" }, 404);
 await call("POST", "/public/addAnnotations", { mapId, annotations: [{ id: "one", text: "original" }] });
 await call("POST", "/public/editAnnotations", { mapId, annotations: [{ id: "one", text: "uncommitted" }, { id: "missing" }] }, 404);
 expect((await stored(mapId)).annotations[0].text).toBe("original");
 await call("POST", "/public/linkMaps", { mapId, targetMapId: "missing" }, 404);
 expect((await stored(mapId)).connections).toEqual([]);
 await call("POST", "/public/addLayers", { mapId, layers: [{ id: "same" }, { id: "same" }] }, 400);
 expect((await stored(mapId)).layers).toEqual([]);
 await userContext.run({ ...fallbackUser, id: "different-user", isAdmin: false }, async () => {
  await call("POST", "/public/updateMetadata", { mapId, title: "unauthorized" }, 403);
  await call("GET", `/public/connections/${mapId}`, {}, 403);
 });
 expect((await stored(mapId)).title).toBe("Validation");
});

test("Gaia serializes concurrent layer changes without losing either write", async () => {
 const { mapId } = await call("POST", "/public/createMap", { title: "Concurrent map" });
 await Promise.all([
  call("POST", "/public/addLayers", { mapId, layers: [{ id: "first" }] }),
  call("POST", "/public/addLayers", { mapId, layers: [{ id: "second" }] }),
 ]);
 expect((await stored(mapId))?.layers.map((layer) => layer.id).sort()).toEqual(["first", "second"]);
});
