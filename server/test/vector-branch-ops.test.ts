import { expect, test } from "bun:test";
import { kvGet, migrate } from "../db";
import type { Ctx } from "../router";

await migrate();
const vector = (await import("../services/vector")).default;
const call = async (method: string, path: string, body?: unknown) => {
 const url = new URL(`http://localhost/vector/api${path}`);
 const response = await vector.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => body } as Ctx);
 if (!response) throw new Error(`unhandled ${method} ${path}`);
 return response;
};

test("python 2 code migration creates a branch and exposes its recorded result", async () => {
 const created = await (await call("POST", "/workbooks", {name: "migration", parentFolderRid: "ri.compass.main.folder.0"})).json();
 const base = `/workbooks/${created.workbook.rid}/branches/master`;
 const node = await (await call("POST", `${base}/logicNodes`, {spec: {type: "code", code: {language: "PYTHON", code: "print 'hello'"}}, inputs: []})).json();
 const result = await (await call("POST", `/workbooks/${created.workbook.rid}/branches/master/python3CodeMigration`)).json();
 expect(result.type).toBe("success");
 expect((await (await call("POST", `/workbooks/${created.workbook.rid}/branches/master/pollPython3CodeMigration`, {requestId: result.requestId})).json()).success).toEqual(result.success);
 const migratedBase = `/workbooks/${created.workbook.rid}/branches/${result.success.python3Branch}`;
 const migrated = await (await call("GET", `${migratedBase}/logicNodes/${node.logicNode.id}/getCode`)).json();
 expect(migrated.code).toBe("print('hello')\n");
 const original = await (await call("GET", `${base}/logicNodes/${node.logicNode.id}/getCode`)).json();
 expect(original.code).toBe("print 'hello'");
});

test("branch settings persist and a created branch can be removed", async () => {
 const created = await (await call("POST", "/workbooks", {name: "branch", parentFolderRid: "ri.compass.main.folder.0"})).json();
 const base = `/workbooks/${created.workbook.rid}/branches/master`;
 for (const [path, body] of [
  [`/workbooks/${created.workbook.rid}/branches/master/globalCode`, {language: "PYTHON", code: "x=1"}],
  [`/workbooks/${created.workbook.rid}/branches/master/openLocation`, {openLocation: {left: 2, top: 3, scale: 2}}],
  [`/workbooks/${created.workbook.rid}/branches/master/workbookInputs`, {workbookInputs: [{name: "x"}]}],
  [`/workbooks/${created.workbook.rid}/branches/master/protectionSettings`, {isProtected: true}],
  [`/workbooks/${created.workbook.rid}/branches/master/enableOptionalPersistence`, true],
  [`/workbooks/${created.workbook.rid}/branches/master/toggleCondaDocker`, true],
 ] as const) expect((await call("POST", path, body)).status).toBe(204);
 const detail = (await (await call("GET", base)).json()).decoratedBranchDetail.detail;
 expect(detail).toMatchObject({globalCodePerLanguage: {PYTHON: "x=1"}, openLocation: {left: 2, top: 3, scale: 2}, workbookInputs: [{name: "x"}], protectionSettings: {isProtected: true}, enableOptionalPersistence: true, toggleCondaDocker: true});
 const stored = await kvGet<{ branches: [string, { settings: unknown; protectionSettings: unknown }][] }>("vector-workbook", created.workbook.rid);
 expect(stored?.branches[0][1].settings).toMatchObject({globalCodePerLanguage: {PYTHON: "x=1"}, workbookInputs: [{name: "x"}], enableOptionalPersistence: true, toggleCondaDocker: true});
 expect(stored?.branches[0][1].protectionSettings).toEqual({isProtected: true});
 const branches = `/workbooks/${created.workbook.rid}/branches`;
 expect((await call("POST", branches, {name: "other"})).status).toBe(200);
 expect((await call("DELETE", `${branches}/other`)).status).toBe(204);
 expect((await call("GET", `${branches}/other`)).status).toBe(404);
});
