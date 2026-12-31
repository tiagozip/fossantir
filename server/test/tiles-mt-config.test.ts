import { expect, test } from "bun:test";
import { readDocuments } from "../lib/app-config-store";
import { fallbackUser, userContext } from "../lib/current-user";
import aiFde from "../services/ai-fde";

const call = async (method: string, path: string, input: unknown = {}) => {
	const url = new URL(path, "http://localhost");
	const response = await aiFde.handle({ path: url.pathname, url, method, req: new Request(url, { method }), body: async () => input });
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};
const body = async (method: string, path: string, input: unknown = {}) => {
	const response = await call(method, path, input);
	expect(response.status).toBe(200);
	return response.json();
};

test("tiles app config persists scoped revisions, imports, validates and resets", async () => {
	const id = `ri.appconfig..tiles2.test.${crypto.randomUUID()}`;
	const scope = { type: "namespace", namespace: `tiles-${crypto.randomUUID()}` };
	const first = { sources: [{ id: "offline" }], discoverySources: [], authProfiles: {}, s3Clients: {} };
	const request = { scope, intent: { type: "updateDocument", updateDocument: id }, writePayload: { content: first, metadata: { message: "first" } } };
	const v1 = await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-tiles2-mt-config/write", request);
	const v2 = await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-tiles2-mt-config/write", { ...request, writePayload: { content: { ...first, sources: [] }, metadata: { ifLatestVersion: v1.history.version } } });
	expect(v2.history.version).toBe(v1.history.version + 1);
	const stored = await readDocuments();
	expect(stored[`appconfig-tiles2-mt-config|namespace:${scope.namespace}|${id}`][0].content).toEqual({ ...first, sources: [] });
	expect((await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-tiles2-mt-config/document/load", { scope, documentId: id })).content.sources).toEqual([]);
	expect((await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-tiles2-mt-config/document/load", { scope: { type: "namespace", namespace: "isolated" }, documentId: id })).content).toBeUndefined();
	expect((await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-tiles2-mt-config/document", { scope })).documents.some((doc: { locator: { documentId: string } }) => doc.locator.documentId === id)).toBe(true);
	expect((await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-tiles2-mt-config/document/full", { scope })).documents.find((doc: { documentId: string }) => doc.documentId === id).content.sources).toEqual([]);
	const history = await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-tiles2-mt-config/document/history", { scope, documentId: id, pageSize: 1 });
	expect(history.history[0].history.version).toBe(v2.history.version);
	expect(history.pagingToken).toBe(String(v2.history.version));
	expect((await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-tiles2-mt-config/document/history", { scope, documentId: id, startingAfterVersion: v2.history.version })).history[0].history.message).toBe("first");
	expect((await body("GET", `/ai-fde/api/application/configs/custom/appconfig-tiles2-mt-config/document/${id}`)).content.sources).toEqual([]);
	expect((await body("GET", `/ai-fde/api/application/configs/custom/appconfig-tiles2-mt-config/document/${id}/${v1.history.version}`)).content).toEqual(first);
	expect((await body("GET", `/ai-fde/api/application/configs/custom/appconfig-tiles2-mt-config/document/${id}/history`)).history.map((item: { history: { version: number } }) => item.history.version)).toEqual([v2.history.version, v1.history.version]);
	expect(await body("GET", "/ai-fde/api/application/configs/custom/appconfig-tiles2-mt-config/type/schema/scope")).toBe("NAMESPACE");
	expect((await body("GET", "/ai-fde/api/application/configs/custom/appconfig-tiles2-mt-config/type/schema")).properties.sources.type).toBe("array");
	expect((await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-tiles2-mt-config/validate", request)).valid).toBe(true);
	expect((await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-tiles2-mt-config/validate", { writePayload: { content: { sources: "bad" } } })).valid).toBe(false);
	expect((await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-tiles2-mt-config/validate-content", first)).valid).toBe(true);
	expect((await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-tiles2-mt-config/validate-content", { sources: {} })).valid).toBe(false);
	await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-tiles2-mt-config/import-marketplace-payload", { scope, documentId: id, content: { ...first, imported: true } });
	expect((await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-tiles2-mt-config/document/load", { scope, documentId: id })).content.imported).toBe(true);
	await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-tiles2-mt-config/reset", { scope, documentId: id });
	expect((await body("PUT", "/ai-fde/api/application/configs/custom/appconfig-tiles2-mt-config/document/load", { scope, documentId: id })).content).toEqual({});
	expect((await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-tiles2-mt-config/write", { ...request, writePayload: { content: first, metadata: { ifLatestVersion: v1.history.version } } })).status).toBe(409);
	const denied = await userContext.run({ ...fallbackUser, isAdmin: false }, () => call("PUT", "/ai-fde/api/application/configs/custom/appconfig-tiles2-mt-config/write", request));
	expect(denied.status).toBe(403);
});
