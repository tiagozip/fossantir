import { expect, test } from "bun:test";
import aiFde from "../services/ai-fde";

const paths = {
	write: "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-searchtemplateconfig/write",
	load: "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-searchtemplateconfig/document/load",
	history: "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-searchtemplateconfig/document/history",
	list: "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-searchtemplateconfig/document",
	full: "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-searchtemplateconfig/document/full",
	import: "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-searchtemplateconfig/import-marketplace-payload",
	reset: "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-searchtemplateconfig/reset",
	schema: "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-searchtemplateconfig/type/schema",
	scope: "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-searchtemplateconfig/type/schema/scope",
	validate: "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-searchtemplateconfig/validate",
	content: "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-searchtemplateconfig/validate-content",
};
const base = paths.list.slice(0, -"/document".length);
const scope = { type: "namespace", namespace: "ri.compass.main.folder.test" };

const call = async (path: string, body: unknown = {}, method = "PUT") => {
	const url = new URL(path.startsWith("/ai-fde/") ? path : `${base}${path}`, "http://localhost");
	const response = await aiFde.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => body,
	});
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("search template documents list, load and retain version history", async () => {
	const documentId = `ri.appconfig..test.${crypto.randomUUID()}`;
	const write = (content: unknown, version?: number) => call(paths.write, {
		scope,
		intent: { type: "updateDocument", updateDocument: documentId },
		writePayload: { content, metadata: version ? { ifLatestVersion: version } : {} },
	});
	expect((await write({ templates: ["roads"] })).history.version).toBe(1);
	expect((await write({ templates: ["water"] }, 1)).history.version).toBe(2);
	const loaded = await call(paths.load, { scope, documentId });
	expect(loaded.content).toEqual({ templates: ["water"] });
	expect((await call(paths.load, { scope, documentId, version: 1 })).content).toEqual({ templates: ["roads"] });
	const history = await call(paths.history, { scope, documentId });
	expect(history.history.map((item: { history: { version: number } }) => item.history.version)).toEqual([2, 1]);
	const listed = await call(paths.list, { scope });
	expect(listed.documents.some((item: { locator: { documentId: string } }) => item.locator.documentId === documentId)).toBe(true);
	const full = await call(paths.full, { scope });
	expect(full.documents.find((item: { documentId: string }) => item.documentId === documentId).content).toEqual({ templates: ["water"] });
	expect((await call(`/ai-fde/api/application/configs/custom/appconfig-gaia-mt-searchtemplateconfig/document/${documentId}`, {}, "GET")).content).toEqual({ templates: ["water"] });
	expect((await call(`/ai-fde/api/application/configs/custom/appconfig-gaia-mt-searchtemplateconfig/document/${documentId}/1`, {}, "GET")).content).toEqual({ templates: ["roads"] });
	expect((await call(`/ai-fde/api/application/configs/custom/appconfig-gaia-mt-searchtemplateconfig/document/${documentId}/history`, {}, "GET")).history).toHaveLength(2);
	const other = await call(paths.list, { scope: { type: "namespace", namespace: "elsewhere" } });
	expect(other.documents.some((item: { locator: { documentId: string } }) => item.locator.documentId === documentId)).toBe(false);
});

test("search template schema, validation, import and reset use stored configuration", async () => {
	const documentId = `ri.appconfig..test.${crypto.randomUUID()}`;
	expect(await call(paths.scope, {}, "GET")).toBe("NAMESPACE");
	expect((await call(paths.schema, {}, "GET")).type).toBe("object");
	expect((await call(paths.validate, { writePayload: { content: { templates: [] } } })).valid).toBe(true);
	expect((await call(paths.validate, { writePayload: { content: [] } })).valid).toBe(false);
	expect((await call(paths.content, { content: { templates: [] } })).valid).toBe(true);
	expect((await call(paths.content, { content: "invalid" })).valid).toBe(false);
	const imported = await call(paths.import, { scope, documentId, payload: { templates: ["imported"] } });
	expect(imported.history.version).toBe(1);
	expect((await call(paths.load, { scope, documentId })).content).toEqual({ templates: ["imported"] });
	const reset = await call(paths.reset, { scope, documentId });
	expect(reset.history.version).toBe(2);
	expect((await call(paths.load, { scope, documentId })).content).toEqual({});
});
