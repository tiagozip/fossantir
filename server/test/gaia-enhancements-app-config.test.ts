import { expect, test } from "bun:test";
import { readDocuments } from "../lib/app-config-store";
import { gaiaEnhancementsAppConfig } from "../services/gaia-app-config";

const call = async (method: string, path: string, data: unknown = {}) => {
	const url = new URL(path, "http://localhost");
	const response = await gaiaEnhancementsAppConfig.handle({ path: url.pathname, url, method, req: new Request(url, { method }), body: async () => data });
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("gaia enhancements configuration operations use persisted scoped revisions", async () => {
	const id = `ri.appconfig..gaia.enhancements.${crypto.randomUUID()}`;
	const scope = { type: "namespace", namespace: `enhancements-${crypto.randomUUID()}` };
	const intent = { type: "updateDocument", updateDocument: id };
	const first = { drawingTools: { enabled: true }, layers: ["roads"] };
	const second = { drawingTools: { enabled: false }, layers: ["water"] };
	expect((await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-enhancements-config/validate-content", { content: first })).valid).toBe(true);
	expect((await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-enhancements-config/validate-content", { content: [] })).valid).toBe(false);
	expect((await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-enhancements-config/validate", { writePayload: { content: second } })).valid).toBe(true);
	expect((await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-enhancements-config/validate", { writePayload: { content: "invalid" } })).valid).toBe(false);
	const v1 = await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-enhancements-config/write", { scope, intent, writePayload: { content: first, metadata: { message: "first" } } });
	const v2 = await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-enhancements-config/write", { scope, intent, writePayload: { content: second, metadata: { ifLatestVersion: v1.history.version, message: "second" } } });
	expect(v2.history.version).toBe(v1.history.version + 1);
	const stored = await readDocuments();
	expect(stored[`appconfig-gaia-mt-enhancements-config|namespace:${scope.namespace}|${id}`][0].content).toEqual(second);
	expect((await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-enhancements-config/document/load", { scope, documentId: id })).content).toEqual(second);
	expect((await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-enhancements-config/document/load", { scope, documentId: id, version: v1.history.version })).content).toEqual(first);
	expect((await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-enhancements-config/document", { scope })).documents.some((item: { locator: { documentId: string } }) => item.locator.documentId === id)).toBe(true);
	expect((await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-enhancements-config/document/full", { scope })).documents.find((item: { documentId: string }) => item.documentId === id).content).toEqual(second);
	expect((await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-enhancements-config/document/history", { scope, documentId: id })).history.map((item: { history: { version: number } }) => item.history.version).slice(0, 2)).toEqual([v2.history.version, v1.history.version]);
	expect((await call("GET", `/ai-fde/api/application/configs/custom/appconfig-gaia-mt-enhancements-config/document/${id}`)).content).toEqual(second);
	expect((await call("GET", `/ai-fde/api/application/configs/custom/appconfig-gaia-mt-enhancements-config/document/${id}/${v1.history.version}`)).content).toEqual(first);
	expect((await call("GET", `/ai-fde/api/application/configs/custom/appconfig-gaia-mt-enhancements-config/document/${id}/history`)).history[0].history.message).toBe("second");
	expect(await call("GET", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-enhancements-config/type/schema/scope")).toBe("NAMESPACE");
	const schema = await call("GET", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-enhancements-config/type/schema");
	expect(schema.properties.layers.type).toBe("array");
	await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-enhancements-config/reset", { scope, documentId: id });
	expect((await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-enhancements-config/document/load", { scope, documentId: id })).content).toEqual({});
});
