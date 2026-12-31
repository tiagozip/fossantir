import { beforeAll, expect, test } from "bun:test";
import { append, clearDocument, flushAppConfigs } from "../lib/app-config-store";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (path: string) => {
 const url = new URL(path, "http://localhost");
 const response = await dispatch(new Request(url), url, url.pathname);
 if (!response) throw new Error(`unhandled ${path}`);
 expect(response.status).toBe(200);
 return response.json();
};

test("video configuration follows scoped revisions and filters streams by edge node", async () => {
 const namespace = `ri.test.${crypto.randomUUID()}`;
 const scope = `namespace:${namespace}`;
 const config = "video-app-config";
 const id = "ri.video..app.config";
 const write = async (edgeNodeId: string) => {
  append(config, scope, id, { author: "test", timestamp: new Date().toISOString(), message: null, content: { streams: [{ edgeNodeId, name: "camera" }, { edgeNodeIds: ["other", "shared"], name: "other" }], observations: [{ name: "motion" }] } });
  await flushAppConfigs();
 };
 try {
  await write("edge-one");
  const version = await call("/video-api/api/config/version");
  const all = await call("/video-api/api/config");
  expect(await call("/opus-server/api/config")).toEqual(all);
  expect(all.version).toBe(version);
  expect(all.namespaces[namespace].version).toBe(1);
  expect(await call("/video-api/api/config/observations")).toContainEqual({ name: "motion" });
  expect((await call("/video-api/api/config/observations-by-namespace"))[namespace]).toEqual([{ name: "motion" }]);
  const camera = [{ edgeNodeId: "edge-one", name: "camera" }];
  expect(await call("/video-api/api/config/v2/stream/edge-one")).toEqual(camera);
  expect(await call("/video-api/api/config/v2/stream/shared")).toEqual([{ edgeNodeIds: ["other", "shared"], name: "other" }]);
  expect(await call("/video-api/api/config/v3/streams/edge-one")).toEqual(camera);
  expect((await call("/video-api/api/config/v3/streams-namespaced/edge-one?expectMultipleNamespaces=true"))[namespace]).toEqual(camera);
  await write("edge-two");
  expect(await call("/video-api/api/config/version")).not.toBe(version);
  expect(await call("/video-api/api/config/v3/streams/edge-one")).toEqual([]);
  expect(await call("/video-api/api/config/v3/streams/edge-two")).toEqual([{ edgeNodeId: "edge-two", name: "camera" }]);
  expect((await call("/video-api/api/config")).namespaces[namespace].version).toBe(2);
  expect((await call("/video-api/api/config/v3/streams-namespaced/edge-one"))[namespace]).toEqual([]);
  await clearDocument(config, scope, id);
  expect((await call("/video-api/api/config")).namespaces).not.toHaveProperty(namespace);
  expect((await call("/video-api/api/config/observations-by-namespace"))).not.toHaveProperty(namespace);
 } finally { await clearDocument(config, scope, id); }
});
