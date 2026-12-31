import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
import { kvGet } from "../db";
import { me, resources } from "../lib/store";
import imports from "../services/import-resource-requests";

const call = async (path: string, method = "POST", data?: unknown) => {
	const url = new URL(`http://localhost/compass/api${path}`);
	const response = await imports.handle({ path: url.pathname, url, method, req: new Request(url), body: async () => data });
	if (!response) throw new Error(`Unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

beforeAll(async () => { await loadServices(); });

test("project import requests use persisted approvals and support retrieval and revision", async () => {
	const id = crypto.randomUUID();
	const project = `ri.compass.main.folder.${id}`;
	const source = `ri.foundry.main.dataset.${id}`;
	const stamp = new Date().toISOString();
	resources.push({ rid: project, name: id, type: "compass-project", parent: null, createdBy: me.id, createdAt: stamp, updatedAt: stamp });
	resources.push({ rid: source, name: id, type: "dataset", parent: null, createdBy: me.id, createdAt: stamp, updatedAt: stamp });
	try {
		const first = await call(`/projects/${project}/import-resource`, "POST", { title: "Import", resourcesToImport: [source] });
		const second = await call(`/projects/${project}/import-resource/v2`, "POST", { title: "Import V2", description: "needed", resourcesToImport: [source], invokeWhenReady: true });
		expect(first.rid).not.toBe(second.rid);
		expect(first.resourcesToImport).toEqual([source]);
		const path = `/projects/import-resource-requests/${second.rid}`;
		expect(await call(path, "GET")).toEqual(second);
		const url = new URL(`http://localhost/compass/api${path}`);
		const routed = await dispatch(new Request(url), url, url.pathname);
		expect(routed?.status).toBe(200);
		expect((await routed?.json()).rid).toBe(second.rid);
		const revised = await call(path, "PUT", { title: "Updated", description: "clarified" });
		expect(revised.title).toBe("Updated");
		expect(revised.description).toBe("clarified");
		expect((await call(path, "GET")).title).toBe("Updated");
		const tasks = await kvGet<Record<string, { request: { resourcesToImport: string[] }; title: string }>>("approvals", "tasks");
		expect(tasks?.[second.rid].title).toBe("Updated");
		expect(tasks?.[second.rid].request.resourcesToImport).toEqual([source]);
	} finally {
		resources.splice(resources.findIndex(resource => resource.rid === project), 2);
	}
});
