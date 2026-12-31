import { expect, test } from "bun:test";
import { migrate } from "../db";

await migrate();
const { default: branchPolicy } = await import("../services/branch-policy");
const { default: approvals } = await import("../services/approvals");

const call = async (service: typeof branchPolicy, method: string, path: string, payload: unknown = {}) => {
 const url = new URL(`${service.prefix}${path}`, "http://localhost");
 const response = await service.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => payload });
 if (!response?.ok) throw new Error(`${method} ${path}: ${response?.status} ${await response?.text()}`);
 return response.status === 204 ? undefined : response.json();
};

test("repository policies round trip in structured and json forms and batch reads", async () => {
 const repositoryRid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
 const path = `/${repositoryRid}/main`;
 const structured = { type: "v1", v1: { requiredApprovals: 2 } };
 expect(await call(branchPolicy, "PUT", path, structured)).toBeUndefined();
 expect(await call(branchPolicy, "GET", path)).toEqual(structured);
 const raw = { rules: [{ name: "owners", users: ["alice"] }] };
 expect(await call(branchPolicy, "PUT", `${path}/json`, raw)).toBeUndefined();
 expect(await call(branchPolicy, "GET", `${path}/json`)).toEqual(raw);
 const batch = await call(branchPolicy, "POST", "/json/batch", { requests: [{ repositoryRid, branch: "main" }] });
 expect(batch).toEqual([{ repositoryRid, branch: "main", policy: raw }]);
});

test("task policies create, read, update, filter, batch update and deactivate", async () => {
 const resourceRid = `ri.compass.main.project.${crypto.randomUUID()}`;
 const created = await call(approvals, "POST", "/policy/task/create", {
  name: "Dataset owners",
  subtaskType: "compass:request-access-to-resource",
  contextParam: { param: "resourceRid", values: [resourceRid], includeDescendants: false },
  approvalRequirements: { type: "principal", principal: { principals: [{ type: "user", user: "alice" }] } },
 });
 expect(created.version).toBe(1);
 expect((await call(approvals, "GET", `/policy/task/${created.policyRid}`)).name).toBe("Dataset owners");
 const onResource = await call(approvals, "GET", `/policy/task/resource/${resourceRid}`);
 expect(onResource.map((policy: { policyRid: string }) => policy.policyRid)).toContain(created.policyRid);
 const updated = await call(approvals, "POST", `/policy/task/update/${created.policyRid}`, { name: "Owners and stewards" });
 expect(updated).toMatchObject({ name: "Owners and stewards", version: 2 });
 const batch = await call(approvals, "POST", "/policy/tasks/update", { updates: [{ policyRid: created.policyRid, tags: ["critical"] }] });
 expect(batch[0]).toMatchObject({ policyRid: created.policyRid, tags: ["critical"], version: 3 });
 expect(await call(approvals, "DELETE", `/policy/task/delete/${created.policyRid}`)).toBeUndefined();
 expect(await call(approvals, "GET", `/policy/task/resource/${resourceRid}`)).toEqual([]);
 const inactive = await call(approvals, "GET", `/policy/task/resource/${resourceRid}?includeInactive=true`);
 expect(inactive[0]).toMatchObject({ policyRid: created.policyRid, active: false, version: 4 });
 const url = new URL("http://localhost/approvals/api/policy/tasks/update");
 const refused = await approvals.handle({ path: url.pathname, url, method: "POST", req: new Request(url, { method: "POST" }), body: async () => ({ updates: [{ policyRid: created.policyRid, name: "Revived" }] }) });
 expect(refused?.status).toBe(409);
 expect((await call(approvals, "GET", `/policy/task/${created.policyRid}`)).version).toBe(4);
});
