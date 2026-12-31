import { expect, test } from "bun:test";
import svc from "../services/value-types";

const call = async (method: string, path: string, payload?: unknown) => {
 const url = new URL(path, "http://localhost");
 const res = await svc.handle({url, path:url.pathname, method, req:new Request(url,{method}), body:async()=>payload});
 if (!res) throw new Error(`Unhandled ${path}`);
 return {status:res.status, data:res.status === 204 ? null : await res.json()};
};

test("batch registration validates before inserting and retains paginated historical versions", async()=>{
 const item = {apiName:`sku_${crypto.randomUUID().replaceAll("-", "")}`,displayMetadata:{displayName:"SKU"},baseType:{type:"string",string:{}}};
 const create = (valueTypes:unknown[]) => call("POST", "/ontology-metadata/api/type-registry/value-types/batch-create-value-types", {valueTypes});
 expect((await create([item,item])).status).toBe(409);
 const registered = await create([item,{...item,apiName:`${item.apiName}_alt`}]);
 expect(registered.status).toBe(200);
 const [a,b] = registered.data.valueTypes;
 expect(a.rid).not.toBe(b.rid);
 const next = await call("POST", `/ontology-metadata/api/type-registry/value-types/version/${a.rid}`, {baseType:{type:"integer",integer:{}}});
 expect(next.status).toBe(200);
 expect(next.data.semanticVersion).toBe("0.2.0");
 const third = await call("POST", `/ontology-metadata/api/type-registry/value-types/version/v2/${a.rid}`, {baseType:{type:"string",string:{}}});
 expect(third.status).toBe(200);
 expect(third.data.semanticVersion).toBe("0.3.0");
 const old = await call("POST", `/ontology-metadata/api/type-registry/value-types/get/${a.rid}`, {versionId: next.data.versionId});
 expect(old.status).toBe(200);
 expect(old.data.valueType.baseType.type).toBe("integer");
 const firstPage = await call("POST", `/ontology-metadata/api/type-registry/value-types/get/${a.rid}/versions`, {pageSize:2});
 expect(firstPage.status).toBe(200);
 expect(firstPage.data.versions.map((version: {versionId:string}) => version.versionId)).toEqual([third.data.versionId,next.data.versionId]);
 const lastPage = await call("POST", `/ontology-metadata/api/type-registry/value-types/get/${a.rid}/versions`, {pageSize:2,pageToken:firstPage.data.nextPageToken});
 expect(lastPage.data.versions).toMatchObject([{versionId:a.versionId}]);
 expect(lastPage.data.nextPageToken).toBeNull();
 const lookup = (valueTypes:unknown[])=>call("POST","/ontology-metadata/api/type-registry/value-types/batch-get-value-types",{valueTypes});
 const got = await lookup([a,{rid:a.rid},b]);
 expect(got.data.valueTypes.map((v:{metadata:{versionId:string}})=>v.metadata.versionId)).toEqual([a.versionId,third.data.versionId,b.versionId]);
 expect((await call("DELETE",`/ontology-metadata/api/type-registry/value-types/${a.rid}`)).status).toBe(204);
 expect((await lookup([a,b])).data.valueTypes.map((v:{valueType:{rid:string}})=>v.valueType.rid)).toEqual([b.rid]);
 await call("DELETE",`/ontology-metadata/api/type-registry/value-types/${b.rid}`);
});
