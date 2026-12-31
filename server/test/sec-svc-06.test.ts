import { expect, test } from "bun:test";
import { kvSet, migrate } from "../db";
import { userContext, fallbackUser } from "../lib/current-user";
import bootvisor from "../services/bootvisor-token";
import download from "../services/bootvisor-download";
import budget from "../services/budget";
import policy from "../services/branch-policy";
import branch from "../services/branch";
import carbon from "../services/carbon";
import { org } from "../lib/store";
import checkpoints from "../services/checkpoints";

const ordinary = { ...fallbackUser, id: crypto.randomUUID(), isAdmin: false, roles: [] };
const call = (service: typeof bootvisor | typeof download | typeof budget | typeof policy, method: string, path: string, payload: unknown = {}) => {
 const url = new URL(path, "http://localhost");
 return userContext.run(ordinary, () => service.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => payload }));
};

test("ordinary user cannot mint coordinator credentials or download secrets", async () => {
 await migrate();
 const agent = `ri.magritte.main.agent.${crypto.randomUUID()}`;
 await kvSet("magritte-coordinator", "agents", [{ rid: agent }]);
 expect((await call(bootvisor, "GET", `/magritte-coordinator/api/bootvisor/${agent}/token`))?.status).toBe(403);
 expect((await call(download, "GET", `/magritte-coordinator/api/bootvisor/${agent}/secret/url`))?.status).toBe(403);
});

test("ordinary user cannot change billing limits", async () => {
 const enrollment = `ri.multipass..enrollment.${crypto.randomUUID()}`;
 expect((await call(budget, "POST", `/usage-aggregator/api/budget/enrollment/${enrollment}/template/create`, { limit: 1 }))?.status).toBe(403);
});

test("ordinary user cannot create checkpoint enforcement configuration", async () => {
 const path = "/checkpoints/api/checkpoints/configuration/createConfigV2";
 const url = new URL(path, "http://localhost");
 const response = await userContext.run(ordinary, () => checkpoints.handle({ url, path, method: "POST", req: new Request(url, { method: "POST" }), body: async () => ({ checkpointType: "frontend-export", promptLanguage: { checkpointTitle: "disabled" } }) }));
 expect(response?.status).toBe(403);
});

test("ordinary user cannot rewrite organization homepage configuration", async () => {
 const path = "/carbon-server/api/configuration/organization-configuration";
 const url = new URL(path, "http://localhost");
 const view = await carbon.handle({ url, path, method: "GET", req: new Request(url), body: async () => ({}) });
 const current = await view!.json();
 const updatePath = `/carbon-server/api/configuration/organization/${org.rid}/update`;
 const updateUrl = new URL(updatePath, "http://localhost");
 const response = await userContext.run(ordinary, () => carbon.handle({ url: updateUrl, path: updatePath, method: "POST", req: new Request(updateUrl, { method: "POST" }), body: async () => ({ expectedCurrentVersion: current.versionMetadata.version, displayMetadata: { header: "attacker" } }) }));
 expect(response?.status).toBe(403);
});

test("ordinary user cannot mutate another user's branch", async () => {
 const url = new URL("http://localhost/branch-service/api/branch/create");
 const created = await branch.handle({ url, path: url.pathname, method: "POST", req: new Request(url, { method: "POST" }), body: async () => ({ name: crypto.randomUUID() }) });
 const rid = (await created!.json()).branchRecord.rid;
 const path = `/branch-service/api/branch/close/${rid}`;
 const other = new URL(path, "http://localhost");
 const response = await userContext.run(ordinary, () => branch.handle({ url: other, path, method: "PUT", req: new Request(other, { method: "PUT" }), body: async () => ({}) }));
 expect(response?.status).toBe(403);
});

test("ordinary user cannot rewrite repository branch policy", async () => {
 const repo = `ri.stemma.main.repository.${crypto.randomUUID()}`;
 expect((await call(policy, "PUT", `/stemma-pull-request/api/policy/${repo}/main`, { requiredApprovals: 0 }))?.status).toBe(403);
});
