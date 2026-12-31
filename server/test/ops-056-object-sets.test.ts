import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import objects from "../services/object-set-service";

registerExtraSeed();
const base = "/object-set-service/api";
const call = async (method: string, path: string, input: unknown = {}) => {
 const url = new URL(`http://localhost${base}${path}`);
 const response = await objects.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => input });
 expect(response?.status).toBe(200);
 return response!.json();
};
const orders = { type: "base", base: { objectTypeId: "orders" } };
const customers = { type: "base", base: { objectTypeId: "customers" } };

test("materialized and requested object sets can be read, inspected and deleted", async () => {
 const first = await call("PUT", "/objectSets/materialize", { objectSet: orders });
 const second = await call("POST", "/object-set-service/v1/objectSets", { objectSet: customers });
 expect(first.objectSetRid).not.toBe(second.objectSetRid);
 expect((await call("GET", `/objectSets/${first.objectSetRid}`)).objectSet.objectSet).toEqual(orders);
 const ref = { type: "objectSetRid", objectSetRid: { objectSetRid: first.objectSetRid } };
 expect((await call("PUT", "/objectSets/entities", { objectSet: ref })).objectTypeRids).toContain("ri.ontology.main.object-type.orders");
 expect((await call("PUT", "/objectSets/entities", { objectSet: customers })).objectTypeRids).toEqual(["ri.ontology.main.object-type.customers"]);
 const linked = { type: "searchAround", searchAround: { objectSet: customers, relationId: "customer-orders", relationSide: "SOURCE" } };
 const stored = await call("PUT", "/objectSets/materialize", { objectSet: linked });
 const linkedRef = { type: "objectSetRid", objectSetRid: { objectSetRid: stored.objectSetRid } };
 expect((await call("PUT", "/objectSets/entities", { objectSet: linkedRef })).linkTypeRids).toEqual(["ri.ontology.main.link-type.customer-orders"]);
 await call("DELETE", `/objectSets/${first.objectSetRid}`);
 const loaded = await call("PUT", "/bulk/objectSets", { objectSetRids: [first.objectSetRid, second.objectSetRid] });
 expect(loaded.objectSetResponses[first.objectSetRid]).toBeNull();
 expect(loaded.objectSets[second.objectSetRid]).toEqual(customers);
});

test("all object pages advance through the selected set", async () => {
 const first = await call("POST", "/objectSets/objects/all/initial", { objectSet: orders, pageSize: 2 });
 expect(first.results).toHaveLength(2);
 expect(first.totalResults).toBeGreaterThan(2);
 expect(first.nextPageToken).toBeTruthy();
 const next = await call("POST", "/objectSets/objects/all/next", { objectSet: orders, pageSize: 2, pageToken: first.nextPageToken });
 expect(next.results).toHaveLength(2);
 expect(next.results.map((x: any) => x.rid)).not.toEqual(first.results.map((x: any) => x.rid));
 expect(next.totalResults).toBe(first.totalResults);
});

test("links and bulk links resolve seeded customer orders", async () => {
 const customerRid = "ri.phonograph2-objects.main.object.customers.1";
 const identifier = { type: "objectRid", objectRid: customerRid };
 const result = await call("PUT", "/links", { objectIdentifiers: [identifier], directedRelation: { relationId: "customer-orders", linkSide: "SOURCE" } });
 expect(result.totalLinks).toBeGreaterThan(0);
 expect(result.results[0].loaded.links[0].objectSideA).toEqual(identifier);
 const bulk = await call("PUT", "/bulk-links", { linksRequests: [{ objects: { type: "objects", objects: [identifier] }, directedLinkTypes: [{ linkTypeRid: "ri.ontology.main.link-type.customer-orders", linkSide: "SOURCE" }] }] });
 expect(bulk.results[0].links).toHaveLength(result.totalLinks);
});
