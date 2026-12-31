import { expect, test } from "bun:test";
import { setDependencies } from "../lib/dependency-graph";
import { resources } from "../lib/store";
import { commitToBranch } from "../lib/code-repo";
import authoring from "../services/authoring";

const call = async (path: string, payload: unknown) => {
 const url = new URL(`http://localhost/code/api${path}`);
 const response = await authoring.handle({ req: new Request(url, {method: "POST"}), url, path: url.pathname, method: "POST", body: async () => payload });
 expect(response?.status).toBe(200);
 if (!response) throw new Error("missing dataset impact handler");
 return response.json();
};

test("repository outputs and downstream impact follow repository files and dependency changes", async () => {
 const stamp = new Date().toISOString();
 const root = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
 const child = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
 const leaf = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
 const repositoryRid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
 for (const rid of [root, child, leaf, repositoryRid]) resources.push({rid, name: rid, type: rid === repositoryRid ? "code-repository" : "dataset", parent: "ri.compass.main.folder.datasets", createdAt: stamp, updatedAt: stamp, createdBy: "test"});
 await commitToBranch(repositoryRid, "master", "test output", new Map([["transform.py", `from transforms.api import Output\n@transform_df(Output("${root}"))\ndef compute(): pass`]]));
 await setDependencies(child, [{rid: root}]);
 await setDependencies(leaf, [{rid: child}]);
 expect((await call("/datasets-info/repository-outputs", {repositoryRid})).datasets).toEqual([root]);
 expect((await call("/datasets-info/directly-affected-datasets", {repositoryRid})).datasets).toEqual([root]);
 expect((await call("/datasets-info/immediate-downstream-datasets", {repositoryRid})).datasets).toEqual([child]);
 expect((await call("/datasets-info/affected-intermediate-datasets", {repositoryRid})).datasets).toEqual([child, leaf]);
 await setDependencies(child, []);
 expect((await call("/datasets-info/immediate-downstream-datasets", {repositoryRid})).datasets).toEqual([]);
 expect((await call("/datasets-info/repository-outputs", {repositoryRid: "missing"})).datasets).toEqual([]);
});
