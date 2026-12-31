import { expect, test } from "bun:test";
import { kvGet } from "../db";
import service from "../services/ontology-metadata";

const call = async (method: string, path: string, payload: unknown = {}, status = 200) => {
 const url = new URL(`http://localhost/ontology-metadata/api${path}`);
 const response = await service.handle({req: new Request(url, {method}), url, path: url.pathname, method, body: async () => payload});
 expect(response?.status).toBe(status);
 return response!.json();
};

test("service branches persist separately and global branches resolve their stored mapping", async () => {
 const global = `ri.branch.main.branch.${crypto.randomUUID()}`;
 const path = "/ontology/branch/service-branch/create/ri.ontology.main.ontology.fossantir";
 const first = await call("PUT", path, {displayName: "Service one", globalBranchRid: global});
 const second = await call("PUT", path, {displayName: "Service two"});
 expect(first.ontologyBranchRid).not.toBe(second.ontologyBranchRid);
 const stored = await kvGet<{branches: Record<string, {displayName: string}>}>("fossantir", "ontology-changes");
 expect(stored?.branches[first.ontologyBranchRid]?.displayName).toBe("Service one");
 expect((await call("POST", `/ontology/branch/load/${second.ontologyBranchRid}`)).displayName).toBe("Service two");
 expect(await call("GET", `/ontology/branch/global/${global}`)).toEqual({ontologyBranchRid: first.ontologyBranchRid});
 expect(await call("GET", "/ontology/branch/global/missing")).toEqual({ontologyBranchRid: null});
 await call("PUT", "/ontology/branch/service-branch/create/missing", {}, 404);
});
