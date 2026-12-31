import { expect, test } from "bun:test";
import { createBranch } from "../lib/ontology-changes";
import service from "../services/ontology-metadata";

test("global branch lookup returns the persisted ontology branch mapping", async () => {
 const globalBranchRid = `ri.branch.main.branch.${crypto.randomUUID()}`;
 const branch = await createBranch({ displayName: "global branch test", globalBranchRid });
 const call = async (rid: string) => {
  const path = `/ontology-metadata/api/ontology/branch/global/${rid}`;
  const url = new URL(path, "http://localhost");
  const response = await service.handle({ req: new Request(url), url, path, method: "GET", body: async () => ({}) });
  expect(response?.status).toBe(200);
  return response!.json();
 };
 expect((await call(globalBranchRid)).ontologyBranchRid).toBe(branch.rid);
 expect((await call("missing")).ontologyBranchRid).toBeNull();
});
