import { expect, test } from "bun:test";
import service from "../services/artifact-peering-config";
import { kvGet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";

const call = async (path: string, body: unknown) => {
 const url = new URL(`/ai-fde/api${path}`, "http://localhost");
 const response = await service.handle({ path: url.pathname, url, method: "PUT", req: new Request(url, { method: "PUT" }), body: async () => body });
 if (!response) throw new Error("unhandled operation");
 return response;
};

test("peering configurations persist and isolate relationships and producers", async () => {
 const relationshipRid = `ri.peer.main.relationship.${crypto.randomUUID()}`;
 const request = { relationshipRid, producers: ["b", "a"], config: { isArp: true, maximumAgeDays: 7 } };
 expect((await call("/artifact-peer-config/set-artifact-peering-config", request)).status).toBe(200);
 const read = await (await call("/artifact-peer-config/get-artifact-peering-config", { relationshipRid, producers: ["a", "b"] })).json();
 expect(read.isArp).toBe(true);
 expect(read.maximumAgeDays).toBe(7);
 expect((await kvGet<Record<string, unknown>>("artifact-peering-config", `${relationshipRid}:["a","b"]`))?.maximumAgeDays).toBe(7);
 expect((await (await call("/artifact-peer-config/get-artifact-peering-config", { relationshipRid, producers: [] })).json()).isArp).toBe(false);
 await call("/artifact-peer-config/set-artifact-peering-config", { ...request, config: { isArp: false, maximumAgeDays: 2 } });
 expect((await (await call("/artifact-peer-config/get-artifact-peering-config", { relationshipRid, producers: ["b", "a"] })).json()).maximumAgeDays).toBe(2);
 await userContext.run({ ...fallbackUser, isAdmin: false }, async () => {
  expect((await call("/artifact-peer-config/set-artifact-peering-config", request)).status).toBe(403);
 });
 expect((await call("/artifact-peer-config/get-artifact-peering-config", {})).status).toBe(400);
 expect((await call("/artifact-peer-config/set-artifact-peering-config", { relationshipRid, producers: [], isArp: "yes" })).status).toBe(400);
 await call("/artifact-peer-config/set-artifact-peering-config", { relationshipRid, producers: [], isArp: true });
 expect((await (await call("/artifact-peer-config/get-artifact-peering-config", { relationshipRid, producers: [] })).json()).isArp).toBe(true);
});
