import { expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
import interactiveModule, { issueModuleToken } from "../services/interactive-module";

await loadServices();

const prefix = "/contour-backend-multiplexer/api";
const call = async (method: string, suffix: string, value: unknown = {}) => {
	const url = new URL(`http://localhost${prefix}${suffix}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: method === "GET" ? undefined : JSON.stringify(value),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${suffix}`);
	return response;
};

const create = async () => {
	const response = await call("POST", "/deployed-apps", {
		parentFolderRid: "ri.compass.main.folder.proj-demo",
		displayName: `operations ${crypto.randomUUID()}`,
	});
	return (await response.json()).deployedAppRid as string;
};

const moduleCall = async (method: string, suffix: string, token: string, value?: unknown) => {
	const url = new URL(`http://localhost/interactive-module/api${suffix}`);
	const req = new Request(url, {
		method,
		headers: { "module-auth-token": token, "content-type": "application/json" },
		body: value === undefined ? undefined : JSON.stringify(value),
	});
	const response = await interactiveModule.handle({
		req,
		url,
		path: url.pathname,
		method,
		body: async () => value,
	});
	if (!response) throw new Error(`unhandled module ${method} ${suffix}`);
	return response;
};

test("DeployedAppsService operations derive configuration, credentials, telemetry and history", async () => {
	const rid = await create();
	const configured = await call("PUT", `/deployed-apps/${rid}`, {
		computationParameters: {
			type: "computationParamsV1",
			computationParamsV1: {
				authMode: "NONE",
				runtime: "CUSTOM_RUNTIME",
				foundryContainerizedApplication: {
					volumes: [],
					containers: [
						{
							name: "worker",
							image: { name: "demo/image", tagOrDigest: { type: "tag", tag: "v1" } },
							additionalConfig: { environmentVariables: [], volumeMounts: [], commands: [], arguments: [], resources: [] },
						},
					],
				},
			},
		},
	});
	expect(configured.status).toBe(204);

	const bulk = await call("PUT", "/deployed-apps/bulk", { deployedAppRids: [rid] });
	expect((await bulk.json())[0].rid).toBe(rid);
	const update = await call("PUT", "/deployed-apps/bulk/update", { updates: [{ deployedAppRid: rid, deployedApp: { computationParameters: { computationParamsV1: { runtime: "CUSTOM_RUNTIME" } } } }] });
	expect(update.status).toBe(204);
	const source = await call("PUT", "/deployed-apps/source-change", { deployedAppRid: rid });
	expect(source.status).toBe(204);

	const permissions = await call("POST", `/deployed-apps/${rid}/permissions`, { scopes: ["read"] });
	const clientId = (await permissions.json()).clientId;
	expect(clientId).toBeString();
	for (const path of [`/deployed-apps/${rid}/client-id`, `/deployed-apps/${rid}/client-id/v2`])
		expect((await (await call("GET", path)).json()).clientId).toBe(clientId);

	expect((await (await call("GET", `/deployed-apps/${rid}/allowed-auth-modes`)).json())).toContain("NONE");
	const profiles = await (await call("GET", `/deployed-apps/${rid}/resource-profiles`)).json();
	expect(profiles[0].containerName).toBe("worker");
	const candidates = await (await call("GET", `/deployed-apps/${rid}/master/candidate-backends`)).json();
	expect(candidates[0]).toMatchObject({ containerName: "worker", runtime: "CUSTOM_RUNTIME" });
	const connection = await (await call("GET", `/deployed-apps/${rid}/master/deployment-connection-info`)).json();
	expect(connection.connectionInfo[0].image).toBe("demo/image");
	expect(await (await call("GET", `/deployed-apps/${rid}/master/function-schemas`)).json()).toEqual([]);

	expect((await call("POST", `/deployed-apps/${rid}/start`)).status).toBe(204);
	const status = await (await call("GET", `/deployed-apps/${rid}/deployed-app-run-status`)).json();
	expect(status.runRid).toBeString();
	const telemetry = await (await call("PUT", "/deployed-apps/bulk/telemetry-info", { deployedAppIdentifiers: [{ deployedAppRid: rid, branch: "master" }] })).json();
	expect(telemetry[0].telemetryInfo.containerRid).toBe(`${rid}:container`);
	const diagnostics = await (await call("GET", `/deployed-apps/${rid}/master/all/diagnostics`)).json();
	expect(diagnostics.moduleId).toBe("all");
	const history = await (await call("POST", `/deployed-apps/${rid}/master/history`, { pageSize: 20 })).json();
	expect(history.history.some((entry: { type: string }) => entry.type === "DeployedApplicationRunStartEvent")).toBe(true);
	const replicas = await (await call("POST", `/deployed-apps/${rid}/master/replica-history/${encodeURIComponent(status.runRid)}`, {})).json();
	expect(Array.isArray(replicas.replicas)).toBe(true);
	const devMode = await call("PUT", `/deployed-apps/${rid}/master/dev-mode`, { automaticUpgradesUntil: "2030-01-01T00:00:00Z" });
	expect(devMode.status).toBe(204);

	const token = issueModuleToken(rid);
	await moduleCall("POST", "/internal-query/schemas", token, [{ functionName: "sum" }]);
	const schemas = await (await call("GET", `/module-group-multiplexer/schemas?rid=${encodeURIComponent(rid)}&branch=master`)).json();
	expect(schemas).toEqual([{ functionName: "sum" }]);
	for (const [path, key] of [
		["/module-group-multiplexer/deployed-apps/jobs/execute", "deployedAppRid"],
		["/module-group-multiplexer/compute-modules/jobs/execute", "computeModuleRid"],
	]) {
		const pending = call("POST", path, { [key]: rid, queryType: "sum", query: { a: 1, b: 2 }, timeoutMillis: 5000 });
		let job: { computeModuleJobV1?: { jobId: string; query: { a: number; b: number } } } = {};
		for (let attempt = 0; attempt < 50 && !job.computeModuleJobV1; attempt++) {
			const response = await moduleCall("GET", "/internal-query/job", token);
			if (response.status === 200) job = await response.json();
			else await Bun.sleep(20);
		}
		const taken = job.computeModuleJobV1;
		if (!taken) throw new Error("no job queued");
		await moduleCall("POST", `/internal-query/results/${taken.jobId}`, token, { sum: taken.query.a + taken.query.b });
		const response = await pending;
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ sum: 3 });
	}
	expect((await call("POST", `/deployed-apps/${rid}/stop`)).status).toBe(204);
});

