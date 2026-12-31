import { expect, test } from "bun:test";
import "./setup";
import { pg } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { org, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

await loadServices();

const request = (method: string, suffix: string, data?: unknown) => {
	const path = `/foundry-telemetry-service/api${suffix}`;
	const url = new URL(path, "http://localhost");
	return dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, ...(method === "GET" || method === "DELETE" ? {} : { body: JSON.stringify(data ?? {}) }) }), url, path);
};
const call = async (method: string, path: string, data?: unknown) => {
	const response = await request(method, path, data);
	expect(response?.status).toBe(200);
	return response?.json();
};

test("exports persist updates and scope project lookups", async () => {
	const ts = new Date().toISOString();
	const project = "ri.compass.main.project.export-test";
	resources.push({ rid: project, name: "Exports", type: "compass-project", parent: null, createdBy: fallbackUser.id, createdAt: ts, updatedAt: ts });
	const path = `/storage-config/exports/${org.rid}`;
	const config = { projectRids: [project], typeSpecificExport: { type: "streamExport", streamExport: { streamDatasetRid: "logs", branch: "master" } }, filter: { type: "noFilter" } };
	const created = await call("POST", `/storage-config/exports/${org.rid}/create`, config);
	expect(created.exportId).toBeString();
	expect(await call("GET", path)).toEqual({ exports: [created] });
	const updated = await call("PUT", `/storage-config/exports/${org.rid}/${created.exportId}/update`, { filter: { type: "serviceFilter", services: ["query"] } });
	expect(updated.typeSpecificExport).toEqual(config.typeSpecificExport);
	expect(updated.filter.services).toEqual(["query"]);
	expect((await pg`select config from telemetry_exports where org_rid = ${org.rid} and export_id = ${created.exportId}`)[0].config.filter).toEqual(updated.filter);
	expect(await call("POST", "/storage-config/projects/exports", { projectRids: [project, "unknown"] })).toEqual({ [project]: { exports: [updated] } });
	const otherProject = `${project}-other`;
	resources.push({ rid: otherProject, name: "Other exports", type: "compass-project", parent: null, createdBy: fallbackUser.id, createdAt: ts, updatedAt: ts });
	expect(await call("POST", "/storage-config/projects/exports", { projectRids: [otherProject, project] })).toEqual({ [otherProject]: { exports: [] }, [project]: { exports: [updated] } });
	const denied = await userContext.run({ ...fallbackUser, isAdmin: false }, () => request("POST", `/storage-config/exports/${org.rid}/create`, config));
	expect(denied?.status).toBe(403);
	const deleted = await request("DELETE", `/storage-config/exports/${org.rid}/${created.exportId}`);
	expect(deleted?.status).toBe(204);
	expect(await call("GET", path)).toEqual({ exports: [] });
	expect(await call("POST", "/storage-config/projects/exports", { projectRids: [project] })).toEqual({ [project]: { exports: [] } });
	expect((await request("PUT", `/storage-config/exports/${org.rid}/${created.exportId}/update`, { filter: {} }))?.status).toBe(404);
	expect(await pg`select export_id from telemetry_exports where org_rid = ${org.rid} and export_id = ${created.exportId}`).toHaveLength(0);
});
