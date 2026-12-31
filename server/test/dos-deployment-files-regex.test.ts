import { expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
import { containers, deployments } from "../services/code-workspaces";

const root = "/foundry-container-service/api";
const call = async (path: string, method = "GET", data?: string) => {
	const url = new URL(`http://localhost${root}${path}`);
	const response = await dispatch(new Request(url, { method, body: data }), url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("listing deployment files refuses a catastrophic regex instead of stalling the server", async () => {
	await loadServices();
	const container = `ri.foundry-container-service.main.container.${crypto.randomUUID()}`;
	const rid = `ri.foundry-container-service.main.deployment.${crypto.randomUUID()}`;
	containers.push({ rid: container, name: "Test", kind: "JUPYTER", repositoryRid: null, projectRid: null, license: null, createdBy: "admin", createdAt: "", updatedAt: "" });
	deployments.push({ deploymentRid: rid, containerRid: container, branch: "master", versionId: null, externalId: null, status: "RUNNING", sessionToken: "", url: "", createdBy: "admin", createdAt: "" });
	const base = `/deployments/${rid}/files`;
	for (let i = 0; i < 12; i++)
		await call(`${base}/contents/${encodeURIComponent(`data/${"a".repeat(40)}z${i}`)}`, "POST", "x");
	const started = Date.now();
	const response = await call(`${base}/list?regex=${encodeURIComponent("^data/(a+)+!$")}`);
	expect(Date.now() - started).toBeLessThan(1000);
	expect(response.status).toBe(400);
});
