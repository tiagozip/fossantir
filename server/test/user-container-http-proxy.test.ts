import { expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { dispatch, loadServices } from "../router";
import { containers, deployments } from "../services/code-workspaces";

const prefix = "/foundry-container-service/api";
const templates = [
	"/deployments/{deploymentRid}/user-container-proxy/proxy",
	"/deployments/{deploymentRid}/user-container-proxy/used-ports",
];

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`${prefix}${path}`, "http://localhost");
	const result = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: input === undefined ? undefined : JSON.stringify(input),
	}), url, url.pathname);
	if (!result) throw new Error(`Unhandled ${method} ${url.pathname}`);
	return { status: result.status, body: await result.json() };
};

test("user container proxy forwards to a deployment-scoped local runtime and reports its ports", async () => {
	await loadServices();
	expect(templates).toHaveLength(2);
	const containerRid = `ri.foundry-container-service.main.container.${crypto.randomUUID()}`;
	const deploymentRid = `ri.foundry-container-service.main.deployment.${crypto.randomUUID()}`;
	containers.push({ rid: containerRid, name: "Proxy test", kind: "JUPYTER", repositoryRid: null, projectRid: null, license: null, createdBy: "admin", createdAt: "", updatedAt: "" });
	deployments.push({ deploymentRid, containerRid, branch: "master", versionId: null, externalId: null, status: "RUNNING", sessionToken: "", url: "", createdBy: "admin", createdAt: "" });
	const runtime = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: async (request) => new Response(JSON.stringify({ path: new URL(request.url).pathname, method: request.method, payload: await request.text() }), { headers: { "content-type": "application/json" } }) });
	try {
		await kvSet("user-container-http-proxy-targets", deploymentRid, { [runtime.port]: `http://127.0.0.1:${runtime.port}` });
		const isolatedRid = `ri.foundry-container-service.main.deployment.${crypto.randomUUID()}`;
		deployments.push({ ...deployments[deployments.length - 1], deploymentRid: isolatedRid });
		try {
			const isolated = await call("GET", `/deployments/${isolatedRid}/user-container-proxy/used-ports`);
			expect(isolated.status).toBe(200);
			expect(isolated.body.usedPorts).toEqual([]);
			expect((await call("POST", `/deployments/${isolatedRid}/user-container-proxy/proxy`, { port: runtime.port, path: "/", method: "GET" })).status).toBe(400);
		} finally {
			deployments.splice(deployments.findIndex((item) => item.deploymentRid === isolatedRid), 1);
		}
		const used = `/deployments/${deploymentRid}/user-container-proxy/used-ports`;
		const proxy = `/deployments/${deploymentRid}/user-container-proxy/proxy`;
		const first = await call("GET", used);
		expect(first.status).toBe(200);
		expect(first.body.usedPorts).toContainEqual({ port: runtime.port });
		expect(first.body.suggestedFreePort.port).not.toBe(runtime.port);
		const forwarded = await call("POST", proxy, { port: runtime.port, path: "/status/readiness", method: "POST", headers: { "content-type": "text/plain" }, requestBody: "hello" });
		expect(forwarded.status).toBe(200);
		expect(forwarded.body.statusCode).toBe(200);
		expect(JSON.parse(forwarded.body.responseBody)).toEqual({ path: "/status/readiness", method: "POST", payload: "hello" });
		expect((await kvGet<Record<string, string>>("user-container-http-proxy-targets", deploymentRid))?.[runtime.port]).toBe(`http://127.0.0.1:${runtime.port}`);
		expect((await call("POST", proxy, { port: 1, path: "/", method: "GET" })).status).toBe(400);
		for (const operation of ["used-ports", "proxy"]) {
			const missing = await call(operation === "proxy" ? "POST" : "GET", `/deployments/ri.foundry-container-service.main.deployment.unknown/user-container-proxy/${operation}`);
			expect(missing.status).toBe(404);
			expect(missing.body.errorName).toBe("Compass:NotFound");
		}
		expect((await call("POST", proxy, { port: runtime.port, path: "//example.com/escape", method: "GET" })).status).toBe(400);
		expect((await call("POST", proxy, { port: runtime.port, path: "/bad\\r\\nheader", method: "GET" })).status).toBe(400);
		const deployment = deployments.find((item) => item.deploymentRid === deploymentRid);
		if (!deployment) throw new Error("Missing proxy deployment fixture");
		deployment.status = "STOPPED";
		expect((await call("POST", proxy, { port: runtime.port, path: "/", method: "GET" })).status).toBe(409);
		deployment.status = "RUNNING";
		const second = await call("POST", proxy, { port: runtime.port, path: "/different", method: "POST", requestBody: "changed" });
		expect(JSON.parse(second.body.responseBody)).toEqual({ path: "/different", method: "POST", payload: "changed" });
		await kvSet("user-container-http-proxy-targets", deploymentRid, {});
		expect((await call("GET", used)).body.usedPorts).toEqual([]);
	} finally {
		runtime.stop(true);
		await kvSet("user-container-http-proxy-targets", deploymentRid, {});
		deployments.splice(deployments.findIndex((item) => item.deploymentRid === deploymentRid), 1);
		containers.splice(containers.findIndex((item) => item.rid === containerRid), 1);
	}
});
