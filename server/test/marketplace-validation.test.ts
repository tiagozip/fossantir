import { expect, test } from "bun:test";
import { migrate } from "../db";
import { commitToBranch } from "../lib/code-repo";
import { resources, me } from "../lib/store";
import service from "../services/repository-bootstrapper";

const call = async (path: string, input: unknown) => {
 const url = new URL(path, "http://localhost");
 const response = await service.handle({ path, url, req: new Request(url, {method: "POST"}), method: "POST", body: async () => input });
 if (!response?.ok) throw new Error(await response?.text());
 return response.json();
};
test("validate block resources and repository files from persisted commits", async () => {
 await migrate();
 const repositoryRid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
 resources.push({rid: repositoryRid, type: "code-repository", name: "validation", parent: "ri.compass.main.folder.home", createdBy: me.id, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()});
 await commitToBranch(repositoryRid, "master", "invalid", new Map([["package.json", "{"]]));
 expect((await call("/repository-bootstrapper/api/validate/create-block-version-for-repo", {repositoryRid, branch: "master"})).errors).toMatchObject([{type: "invalidJson", path: "package.json"}]);
 await commitToBranch(repositoryRid, "master", "fix", new Map([["package.json", "{}"]]));
 expect((await call("/repository-bootstrapper/api/validate/create-block-version-for-repo", {repositoryRid, branch: "master"})).errors).toEqual([]);
 expect((await call("/repository-bootstrapper/api/validate/create-block-version", {resources: [repositoryRid]})).errors).toEqual([]);
 expect((await call("/repository-bootstrapper/api/validate/create-block-version", {resources: ["missing"]})).errors).toMatchObject([{type: "resourceNotFound", rid: "missing"}]);
});
