import { expect, test } from "bun:test";
import deployedApps from "../services/deployed-apps";
import { byRid, flush } from "../lib/store";
import { kvGet } from "../db";

const call = async (method: string, path: string, input?: unknown) => {
	const full = path.startsWith("/contour-backend-multiplexer/api/") ? path : `/contour-backend-multiplexer/api${path}`;
	const url = new URL(full, "http://localhost");
	const response = await deployedApps.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => input ?? {} });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("DeployedAppsService POST /deployed-apps creates a discoverable named resource", async () => {
	const displayName = `created-${crypto.randomUUID()}`;
	const response = await call("POST", "/contour-backend-multiplexer/api/deployed-apps", { displayName, parentFolderRid: "ri.compass.main.folder.proj-demo" });
	expect(response.status).toBe(200);
	const { deployedAppRid } = await response.json();
	expect(byRid(deployedAppRid)).toMatchObject({ name: displayName, parent: "ri.compass.main.folder.proj-demo" });
	const fetched = await call("GET", `/deployed-apps/${deployedAppRid}`);
	expect(fetched.status).toBe(200);
	expect((await fetched.json()).rid).toBe(deployedAppRid);
	await flush();
	await Bun.sleep(150);
	const persisted = await kvGet<{ rid: string }[]>("deployed-apps", "apps");
	expect(persisted?.some((app) => app.rid === deployedAppRid)).toBe(true);
	expect((await call("POST", "/deployed-apps", { displayName, parentFolderRid: "ri.compass.main.folder.proj-demo" })).status).toBe(409);
});
