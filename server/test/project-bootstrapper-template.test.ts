import { expect, test } from "bun:test";
import { pg } from "../db";
import { byRid } from "../lib/store";
import { homeNamespaceRid } from "../lib/value-types";
import { dispatch, loadServices } from "../router";

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: input === undefined ? undefined : JSON.stringify(input) }), url, url.pathname);
	if (!response) throw new Error("missing response");
	return response;
};

test("ProjectBootstrapperTemplateService reads a persisted template and creates real projects", async () => {
	await loadServices();
	const rid = "ri.compass.main.project-template.blank";
	const read = await call("GET", `/templates/${rid}`);
	expect(read.status).toBe(200);
	expect((await read.json()).templateRid).toBe(rid);
	const namespaces = await call("POST", "/templates/namespaces", { namespaceRids: [homeNamespaceRid, "missing"] });
	expect(namespaces.status).toBe(200);
	expect(await namespaces.json()).toEqual([homeNamespaceRid]);
	for (const path of [`/templates/${rid}/execute`, `/v2/templates/${rid}/execute`]) {
		const name = `bootstrap-${crypto.randomUUID()}`;
		const input = { namespaceRid: homeNamespaceRid, arguments: { project_name: { type: "baseValue", baseValue: { type: "string", string: name } } } };
		const response = await call("POST", path, input);
		expect(response.status).toBe(200);
		const created = (await response.json()).resultTree.createdResources[0];
		expect(byRid(created)?.name).toBe(name);
		const [stored] = await pg`select name, type from resources where rid = ${created}`;
		expect(stored).toMatchObject({ name, type: "compass-project" });
		expect((await call("POST", path, input)).status).toBe(409);
	}
	expect((await call("GET", "/templates/missing")).status).toBe(404);
	expect((await call("POST", `/templates/${rid}/execute`, { arguments: {} })).status).toBe(400);
});
