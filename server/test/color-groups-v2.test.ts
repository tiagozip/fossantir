import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { resources } from "../lib/store";
import type { Service } from "../router";
import vector, { colorGroupsBridge } from "../services/vector";

const call = async (service: Service, path: string, method: string, input: unknown = {}) => {
	const url = new URL(path, "http://localhost");
	const response = await service.handle({ req: new Request(url, { method }), url, path, method, body: async () => input });
	expect(response).toBeDefined();
	return response as Response;
};

test("color groups persist, sort, update, copy with branches and delete", async () => {
	const folder = `ri.compass.main.folder.${crypto.randomUUID()}`;
	resources.push({ rid: folder, name: "folder", type: "compass-folder", parent: null, createdBy: "admin", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
	const workbook = await (await call(vector, "/vector/api/workbooks", "POST", { name: "colors", parentFolderRid: folder })).json();
	const rid = workbook.workbook.rid;
	const path = `/ai-fde/api/workbooks/${rid}/branches/master/colorGroups`;
	const sortPath = `/ai-fde/api${"/workbooks/{workbookRid}/branches/{branch}/colorGroups-sort".replace("{workbookRid}", rid).replace("{branch}", "master")}`;
	const itemPath = (id: string) => `/ai-fde/api${"/workbooks/{workbookRid}/branches/{branch}/colorGroups/{id}".replace("{workbookRid}", rid).replace("{branch}", "master").replace("{id}", id)}`;
	const create = async (title: string, color: string) => (await (await call(colorGroupsBridge, path, "POST", { title, color })).json()).colorGroup;
	const a = await create("one", "red");
	const b = await create("two", "blue");
	expect(a.id).not.toBe(b.id);
	expect((await (await call(colorGroupsBridge, path, "GET")).json()).colorGroups.map((g: { id: string }) => g.id)).toEqual([a.id, b.id]);
	expect((await call(colorGroupsBridge, sortPath, "POST", { orderedIds: [b.id, a.id] })).status).toBe(204);
	const updated = await (await call(colorGroupsBridge, itemPath(a.id), "POST", { title: "changed", color: "green" })).json();
	expect(updated.colorGroup.title).toBe("changed");
	const stored = await kvGet<{ branches: [string, { colorGroups: { id: string }[] }][] }>("vector-workbook", rid);
	expect(stored?.branches[0][1].colorGroups.map((g: { id: string }) => g.id)).toEqual([b.id, a.id]);
	expect((await call(vector, `/vector/api/workbooks/${rid}/branches`, "POST", { name: "copy", fromBranchName: "master" })).status).toBe(200);
	expect((await call(colorGroupsBridge, itemPath(b.id), "DELETE")).status).toBe(204);
	expect((await (await call(colorGroupsBridge, path, "GET")).json()).colorGroups).toEqual([updated.colorGroup]);
	expect((await (await call(colorGroupsBridge, `/ai-fde/api/workbooks/${rid}/branches/copy/colorGroups`, "GET")).json()).colorGroups).toHaveLength(2);
	expect((await call(colorGroupsBridge, `${path}-sort`, "POST", { orderedIds: ["missing"] })).status).toBe(400);
});
