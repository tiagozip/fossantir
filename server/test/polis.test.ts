import { expect, test } from "bun:test";
import { migrate } from "../db";
import { org } from "../lib/store";

await migrate();
const { default: service } = await import("../services/ai-fde");
const call = async (method: string, path: string, payload: unknown = {}) => {
 const fullPath = path === "/" ? "/ai-fde/api/" : path === "/reverse" ? "/ai-fde/api/reverse" : `/ai-fde/api${path}`;
 const url = new URL(fullPath, "http://localhost");
 const response = await service.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => payload });
 if (!response?.ok) throw new Error(`${method} ${path}: ${response?.status} ${await response?.text()}`);
 return response.json();
};
const point = (lon: number, lat: number) => ({ type: "Point", coordinates: [lon, lat] });

test("polis searches and reverse geocodes organization gazetteers", async () => {
 const dataSource = `atlas-${crypto.randomUUID()}`;
 await call("PUT", "/application/configs/custom/appconfig-polis-config/write", {
  scope: { type: "organization", organization: org.rid },
  intent: { updateDocument: `polis-search-${dataSource}` },
  writePayload: { content: { gazetteers: { [dataSource]: { locations: [
   { id: "east", locationName: "Atlas East", country: "Local", geometry: point(2, 1) },
   { id: "west", locationName: "Atlas West", country: "Local", geometry: point(-2, 1) },
   { id: "bad", locationName: "Invalid", geometry: point(999, 999) },
  ] } } }, metadata: {} },
 });
 expect(await call("GET", "/datasource/all")).toContain(dataSource);
 const search = await call("PUT", "/", { query: "Atlas", centerPoint: point(-1.9, 1), maxResults: 2 });
 expect(search.find((group: { dataSource: string }) => group.dataSource === dataSource).results.map((value: { id: string }) => value.id)).toEqual(["west", "east"]);
 expect(await call("PUT", "/", { query: "nonexistent-location" })).toEqual([]);
 const reverse = await call("PUT", "/reverse", { point: point(2.1, 1) });
 expect(reverse[0].results[0]).toMatchObject({ id: "east", geometry: point(2, 1) });
 const reverseWest = await call("PUT", "/reverse", { point: point(-2.1, 1) });
 expect(reverseWest[0].results[0]).toMatchObject({ id: "west", geometry: point(-2, 1) });
 const limited = await call("PUT", "/", { query: "Atlas", maxResults: 1, centerPoint: point(2.1, 1) });
 expect(limited.flatMap((group: { results: { id: string }[] }) => group.results).map((value: { id: string }) => value.id)).toEqual(["east"]);
 await call("PUT", "/application/configs/custom/appconfig-polis-config/reset", { scope: { type: "organization", organization: org.rid }, documentId: `polis-search-${dataSource}` });
 expect(await call("GET", "/datasource/all")).not.toContain(dataSource);
 expect(await call("PUT", "/", { query: "Atlas" })).toEqual([]);
});
