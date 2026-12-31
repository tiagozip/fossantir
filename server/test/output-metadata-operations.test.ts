import { expect, test } from "bun:test";
import { migrate, pg } from "../db";
import { dispatch, loadServices } from "../router";

await migrate();
await loadServices();
const call = async (method: string, path: string, input: Record<string, unknown>) => {
 const url = new URL(`http://localhost/magritte-coordinator/api${path}`);
 const request = new Request(url, {
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(input),
 });
 const response = await dispatch(request, url, url.pathname);
 expect(response?.status).toBe(200);
 return response?.json();
};
test("source-scoped metadata is patched, replaced and deleted with bulk reads", async () => {
 const key = crypto.randomUUID();
 const source = crypto.randomUUID();
 const a = crypto.randomUUID();
 const b = crypto.randomUUID();
 const input = {metadataKey: key};
 await call("PUT", `/output-metadata/source/${source}/resource/${a}`, {...input, metadata: {a: 1}});
 await call("POST", `/output-metadata/source/${source}/resource/${a}`, {...input, metadata: {b: 2}});
 expect(await call("POST", `/output-metadata/resource/${a}`, input)).toEqual({sourceId: source, metadata: {metadata: {a: 1, b: 2}}});
 await call("PUT", `/output-metadata/source/${source}/resource/${a}`, {...input, metadata: {a: 8}});
 expect(await call("POST", `/output-metadata/resource/${a}`, input)).toEqual({sourceId: source, metadata: {metadata: {a: 8}}});
 await call("PUT", `/output-metadata/bulk/source/${source}`, {...input, metadataByResourceIdentifier: {[b]: {old: true}}});
 await call("PUT", `/output-metadata/bulk/source/${source}`, {...input, metadataByResourceIdentifier: {[b]: {z: 3}}});
 await call("POST", `/output-metadata/bulk/source/${source}`, {...input, metadataByResourceIdentifier: {[a]: {a: 5}, [b]: {q: 4}}});
 const bulk = await call("POST", "/output-metadata/bulk", {...input, resourceIdentifiers: [a, b]});
 expect(bulk.metadataByResourceIdentifier[a].metadata.metadata).toEqual({a: 5});
 expect(bulk.metadataByResourceIdentifier[b].metadata.metadata).toEqual({z: 3, q: 4});
 const filtered = await call("POST", "/output-metadata/bulk", {...input, resourceIdentifiers: [b, crypto.randomUUID()]});
 expect(Object.keys(filtered.metadataByResourceIdentifier)).toEqual([b]);
 expect(await call("POST", "/output-metadata/bulk", {...input, resourceIdentifiers: []})).toEqual({metadataByResourceIdentifier: {}});
 expect(await call("POST", "/output-metadata/bulk", {metadataKey: crypto.randomUUID(), resourceIdentifiers: [a, b]})).toEqual({metadataByResourceIdentifier: {}});
 const otherSource = crypto.randomUUID();
 await call("PUT", `/output-metadata/source/${otherSource}/resource/${a}`, {...input, metadata: {a: 9}});
 expect(await call("POST", `/output-metadata/resource/${a}`, input)).toEqual({sourceId: otherSource, metadata: {metadata: {a: 9}}});
 await call("POST", `/output-metadata/bulk/source/${source}`, {...input, metadataByResourceIdentifier: {[a]: {newField: true}}});
 expect(await call("POST", `/output-metadata/resource/${a}`, input)).toEqual({sourceId: source, metadata: {metadata: {a: 5, newField: true}}});
 const otherKey = {metadataKey: crypto.randomUUID()};
 await call("PUT", `/output-metadata/source/${source}/resource/${a}`, {...otherKey, metadata: {keep: true}});
 await call("DELETE", `/output-metadata/resource/${a}`, input);
 expect(await call("POST", `/output-metadata/resource/${a}`, input)).toBeNull();
 expect(await call("POST", `/output-metadata/resource/${a}`, otherKey)).toEqual({sourceId: source, metadata: {metadata: {keep: true}}});
 expect((await call("POST", `/output-metadata/resource/${b}`, input)).metadata.metadata.q).toBe(4);
 for(const method of ["PUT","POST"]){
  const url=new URL(`http://localhost/magritte-coordinator/api/output-metadata/bulk/source/${source}`);
  const response=await dispatch(new Request(url,{method,body:JSON.stringify({...input,metadataByResourceIdentifier:{[b]:{corrupt:true},invalid:[]}})}),url,url.pathname);
  expect(response?.status).toBe(400);
  expect((await call("POST", `/output-metadata/resource/${b}`, input)).metadata.metadata).toEqual({z:3,q:4});
 }
 const persisted=await pg`select resource_identifier, metadata from magritte_output_metadata where source_id=${source} and metadata_key=${key}`;
 expect(persisted).toHaveLength(1);
 expect(persisted[0]).toMatchObject({resource_identifier:b,metadata:{z:3,q:4}});
});
