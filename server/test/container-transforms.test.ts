import { beforeAll, expect, test } from "bun:test";
import containers from "../services/code-workspaces";
import transforms from "../services/container-transforms";
import { dispatch, loadServices, type Service } from "../router";

beforeAll(loadServices);

const call = async (service: Service, method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost${service.prefix}${path}`);
	const request = new Request(url, { method, body: value === undefined ? undefined : JSON.stringify(value) });
	const response = await dispatch(request, url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("container transforms register, list, load, replace, and unregister definitions", async () => {
	const container = await (await call(containers, "POST", "/containers", { name: "transform host", imageType: "CODE_WORKSPACE" })).json();
	const deployment = await (await call(containers, "POST", `/containers/${encodeURIComponent(container.rid)}/deployments`, { branch: "master" })).json();
	const route = `/deployments/${encodeURIComponent(deployment.deploymentRid)}/transforms/score`;
	const registration = await call(transforms, "POST", route, { definition: { runtime: { type: "managedContainer" }, entrypoint: "first" } });
	expect(registration.status).toBe(200);
	const registered = await registration.json();
	expect(registered.definition.entrypoint).toBe("first");
	const listed = await (await call(transforms, "GET", `/deployments/${encodeURIComponent(deployment.deploymentRid)}/transforms`)).json();
	expect(listed.transforms.score.runtime.type).toBe("managedContainer");
	expect((await (await call(transforms, "GET", route)).json()).definition.entrypoint).toBe("first");
	await call(transforms, "POST", route, { definition: { runtime: { type: "managedContainer" }, entrypoint: "second" } });
	expect((await (await call(transforms, "GET", route)).json()).definition.entrypoint).toBe("second");
	expect((await call(transforms, "POST", route, { definition: null })).status).toBe(400);
	expect((await call(transforms, "POST", route, { definition: [] })).status).toBe(400);
	expect((await (await call(transforms, "GET", route)).json()).definition.entrypoint).toBe("second");
	expect((await call(transforms, "GET", "/deployments/missing/transforms")).status).toBe(404);
	const other = `/deployments/${encodeURIComponent(deployment.deploymentRid)}/transforms/other`;
	await call(transforms, "POST", other, { definition: { entrypoint: "independent" } });
	expect((await call(transforms, "DELETE", route)).status).toBe(204);
	expect((await (await call(transforms, "GET", other)).json()).definition.entrypoint).toBe("independent");
	expect((await call(transforms, "DELETE", other)).status).toBe(204);
	expect((await (await call(transforms, "GET", `/deployments/${encodeURIComponent(deployment.deploymentRid)}/transforms`)).json()).transforms).toEqual({});
	expect((await call(transforms, "GET", route)).status).toBe(404);
	expect((await call(transforms, "DELETE", route)).status).toBe(404);
});
