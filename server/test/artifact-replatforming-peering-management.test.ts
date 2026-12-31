import { expect, test } from "bun:test";
import { kvSet } from "../db";
import service from "../services/artifact-replatforming-peering-management";

const read = "/ai-fde/api/artifact-replatforming-peering-management/get-is-arp-config";
const update = "/ai-fde/api/artifact-replatforming-peering-management/update-is-arp-config";
const call = (path: string, method: string, data: unknown) => {
 const url = new URL(path, "http://localhost");
 return service.handle({ url, path, method, req: new Request(url, { method }), body: async () => data });
};

test("ARP updates change only the selected local flag", async () => {
 const input = { localRelationshipRid: crypto.randomUUID(), gothamNamespaceRid: "a" };
 const flags = async (namespace = "a") => {
 const response = await call(read, "POST", {...input, gothamNamespaceRid: namespace});
 expect(response.status).toBe(200);
 return response.json();
 };
 expect(await flags()).toEqual({localIsArp:false,remoteIsArp:false});
 await kvSet(service.name, JSON.stringify([input.localRelationshipRid,"a"]), {localIsArp:false, remoteIsArp:true});
 for(const isArp of [true,false]) {
 expect((await call(update,"PUT",{...input,isArp})).status).toBe(200);
 expect(await flags()).toEqual({localIsArp:isArp,remoteIsArp:true});
 expect(await flags("b")).toEqual({localIsArp:false,remoteIsArp:false});
 }
});

test("ARP writes reject missing keys and nonboolean flags", async () => {
 for(const data of [{localRelationshipRid:"r",gothamNamespaceRid:"n",isArp:"true"},{isArp:true}]) expect((await call(update,"PUT",data)).status).toBe(400);
});
