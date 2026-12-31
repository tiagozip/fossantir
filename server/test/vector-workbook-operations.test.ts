import { expect, test } from "bun:test";
import service from "../services/vector";

const base = "/vector/api";
const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost${base}${path}`);
	const response = await service.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => input });
	if (!response) throw new Error(`${method} ${path} unhandled`);
	return response;
};

test("workbook folder and layout settings survive write and read", async () => {
	const created = await (await call("POST", "/workbooks", { name: "settings test", parentFolderRid: "ri.compass.main.folder.proj-demo" })).json();
	const rid = created.workbook.rid;
	const initial = await (await call("GET", `/workbooks/${rid}`)).json();
	expect(initial.workbook.name).toBe("settings test");
	expect(initial.workbook.useProjectScope).toBe(false);
	expect(await (await call("GET", `/workbooks/${rid}/canEnableOptionalPersistence`)).json()).toBe(false);
	const folder = "ri.compass.main.folder.0";
	expect((await call("POST", `/workbooks/${rid}/outputFolder`, { folderRid: folder })).status).toBe(204);
	expect((await call("POST", `/workbooks/${rid}/comparisonParentFolder`, { folderRid: folder })).status).toBe(204);
	expect((await call("POST", `/workbooks/${rid}/pathAutoLayout`, { shouldAutoLayout: true })).status).toBe(204);
	const scoped = await call("POST", `/workbooks/${rid}/enableProjectScope`, {});
	expect(scoped.status).toBe(200);
	expect((await scoped.json()).enabled).toBe(true);
	expect(await (await call("GET", `/workbooks/${rid}/canEnableOptionalPersistence`)).json()).toBe(true);
	const updated = (await (await call("GET", `/workbooks/${rid}`)).json()).workbook;
	expect(updated.outputFolderRid).toBe(folder);
	expect(updated.comparisonParentFolderRid).toBe(folder);
	expect(updated.shouldAutoLayout).toBe(true);
	expect(updated.useProjectScope).toBe(true);
	expect((await (await call("GET", `/workbooks/${rid}/projectScopeMigrationStatus`)).json()).status).toBe("ALREADY_MIGRATED");
	expect((await call("POST", `/workbooks/${rid}/pathAutoLayout`, { shouldAutoLayout: false })).status).toBe(204);
	expect((await (await call("GET", `/workbooks/${rid}`)).json()).workbook.shouldAutoLayout).toBe(false);
});
