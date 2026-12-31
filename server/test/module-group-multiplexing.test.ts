import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices, type Service } from "../router";
import deployedApps from "../services/deployed-apps";
import interactiveModule, { issueModuleToken } from "../services/interactive-module";

beforeAll(loadServices);

const call = async (service: Service, method: string, path: string, payload?: unknown, token?: string) => {
	const url = new URL(`http://localhost${service.prefix}${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json", ...(token ? { "module-auth-token": token } : {}) },
		body: payload === undefined ? undefined : JSON.stringify(payload),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const jobCall = (method: string, path: string, payload?: unknown) => call(deployedApps, method, path, payload);

test("multiplexer serves computed worker results through every result and status version", async () => {
	const created = await jobCall("POST", "/deployed-apps", { parentFolderRid: "ri.compass.main.folder.proj-demo", displayName: "multiplexer verification" });
	expect(created.status).toBe(200);
	const { deployedAppRid } = await created.json();
	const token = issueModuleToken(deployedAppRid);
	for (const [index, path] of ["/module-group-multiplexer/jobs", "/module-group-multiplexer/deployed-apps/jobs"].entries()) {
		const query = { values: [index + 2, 7, 11] };
		const submitted = await jobCall("POST", path, { deployedAppRid, queryType: "sum", query });
		expect(submitted.status).toBe(200);
		const { id } = await submitted.json();
		const queued = await jobCall("GET", `/module-group-multiplexer/jobs/${id}/status`);
		expect(queued.status).toBe(200);
		expect(await queued.json()).toEqual({ type: "queued", queued: {} });
		const work = await (await call(interactiveModule, "GET", "/internal-query/job", undefined, token)).json();
		expect(work.computeModuleJobV1).toMatchObject({ jobId: id, queryType: "sum", query });
		for (const statusPath of ["/module-group-multiplexer/jobs/status/v2", "/module-group-multiplexer/jobs/status/v3"]) {
			const status = await jobCall("PUT", statusPath, { jobId: id });
			expect(status.status).toBe(200);
			expect((await status.json()).type).toBe("inProgress");
		}
		const sum = work.computeModuleJobV1.query.values.reduce((total: number, value: number) => total + value, 0);
		expect((await call(interactiveModule, "POST", `/internal-query/results/${id}`, { sum }, token)).status).toBe(204);
		for (const [method, resultPath] of [
			["GET", `/module-group-multiplexer/jobs/${id}/result`],
			["PUT", "/module-group-multiplexer/jobs/result/v2"],
			["PUT", "/module-group-multiplexer/jobs/result/v3"],
		]) {
			const result = await jobCall(method, resultPath, method === "PUT" ? { id } : undefined);
			expect(result.status).toBe(200);
			expect(await result.json()).toEqual({ sum: index + 20 });
		}
		expect((await (await jobCall("GET", `/module-group-multiplexer/jobs/${id}/status`)).json()).type).toBe("succeeded");
	}
});

test("every cancellation form removes issued work and rejects late worker results", async () => {
	const created = await jobCall("POST", "/deployed-apps", { parentFolderRid: "ri.compass.main.folder.proj-demo", displayName: "cancellation verification" });
	const { deployedAppRid } = await created.json();
	const token = issueModuleToken(deployedAppRid);
	for (const cancel of [
		(id: string) => jobCall("DELETE", `/module-group-multiplexer/jobs/${id}`),
		(id: string) => jobCall("PUT", `/module-group-multiplexer/jobs/${id}/soft-cancel`),
		(id: string) => jobCall("DELETE", "/module-group-multiplexer/jobs", { jobId: id }),
		(id: string) => jobCall("DELETE", "/module-group-multiplexer/jobs/v3", { id }),
	]) {
		const { id } = await (await jobCall("POST", "/module-group-multiplexer/jobs", { deployedAppRid, queryType: "sum", query: { values: [1] } })).json();
		const work = await (await call(interactiveModule, "GET", "/internal-query/job", undefined, token)).json();
		expect(work.computeModuleJobV1.jobId).toBe(id);
		expect((await cancel(id)).status).toBe(204);
		expect((await call(interactiveModule, "POST", `/internal-query/results/${id}`, { sum: 1 }, token)).status).toBe(404);
		expect((await (await jobCall("GET", `/module-group-multiplexer/jobs/${id}/status`)).json()).type).toBe("canceled");
		expect((await jobCall("GET", `/module-group-multiplexer/jobs/${id}/result`)).status).toBe(404);
	}
});
