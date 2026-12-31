import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (path: string, method = "GET", value?: unknown) => {
 const url = new URL(`http://localhost/compass/api${path}`);
 const response = await dispatch(new Request(url, {
  method,
  headers: { "content-type": "application/json" },
  body: value === undefined ? undefined : JSON.stringify(value),
 }), url, url.pathname);
 if (!response) throw new Error(`unhandled ${path}`);
 expect(response.status).toBe(200);
 return response.json();
};

test("linked items persist, replace types, batch read and unlink independently", async () => {
 const rid = `ri.compass.main.folder.${crypto.randomUUID()}`;
 const other = `ri.compass.main.folder.${crypto.randomUUID()}`;
 await call(`/linked-items/${rid}`, "POST", {linkedItems: [{rid: other, type: "object.context"}, {rid: other, type: "object.important"}]});
 const linked = await call(`/linked-items/${rid}`);
 expect(linked).toHaveLength(1);
 expect(linked[0].type).toBe("object.important");
 expect(typeof linked[0].attribution.userId).toBe("string");
 expect(await kvGet("compass-linked-items", rid)).toEqual(linked);
 expect(await call("/batch/linked-items/resources", "PUT", {resourceRids: [rid, other]})).toEqual({[rid]: linked, [other]: []});
 expect(await call("/batch/linked-items/resources", "PUT", [rid, other])).toEqual({[rid]: linked, [other]: []});
 await call(`/linked-items/unlink/${rid}`, "POST", {unlinkedItems: [other]});
 expect(await call("/batch/linked-items/resources", "PUT", [rid])).toEqual({[rid]: []});
 expect(await call(`/linked-items/${rid}`)).toEqual([]);
 await call(`/linked-items/${other}`, "POST", {linkedItems: [{rid, type: "object.context"}]});
 const reverse = await call("/batch/linked-items/resources", "PUT", {resourceRids: [rid, other]});
 expect(reverse[rid]).toEqual([]);
 expect(reverse[other][0].rid).toBe(rid);
 await call(`/linked-items/unlink/${other}`, "POST", {unlinkedItems: [rid]});
});
