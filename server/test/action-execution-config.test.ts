import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import service from "../services/action-execution-config";

const call = async (method: string, path: string, value: unknown = {}) => {
 const url = new URL(path,"http://localhost/ai-fde/api/");
 const response = await service.handle({ req: new Request(url), url, path: url.pathname, method, body: async () => value });
 if (!response) throw new Error(`Unhandled ${path}`);
 return response;
};

test("namespace allowlists add, deduplicate, isolate and remove persisted members", async () => {
 const ns = crypto.randomUUID();
 const settings = `/ai-fde/api/action-execution-config/namespaces/${ns}/settings`;
 for (const [path, field] of [
 [`/ai-fde/api/action-execution-config/namespaces/${ns}/allowlisted-functions`, "allowlistedFunctions"],
 [`/ai-fde/api/action-execution-config/namespaces/${ns}/marketplace-install-projects`, "marketplaceInstallProjects"],
 [`/ai-fde/api/action-execution-config/namespaces/${ns}/publish-repos`, "publishRepos"]]) {
 expect((await call("POST",path,["r1","r2","r1"])).status).toBe(200);
 expect((await (await call("GET",settings)).json())[field]).toEqual(["r1","r2"]);
 expect((await (await call("GET","/ai-fde/api/action-execution-config/namespaces/isolated/settings")).json())[field]).toEqual([]);
 expect((await call("DELETE",path,["r1"])).status).toBe(200);
 expect((await (await call("GET",settings)).json())[field]).toEqual(["r2"]);
 }
 const saved = await kvGet<Record<string, Record<string,string[]>>>("action-execution-config","namespaces");
 expect(saved?.[ns]).toEqual({allowlistedFunctions:["r2"],marketplaceInstallProjects:["r2"],publishRepos:["r2"]});
 const repos = `/ai-fde/api/action-execution-config/namespaces/${ns}/publish-repos`;
 expect((await call("POST",repos,[3])).status).toBe(400);
 const denied=await userContext.run({...fallbackUser,isAdmin:false},()=>call("DELETE",repos,["r2"]));
 expect(denied.status).toBe(403);
});

test("execution decisions and repository information follow current allowlists", async () => {
 const functionRid = "ri.function-registry.main.function.sum-order-amounts";
 const repositoryRid = "ri.stemma.main.repository.demo-transforms";
 const allowed = `/ai-fde/api/action-execution-config/allowed/${functionRid}`;
 const repository = `/ai-fde/api/action-execution-config/repositories/${repositoryRid}`;
 const functions = "/ai-fde/api/action-execution-config/namespaces/actions/allowlisted-functions";
 const repos = "/ai-fde/api/action-execution-config/namespaces/actions/publish-repos";
 expect(await (await call("GET",allowed)).json()).toBe(false);
 await call("POST",functions,[functionRid]);
 expect(await (await call("GET",allowed)).json()).toBe(true);
 await call("DELETE",functions,[functionRid]);
 expect(await (await call("GET",allowed)).json()).toBe(false);
 await call("POST",repos,[repositoryRid]);
 expect(await (await call("GET",allowed)).json()).toBe(true);
 expect(await (await call("GET",repository)).json()).toMatchObject({namespaceRids:["actions"],canExecuteActions:true});
 await call("DELETE",repos,[repositoryRid]);
 expect((await (await call("GET",repository)).json()).canExecuteActions).toBe(false);
});
