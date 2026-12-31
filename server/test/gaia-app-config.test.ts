import { expect, test } from "bun:test";
import { readDocuments } from "../lib/app-config-store";
import { gaiaAppConfig } from "../services/gaia-app-config";

const call = async (method: string, path: string, data: unknown = {}) => {
	const url = new URL(path, "http://localhost");
	const response = await gaiaAppConfig.handle({ path: url.pathname, url, method, req: new Request(url, { method }), body: async () => data });
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};
const body = async (method: string, path: string, data: unknown = {}) => {
	const response = await call(method, path, data);
	expect(response.status).toBe(200);
	return response.json();
};

test("gaia configuration persists revisions, validates, imports and resets", async () => {
	const id = `ri.appconfig..gaia.test.${crypto.randomUUID()}`;
	const scope = { type: "namespace", namespace: `gaia-${crypto.randomUUID()}` };
	const intent = { type: "updateDocument", updateDocument: id };
	const first = { initialMapLocation: { lat: 20, lng: 10, zoom: 4 } };
	const second = { initialMapLocation: { lat: 25, lng: 12, zoom: 7 }, mapControls: { mapPanningSpeed: 2 } };
	expect((await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-config/validate-content", { content: first })).valid).toBe(true);
	expect((await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-config/validate-content", { content: { initialMapLocation: { lat: 100 } } })).valid).toBe(false);
	expect((await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-config/validate", { writePayload: { content: second } })).valid).toBe(true);
	expect((await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-config/validate", { writePayload: { content: [] } })).valid).toBe(false);
	const v1 = await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-config/write", { scope, intent, writePayload: { content: first, metadata: { message: "first" } } });
	const v2 = await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-config/write", { scope, intent, writePayload: { content: second, metadata: { ifLatestVersion: v1.history.version } } });
	expect(v2.history.version).toBe(v1.history.version + 1);
	const stored = await readDocuments();
	expect(stored[`appconfig-gaia-mt-config|namespace:${scope.namespace}|${id}`][0].content).toEqual(second);
	expect((await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-config/document/load", { scope, documentId: id })).content).toEqual(second);
	expect((await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-config/document/load", { scope, documentId: id, version: v1.history.version })).content).toEqual(first);
	expect((await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-config/document", { scope })).documents.some((doc: { locator: { documentId: string } }) => doc.locator.documentId === id)).toBe(true);
	expect((await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-config/document/full", { scope })).documents.find((doc: { documentId: string }) => doc.documentId === id).content).toEqual(second);
	expect((await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-config/document/history", { scope, documentId: id })).history.slice(0, 2).map((item: { history: { version: number } }) => item.history.version)).toEqual([v2.history.version, v1.history.version]);
	expect((await body("GET", `/ai-fde/api/application/configs/custom/appconfig-gaia-mt-config/document/${id}`)).content).toEqual(second);
	expect((await body("GET", `/ai-fde/api/application/configs/custom/appconfig-gaia-mt-config/document/${id}/${v1.history.version}`)).content).toEqual(first);
	expect((await body("GET", `/ai-fde/api/application/configs/custom/appconfig-gaia-mt-config/document/${id}/history`)).history[0].history.version).toBe(v2.history.version);
	expect(await body("GET", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-config/type/schema/scope")).toBe("NAMESPACE");
	expect((await body("GET", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-config/type/schema")).properties.initialMapLocation.type).toBe("object");
	await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-config/import-marketplace-payload", { scope, documentId: id, content: { imported: true } });
	expect((await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-config/document/load", { scope, documentId: id })).content).toEqual({ imported: true });
	await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-config/reset", { scope, documentId: id });
	expect((await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-config/document/load", { scope, documentId: id })).content).toEqual({});
	expect((await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-config/write", { scope, intent, writePayload: { content: { initialMapLocation: { zoom: 50 } } } })).status).toBe(400);
	expect((await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-gaia-mt-config/write", { scope, intent, writePayload: { content: first, metadata: { ifLatestVersion: v1.history.version } } })).status).toBe(409);
});
