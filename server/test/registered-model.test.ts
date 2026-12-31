import { beforeAll, expect, test } from "bun:test";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { dispatch, loadServices } from "../router";
import live from "../services/foundry-ml-live";

beforeAll(loadServices);

const invoke = async (path: string, method: string, body?: unknown) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
	const res = await dispatch(req, url, path);
	if (!res) throw new Error(`unhandled ${method} ${path}`);
	return res;
};
const base = `/language-model-service/api/registered-model/${enrollmentRid}`;
const call = (suffix: string, method: string, body?: unknown) => invoke(`${base}${suffix}`, method, body);

test("persist enrollment configuration and register, update, list and delete a live model", async () => {
	const config = { enabled: true, allowedBackends: ["foundryMlLive"] };
	expect((await call("/enrollment-config", "PUT", config)).status).toBe(204);
	expect(await (await call("/enrollment-config", "GET")).json()).toEqual(config);
	const deployed = await invoke(`${live.prefix}/liveDeployments`, "POST", { name: "Test deployment" });
	expect(deployed.status).toBe(200);
	const { modelRid, liveDeploymentRid } = await deployed.json();
	const base = await call("/foundry-ml-live/base-model-configuration", "POST", { modelRid, branch: "master" });
	expect(base.status).toBe(200);
	const { modelConfiguration } = await base.json();
	expect(modelConfiguration).toMatchObject({ displayName: "Test deployment", modelBackendConfiguration: { liveDeploymentRid } });
	const created = await call("/register", "POST", { modelConfiguration });
	expect(created.status).toBe(200);
	const { registeredModel } = await created.json();
	const suffix = `/registered-models/${registeredModel.rid}`;
	for (const displayName of ["", " ", 42, null]) {
		expect((await call(suffix, "POST", { modelConfiguration: { displayName } })).status).toBe(400);
	}
	const unchanged = await (await call("/load", "POST", { pageSize: 1000 })).json();
	expect(unchanged.models).toContainEqual(registeredModel);
	const updated = await call(suffix, "POST", { modelConfiguration: { displayName: "Renamed" } });
	expect(updated.status).toBe(200);
	expect((await updated.json()).registeredModel.configuration).toMatchObject({ displayName: "Renamed", modelBackendConfiguration: { liveDeploymentRid } });
	const load = async () => {
		const res = await call("/load", "POST", { pageSize: 1000 });
		expect(res.status).toBe(200);
		return (await res.json()).models;
	};
	expect(await load()).toContainEqual({ rid: registeredModel.rid, configuration: { ...modelConfiguration, displayName: "Renamed" } });
	const second = await call("/register", "POST", { modelConfiguration: { displayName: "Second" } });
	const secondRid = (await second.json()).registeredModel.rid;
	const firstPage = await (await call("/load", "POST", { pageSize: 1 })).json();
	expect(firstPage.models).toHaveLength(1);
	expect(firstPage.nextPageToken).toBeTruthy();
	const nextPage = await (await call("/load", "POST", { pageSize: 1, pageToken: firstPage.nextPageToken })).json();
	expect(nextPage.models).toHaveLength(1);
	expect([firstPage.models[0].rid, nextPage.models[0].rid]).toContain(secondRid);
	expect((await call(suffix, "DELETE")).status).toBe(204);
	expect((await call(`/registered-models/${secondRid}`, "DELETE")).status).toBe(204);
	expect((await load()).some((item: { rid: string }) => item.rid === registeredModel.rid)).toBe(false);
	expect((await call(suffix, "DELETE")).status).toBe(404);
	expect((await call(suffix, "POST", { modelConfiguration: { displayName: "Absent" } })).status).toBe(404);
});

test("registered model rejects invalid pagination and isolates unknown enrollments", async () => {
	expect((await call("/load", "POST", { pageSize: 0 })).status).toBe(400);
	expect((await call("/load", "POST", { pageToken: 3 })).status).toBe(400);
	expect((await call("/register", "POST", { modelConfiguration: { displayName: " " } })).status).toBe(400);
	expect((await call("/foundry-ml-live/base-model-configuration", "POST", { modelRid: "missing", branch: "other" })).status).toBe(400);
	const other = "/language-model-service/api/registered-model/unknown/enrollment-config";
	expect((await invoke(other, "GET")).status).toBe(404);
	expect((await invoke(other, "PUT", { enabled: true })).status).toBe(404);
});

test.each([
	["GET", "/language-model-service/api/registered-model/{enrollmentRid}/enrollment-config"],
	["PUT", "/language-model-service/api/registered-model/{enrollmentRid}/enrollment-config"],
	["POST", "/language-model-service/api/registered-model/{enrollmentRid}/foundry-ml-live/base-model-configuration"],
	["POST", "/language-model-service/api/registered-model/{enrollmentRid}/load"],
	["POST", "/language-model-service/api/registered-model/{enrollmentRid}/register"],
	["DELETE", "/language-model-service/api/registered-model/{enrollmentRid}/registered-models/{registeredModelRid}"],
	["POST", "/language-model-service/api/registered-model/{enrollmentRid}/registered-models/{registeredModelRid}"],
])("reject unknown enrollment for %s %s", async (method, template) => {
	const path = template.replace("{enrollmentRid}", "unknown").replace("{registeredModelRid}", "missing");
	const response = await invoke(path, method);
	expect(response.status).toBe(404);
	expect((await response.json()).errorCode).toBe("NOT_FOUND");
});

test("registered model enrollment config is mounted through the router", async () => {
	await loadServices();
	const path = `/language-model-service/api/registered-model/${enrollmentRid}/enrollment-config`;
	const url = new URL(path, "http://localhost");
	const config = { allowRegistration: false };
	const put = new Request(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(config) });
	expect((await dispatch(put, url, path))?.status).toBe(204);
	const get = await dispatch(new Request(url), url, path);
	expect(get?.status).toBe(200);
	expect(await get?.json()).toEqual(config);
});
