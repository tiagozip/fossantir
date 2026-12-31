import { expect, test } from "bun:test";
import { org, resources } from "../lib/store";
import opus from "../services/opus-server";

const call = async (method: string, path: string, payload?: unknown) => {
 const url = new URL(`/opus-server/api${path}`, "http://localhost");
 const response = await opus.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => payload });
 if (!response) throw new Error(`unhandled ${path}`);
 return response;
};

test("organization map and vertex settings persist and affect effective config", async () => {
 const map = `/config/map/org/${org.rid}`;
 const vertex = `/config/vertex/org/${org.rid}`;
 const beforeMap = await (await call("GET", map)).json();
 const beforeVertex = await (await call("GET", vertex)).json();
 try {
  expect((await call("PUT", map, { disableDefaultMapboxBaseMaps: false, customBaseMaps: [] })).status).toBe(204);
  expect((await (await call("GET", map)).json()).disableDefaultMapboxBaseMaps).toBe(false);
  expect((await call("PUT", vertex, { autosaveDelay: 42, autosaveMaxCount: 7 })).status).toBe(204);
  expect(await (await call("GET", vertex)).json()).toMatchObject({ autosaveDelay: 42, autosaveMaxCount: 7 });
  expect(await (await call("GET", "/config/vertex")).json()).toMatchObject({ autosaveDelay: 42, autosaveMaxCount: 7 });
 } finally {
  await call("PUT", map, beforeMap);
  await call("PUT", vertex, beforeVertex);
 }
});

test("publish location writes and deletes alter effective configuration", async () => {
 const type = "ri.ontology.main.object-type.flights";
 const project = resources.find(item => item.type === "compass-project");
 if (!project) throw new Error("missing project");
 const path = `/config/publish-config/${org.rid}/${type}`;
 const original = await (await call("GET", `/config/object-type/${type}`)).json();
 try {
  expect((await call("PUT", path, [project.rid])).status).toBe(204);
  expect(await (await call("GET", `/config/object-type/${type}`)).json()).toEqual({ [project.rid]: {} });
  expect((await call("DELETE", path)).status).toBe(204);
  expect(await (await call("GET", `/config/object-type/${type}`)).json()).toEqual({});
 } finally {
  await call("PUT", path, Object.keys(original));
 }
});