test("ModuleGroupMultiplexingService tracks queued, completed and cancelled jobs", async () => {
	const rid = await create();
	const submit = async (path = "/module-group-multiplexer/deployed-apps/jobs") => {
		const response = await call("POST", path, { deployedAppRid: rid, queryType: "sum", query: { a: 20, b: 22 } });
		expect(response.status).toBe(200);
		const { id } = await response.json();
		expect(id).toBeString();
		return id as string;
	};

	const cancelledId = await submit("/module-group-multiplexer/jobs");
	expect((await (await call("GET", `/module-group-multiplexer/jobs/${cancelledId}/status`)).json()).type).toBe("queued");
	expect((await call("PUT", `/module-group-multiplexer/jobs/${cancelledId}/soft-cancel`)).status).toBe(204);
	expect((await (await call("PUT", "/module-group-multiplexer/jobs/status/v2", { jobId: cancelledId })).json()).type).toBe("canceled");

	const jobId = await submit();
	const token = issueModuleToken(rid);
	const job = await (await moduleCall("GET", "/internal-query/job", token)).json();
	expect(job.computeModuleJobV1.jobId).toBe(jobId);
	expect((await (await call("PUT", "/module-group-multiplexer/jobs/status/v3", { id: jobId })).json()).type).toBe("inProgress");
	expect(job.computeModuleJobV1.query).toEqual({ a: 20, b: 22 });
	const { a, b } = job.computeModuleJobV1.query;
	expect((await moduleCall("POST", `/internal-query/results/${jobId}`, token, { sum: a + b })).status).toBe(204);
	expect((await (await call("GET", `/module-group-multiplexer/jobs/${jobId}/status`)).json()).type).toBe("succeeded");
	expect((await (await call("GET", `/module-group-multiplexer/jobs/${jobId}/result`)).json()).sum).toBe(42);
	expect((await (await call("PUT", "/module-group-multiplexer/jobs/result/v2", { jobId })).json()).sum).toBe(42);
	expect((await (await call("PUT", "/module-group-multiplexer/jobs/result/v3", { id: jobId })).json()).sum).toBe(42);

	const deleteId = await submit();
	expect((await call("DELETE", `/module-group-multiplexer/jobs/${deleteId}`)).status).toBe(204);
	const bulkV2 = await submit();
	expect((await call("DELETE", "/module-group-multiplexer/jobs", { jobId: bulkV2 })).status).toBe(204);
	const bulkV3 = await submit();
	expect((await call("DELETE", "/module-group-multiplexer/jobs/v3", { id: bulkV3 })).status).toBe(204);
	for (const id of [deleteId, bulkV2, bulkV3])
		expect((await (await call("GET", `/module-group-multiplexer/jobs/${id}/status`)).json()).type).toBe("canceled");
	expect((await moduleCall("GET", "/internal-query/job", token)).status).toBe(204);
	expect((await call("GET", "/module-group-multiplexer/jobs/unknown/status")).status).toBe(404);
});

test("multiplexer isolates worker queues and removes results on cancellation", async () => {
	const rid = await create();
	const otherRid = await create();
	const token = issueModuleToken(rid);
	const otherToken = issueModuleToken(otherRid);
	for (const [index, path] of [
		"/module-group-multiplexer/jobs",
		"/module-group-multiplexer/deployed-apps/jobs",
	].entries()) {
		const query = { a: index + 2, b: index + 3 };
		const submitted = await call("POST", path, { deployedAppRid: rid, queryType: "multiply", query });
		expect(submitted.status).toBe(200);
		const { id } = await submitted.json();
		expect((await moduleCall("GET", "/internal-query/job", otherToken)).status).toBe(204);
		expect((await call("GET", `/module-group-multiplexer/jobs/${id}/result`)).status).toBe(404);
		const work = await (await moduleCall("GET", "/internal-query/job", token)).json();
		expect(work.computeModuleJobV1).toMatchObject({ jobId: id, queryType: "multiply", query });
		const result = { product: work.computeModuleJobV1.query.a * work.computeModuleJobV1.query.b };
		expect((await moduleCall("POST", `/internal-query/results/${id}`, token, result)).status).toBe(204);
		for (const [method, resultPath, payload] of [
			["GET", `/module-group-multiplexer/jobs/${id}/result`, undefined],
			["PUT", "/module-group-multiplexer/jobs/result/v2", { jobId: id }],
			["PUT", "/module-group-multiplexer/jobs/result/v3", { id }],
		] as const) {
			const response = await call(method, resultPath, payload);
			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({ product: query.a * query.b });
		}
		expect((await call("DELETE", `/module-group-multiplexer/jobs/${id}`)).status).toBe(204);
		expect((await call("GET", `/module-group-multiplexer/jobs/${id}/result`)).status).toBe(404);
		expect((await (await call("PUT", "/module-group-multiplexer/jobs/status/v3", { id })).json()).type).toBe("canceled");
	}
});
