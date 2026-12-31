import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";
import { deployments } from "../services/code-workspaces";

await loadServices();

const call = async (method: string, path: string, payload?: unknown) => {
 const url = new URL(`http://localhost${path}`);
 const request = new Request(url, { method, body: payload === undefined ? undefined : JSON.stringify(payload) });
 const response = await dispatch(request, url, url.pathname);
 if (!response) throw new Error(`Unhandled ${method} ${url.pathname}`);
 return response;
};

test("LMS registrations share the deployment's existing model associations", async () => {
 const container = await (await call("POST", "/foundry-container-service/api/containers", { name: "model host" })).json();
 const deployment = await (await call("POST", "/foundry-container-service/api/containers/agent-deployment", { containerRid: container.rid })).json();
 const rid = deployment.deploymentRid;
 const first = `ri.language-model-service.main.language-model.${crypto.randomUUID()}`;
 const second = `ri.language-model-service.main.language-model.${crypto.randomUUID()}`;
 expect((await call("POST", `/foundry-container-service/api/deployments/${rid}/lms/models/${first}`)).status).toBe(204);
 expect((await call("POST", `/foundry-container-service/api/deployments/${rid}/lms/models/${first}`)).status).toBe(204);
 expect((await call("POST", `/foundry-container-service/api/deployments/${rid}/models/${second}`)).status).toBe(204);
 expect(await (await call("GET", `/foundry-container-service/api/deployments/${rid}/lms/models`)).json()).toEqual({ models: [first, second] });
 expect((await call("DELETE", `/foundry-container-service/api/deployments/${rid}/lms/models/${first}`)).status).toBe(204);
 expect(await (await call("GET", `/foundry-container-service/api/deployments/${rid}/lms/models`)).json()).toEqual({ models: [second] });
 expect(await (await call("GET", `/foundry-container-service/api/deployments/${rid}/models`)).json()).toEqual({ models: [second] });
 expect((await call("GET", "/foundry-container-service/api/deployments/missing/lms/models")).status).toBe(404);
});

test("models are registered to an existing deployment and removed idempotently", async () => {
 const container = await (await call("POST", "/foundry-container-service/api/containers", { name: "model host" })).json();
 const deployment = await (await call("POST", "/foundry-container-service/api/containers/agent-deployment", { containerRid: container.rid })).json();
 const base = `/foundry-container-service/api/deployments/${deployment.deploymentRid}/models`;
 const first = `ri.models.main.model.${crypto.randomUUID()}`;
 const second = `ri.models.main.model.${crypto.randomUUID()}`;
 const initial = await call("GET", base);
 expect(initial.status).toBe(200);
 expect(await initial.json()).toEqual({ models: [] });
 expect((await call("POST", `/foundry-container-service/api/deployments/${deployment.deploymentRid}/models/${first}`)).status).toBe(204);
 await call("POST", `/foundry-container-service/api/deployments/${deployment.deploymentRid}/models/${first}`);
 await call("POST", `/foundry-container-service/api/deployments/${deployment.deploymentRid}/models/${second}`);
 expect(await (await call("GET", base)).json()).toEqual({ models: [first, second] });
 expect((await call("DELETE", `/foundry-container-service/api/deployments/${deployment.deploymentRid}/models/${first}`)).status).toBe(204);
 expect(await (await call("GET", base)).json()).toEqual({ models: [second] });
 expect(await kvGet<string[]>("deployment-model-registrations", deployment.deploymentRid)).toEqual([second]);
 expect((await call("DELETE", `/foundry-container-service/api/deployments/${deployment.deploymentRid}/models/${second}`)).status).toBe(204);
 const cleared = await call("GET", base);
 expect(cleared.status).toBe(200);
 expect(await cleared.json()).toEqual({ models: [] });
 expect(await kvGet<string[]>("deployment-model-registrations", deployment.deploymentRid)).toEqual([]);
 expect(deployments.some((item) => item.deploymentRid === deployment.deploymentRid)).toBe(true);
 const restored = await call("POST", `/foundry-container-service/api/deployments/${deployment.deploymentRid}/models/${first}`);
 expect(restored.status).toBe(204);
 expect(await kvGet<string[]>("deployment-model-registrations", deployment.deploymentRid)).toEqual([first]);
 expect((await call("GET", "/foundry-container-service/api/deployments/missing/models")).status).toBe(404);
 const absent = `ri.foundry-container-service.main.deployment.${crypto.randomUUID()}`;
 expect((await call("POST", `/foundry-container-service/api/deployments/${absent}/models/${first}`)).status).toBe(404);
 expect((await call("DELETE", `/foundry-container-service/api/deployments/${absent}/models/${first}`)).status).toBe(404);
 expect(await kvGet<string[]>("deployment-model-registrations", absent)).toBeUndefined();
});

test("concurrent registrations are isolated by deployment and removal is idempotent", async () => {
 const container = await (await call("POST", "/foundry-container-service/api/containers", { name: "isolated model host" })).json();
 const firstDeployment = await (await call("POST", "/foundry-container-service/api/containers/agent-deployment", { containerRid: container.rid })).json();
 const secondDeployment = await (await call("POST", "/foundry-container-service/api/containers/agent-deployment", { containerRid: container.rid })).json();
 const firstBase = `/foundry-container-service/api/deployments/${firstDeployment.deploymentRid}/models`;
 const secondBase = `/foundry-container-service/api/deployments/${secondDeployment.deploymentRid}/models`;
 const model = `ri.models.main.model.${crypto.randomUUID()}`;
 const otherModel = `ri.models.main.model.${crypto.randomUUID()}`;
 const responses = await Promise.all([
  call("POST", `${firstBase}/${model}`),
  call("POST", `${firstBase}/${otherModel}`),
  call("POST", `${firstBase}/${model}`),
  call("POST", `${secondBase}/${model}`),
 ]);
 expect(responses.map((response) => response.status)).toEqual([204, 204, 204, 204]);
 expect((await (await call("GET", firstBase)).json()).models.sort()).toEqual([model, otherModel].sort());
 expect(await (await call("GET", secondBase)).json()).toEqual({ models: [model] });
 expect((await call("DELETE", `${firstBase}/${model}`)).status).toBe(204);
 expect((await call("DELETE", `${firstBase}/${model}`)).status).toBe(204);
 expect(await (await call("GET", firstBase)).json()).toEqual({ models: [otherModel] });
 expect(await (await call("GET", secondBase)).json()).toEqual({ models: [model] });
 expect(await kvGet<string[]>("deployment-model-registrations", firstDeployment.deploymentRid)).toEqual([otherModel]);
});
