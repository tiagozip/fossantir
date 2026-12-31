import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
beforeAll(async () => { await loadServices(); });
const call = async (method: string, path: string, data?: unknown) => {
 const url = new URL(`http://localhost/compass/api${path}`);
 const response = await dispatch(new Request(url, {method, headers: {"content-type":"application/json"}, body:data === undefined ? undefined : JSON.stringify(data)}), url, url.pathname);
 if (!response) throw new Error(`unhandled ${path}`);
 expect(response.status).toBeOneOf([200, 204]);
 return response.status === 204 ? null : response.json();
};
test("publication previews and granted roles follow project state", async () => {
 const rid = "ri.compass.main.folder.proj-demo";
 await call("PUT", `/projects/${rid}/preview`, {longDescription:"A published overview"});
 const preview = await call("GET", `/projects/${rid}/preview`);
 expect(preview.longDescription).toBe("A published overview");
 expect(preview.projectRid).toBe(rid);
 await call("POST", `/roles/v2/${rid}`, {grantPatches:[{patchOperation:"ADD",roleGrant:{role:"compass:view",principal:{type:"USER",id:"preview-reader"}}}]});
 const roles = await call("PUT", "/projects/previews/batch-get/granted-roles", {rids:[rid,"missing"]});
 expect(roles[rid]).toContain("compass:view");
 expect(roles.missing).toBeUndefined();
});
