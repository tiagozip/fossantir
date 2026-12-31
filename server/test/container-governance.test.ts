import { beforeAll, expect, test } from "bun:test";
import { pg } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);
const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }), url, url.pathname);
	if (!response) throw new Error(`unhandled ${path}`);
	return response;
};

test("containerized app settings persist per enrollment and drive resource status", async () => {
	const settings = `/artifacts/api/container-governance/containerized-apps/settings?enrollmentRid=${enrollmentRid}`;
	const status = "/artifacts/api/container-governance/containerized-apps/status";
	const rid = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const at = new Date().toISOString();
	resources.push({ rid, name: "apps", type: "compass-folder", parent: null, createdBy: fallbackUser.id, createdAt: at, updatedAt: at });
	await pg`delete from kv where namespace = 'container-governance' and key = ${enrollmentRid}`;
	try {
		expect(await (await call("GET", settings)).json()).toEqual({ isEnabled: false });
		expect((await call("GET", `${status}?compassRid=${rid}`)).status).toBe(200);
		expect(await (await call("GET", `${status}?compassRid=${rid}`)).json()).toEqual({ isEnabled: false });
		const enable = { isEnabled: true, containerScanStalenessConfig: { type: "allowUnscanned", allowUnscanned: {} } };
		const denied = await userContext.run({ ...fallbackUser, isAdmin: false }, () => call("POST", settings, enable));
		expect(denied.status).toBe(403);
		expect((await call("POST", settings, enable)).status).toBe(204);
		expect(await (await call("GET", settings)).json()).toEqual(enable);
		expect(await (await call("GET", `${status}?compassRid=${rid}`)).json()).toEqual(enable);
		const persisted = await pg`select value from kv where namespace = 'container-governance' and key = ${enrollmentRid}`;
		expect(persisted[0].value).toEqual(enable);
		expect((await call("POST", settings, { isEnabled: true, containerScanStalenessConfig: { type: "sometimes" } })).status).toBe(400);
		expect(await (await call("GET", settings)).json()).toEqual(enable);
		expect((await call("POST", settings, { isEnabled: true })).status).toBe(204);
		expect((await (await call("GET", settings)).json()).containerScanStalenessConfig.type).toBe("disallowUnscanned");
		expect((await (await call("GET", `${status}?compassRid=${rid}`)).json()).containerScanStalenessConfig.type).toBe("disallowUnscanned");
		expect((await call("POST", settings, { isEnabled: false })).status).toBe(204);
		expect(await (await call("GET", `${status}?compassRid=${rid}`)).json()).toEqual({ isEnabled: false });
		expect(await (await call("GET", `${status}?compassRid=${rid}`)).json()).toEqual({ isEnabled: false });
		expect((await call("POST", "/artifacts/api/container-governance/containerized-apps/settings?enrollmentRid=ri.other", enable)).status).toBe(404);
		expect(await (await call("GET", settings)).json()).toEqual({ isEnabled: false });
		expect((await call("GET", "/artifacts/api/container-governance/containerized-apps/settings?enrollmentRid=ri.other")).status).toBe(404);
		expect((await call("GET", `${status}?compassRid=ri.compass.main.folder.missing`)).status).toBe(404);
	} finally {
		resources.splice(resources.findIndex((entry) => entry.rid === rid), 1);
		await pg`delete from kv where namespace = 'container-governance' and key = ${enrollmentRid}`;
	}
});
