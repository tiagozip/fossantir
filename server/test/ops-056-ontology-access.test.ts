import { expect, test } from "bun:test";
import service from "../services/ontology-access-requests";

const base = "/ai-fde/api/ontology/access-request";
const call = async (method: string, path: string, payload: unknown) => {
 const url = new URL(`http://localhost${path}`);
 const response = await service.handle({ req: new Request(url, { method }), url, path, method, body: async () => payload });
 expect(response?.status).toBe(200);
 return response!.json();
};
test("requests are created, filtered, edited and loaded", async () => {
 const objectTypeRid = `ri.ontology.main.object-type.${crypto.randomUUID()}`;
 const entityRid = { type: "objectTypeRid", objectTypeRid };
 const created = await call("POST", `${base}/request`, { entityRid, description: "initial" });
 const matching = await call("POST", `${base}/getAccessRequestsForOntologyEntity`, { objectTypeRids: [objectTypeRid, "missing"] });
 expect(matching.objectTypeRids[objectTypeRid]).toContain(created.rid);
 expect(matching.objectTypeRids.missing).toEqual([]);
 await call("PUT", `${base}/${created.rid}`, { description: "updated" });
 const loaded = await call("POST", `${base}/loadAccessRequestDetails`, { accessRequestRids: [created.rid] });
 expect(loaded.accessRequests[created.rid].description).toBe("updated");
 expect(loaded.accessRequests[created.rid].entityRid).toEqual(entityRid);
});
