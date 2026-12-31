import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);
import compass from "../services/compass";

const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost${path.startsWith(compass.prefix) ? path : compass.prefix + path}`);
	const response = await dispatch(new Request(url, {
		method,
		...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
	}), url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("project templates persist, batch read, filter by namespace, update and delete", async () => {
	const definition = { namespaceRid: "ri.compass.main.folder.home", name: "Weather project", variables: [{ id: "city", description: "City" }], newProject: { name: { value: ["Weather ", { variableId: "city" }] } } };
	const created = await (await call("POST", "/compass/api/templates", definition)).json();
	expect(created.rid).toStartWith("ri.compass.main.project-template.");
	const rid = created.rid;
	const batch = await (await call("PUT", "/batch/templates", [rid, "ri.missing"])).json();
	expect(Object.keys(batch)).toEqual([rid]);
	expect(batch[rid].newProject).toEqual(definition.newProject);
	const batchV2 = await (await call("PUT", "/batch/templates/v2", { templateRids: [rid] })).json();
	expect(batchV2.templates[rid].variables).toEqual(definition.variables);
	expect(await (await call("PUT", "/batch/templates/v2", { templateRids: ["ri.missing"] })).json()).toEqual({ templates: {} });
	const list = await (await call("GET", "/templates/namespace/ri.compass.main.folder.home")).json();
	expect(list.find((item: { rid: string }) => item.rid === rid).name).toBe("Weather project");
	const other = await (await call("GET", "/templates/namespace/ri.compass.main.folder.proj-demo")).json();
	expect(other.some((item: { rid: string }) => item.rid === rid)).toBe(false);
	const updated = await (await call("POST", `/templates/${rid}`, { name: "Climate project", rid: "wrong", namespaceRid: "wrong" })).json();
	expect(updated.name).toBe("Climate project");
	expect(await kvGet("compass:project-templates", rid)).toMatchObject({ name: "Climate project", newProject: definition.newProject });
	expect(updated.namespaceRid).toBe(definition.namespaceRid);
	expect(updated.rid).toBe(rid);
	const reread = await (await call("PUT", "/batch/templates/v2", [rid])).json();
	expect(reread.templates[rid].name).toBe("Climate project");
	expect(reread.templates[rid].newProject).toEqual(definition.newProject);
	expect((await call("DELETE", `/templates/${rid}`)).status).toBe(204);
	expect(await kvGet("compass:project-templates", rid)).toBeUndefined();
	expect(await (await call("PUT", "/batch/templates", [rid])).json()).toEqual({});
	const afterDelete = await (await call("GET", `/templates/namespace/${definition.namespaceRid}`)).json();
	expect(afterDelete.some((item: { rid: string }) => item.rid === rid)).toBe(false);
	expect((await call("POST", `/templates/${rid}`, { name: "gone" })).status).toBe(404);
	expect((await call("POST", "/templates", { ...definition, namespaceRid: "ri.missing" })).status).toBe(404);
	expect((await call("PUT", "/batch/templates", { templateRids: [42] })).status).toBe(400);
});
