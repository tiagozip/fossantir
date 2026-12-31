import { expect, test } from "bun:test";
import type { Ctx } from "../router";
import { tiles2Api } from "../services/tiles2";

test("Cesium layer metadata reflects configured terrain sources", async () => {
 const before = process.env.FOSSANTIR_TILES2_SOURCES;
 try {
  process.env.FOSSANTIR_TILES2_SOURCES = JSON.stringify([
   {id: "terrain", tiles: "http://localhost/terrain/{z}/{x}/{y}", format: "CESIUM_QUANTIZED_MESH", minZoom: 2, maxZoom: 10},
   {id: "terrain-other", tiles: "http://localhost/other/{z}/{x}/{y}", format: "CESIUM_QUANTIZED_MESH", minZoom: 0, maxZoom: 16},
  ]);
  const call = async (id: string) => {
   const url = new URL(`http://localhost/tiles2/api/slippy/${id}/layer.json?format=CESIUM_QUANTIZED_MESH&layout=TMS`);
   const response = await tiles2Api.handle({url, path: url.pathname, method: "GET", req: new Request(url), body: async () => ({})} as Ctx);
   expect(response?.status).toBe(200);
   return response?.json();
  };
  const terrain = await call("terrain");
  expect(terrain).toMatchObject({format: "quantized-mesh-1.0", scheme: "tms", minzoom: 2, maxzoom: 10});
  expect(terrain.tiles[0]).toContain("/slippy/terrain/{z}/{x}/{y}");
  const other = await call("terrain-other");
  expect(other.maxzoom).toBe(16);
 } finally {
  if (before === undefined) delete process.env.FOSSANTIR_TILES2_SOURCES;
  else process.env.FOSSANTIR_TILES2_SOURCES = before;
 }
});
