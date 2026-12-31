import { expect, test } from "bun:test";
import { byRid, resources } from "../lib/store";
import svc from "../services/live-deployment-config";

const call = async (method: string, path: string, data: unknown = {}) => {
 const url = new URL(`http://localhost/foundry-ml-live/api${path}`);
 const res = await svc.handle({ path: url.pathname, method, url, req: new Request(url, { method }), body: async () => data });
 if (!res) throw new Error(`Unhandled ${method} ${path}`);
 expect(res.status).toBe(200);
 return res.json();
};

test("model configurations are versioned across branches and rebase checks use persisted revisions", async () => {
 const model = `ri.models.main.model.${crypto.randomUUID()}`;
 const configPath = `/deployment/model/${model}/live-deployment-config`;
 expect((await call("GET", configPath)).configured).toBe(false);
 const saved = await call("POST", configPath, { replicas: 3, name: "primary" });
 expect(saved.revision).toBe(1);
 expect((await call("GET", configPath)).replicas).toBe(3);
 const updated = await call("POST", configPath, { replicas: 5 });
 expect(updated.revision).toBe(2);
 const checks = await call("GET", `/deployment/model/${model}/global-branch/feature/checks`);
 expect(checks.checks[0].revision).toBe(2);
 const statusPath = `/deployment/model/${model}/branch/master/rebase-onto/feature/config/status`;
 expect((await call("GET", statusPath)).status).toBe("NOT_STARTED");
 const result = await call("POST", `/deployment/model/${model}/branch/master/rebase-onto/feature/config/rebase`, { strategy: "OURS" });
 expect(result.revision).toBe(3);
 expect(result.strategy).toBe("OURS");
 expect((await call("GET", statusPath)).revision).toBe(3);
 expect((await call("GET", `/deployment/model/${model}/global-branch/feature/checks`)).checks[0].revision).toBe(3);
 const first = await call("POST", "/deployment/notify-model-version", { modelRid: model, modelVersionRid: "v1" });
 const second = await call("POST", "/deployment/notify-model-version", { modelRid: model, modelVersionRid: "v2" });
 expect(first.modelVersionRids).toEqual(["v1"]);
 expect(second.modelVersionRids).toEqual(["v1", "v2"]);
});

test("preview sessions, expiry and project listings reflect existing model resources", async () => {
 const project = resources.find((item) => item.type === "compass-project");
 if (!project) throw new Error("Missing project seed");
 const model = `ri.models.main.model.${crypto.randomUUID()}`;
 resources.push({ rid: model, name: "Preview model", type: "model", parent: project.rid, createdBy: "test", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
 try {
  expect(byRid(model)?.parent).toBe(project.rid);
  const first = await call("POST", "/deployment/preview", { modelRid: model, modelVersionRid: "v7" });
  const same = await call("POST", "/deployment/preview", { modelRid: model, modelVersionRid: "v7" });
  expect(same.liveRid).toBe(first.liveRid);
  expect((await call("GET", `/deployment/preview/${first.liveRid}/expiration`)).expiration).toBe(first.expiration);
  const session = await call("POST", "/deployment/preview/session", { liveRid: first.liveRid });
  expect(session.sessionRid).toContain(".session.");
  const rids = await call("GET", `/deployment/project/${project.rid}/all-deployment-rids`);
  expect(rids.deploymentRids).toContain(first.liveRid);
  const list = await call("GET", `/deployment/project/${project.rid}/all-deployments`);
  expect(list.deployments.find((item: { liveRid: string }) => item.liveRid === first.liveRid).sessions[0].rid).toBe(session.sessionRid);
  expect((await call("GET", "/deployment/project/missing/all-deployments")).deployments).toEqual([]);
 } finally {
  resources.splice(resources.findIndex((item) => item.rid === model), 1);
 }
});
