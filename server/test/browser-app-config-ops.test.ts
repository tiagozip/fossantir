import { beforeAll, expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const base = "/ai-fde/api/application/configs/custom/browser-app-config";
const routes: Record<string, string> = {
	"/document": "/application/configs/custom/browser-app-config/document",
	"/document/full": "/application/configs/custom/browser-app-config/document/full",
	"/document/load": "/application/configs/custom/browser-app-config/document/load",
	"/document/history": "/application/configs/custom/browser-app-config/document/history",
	"/write": "/application/configs/custom/browser-app-config/write",
	"/validate": "/application/configs/custom/browser-app-config/validate",
	"/validate-content": "/application/configs/custom/browser-app-config/validate-content",
	"/import-marketplace-payload": "/application/configs/custom/browser-app-config/import-marketplace-payload",
	"/reset": "/application/configs/custom/browser-app-config/reset",
	"/type/schema": "/application/configs/custom/browser-app-config/type/schema",
	"/type/schema/scope": "/application/configs/custom/browser-app-config/type/schema/scope",
};
const scope = { type: "namespace", namespace: `browser-${crypto.randomUUID()}` };
const id = `browser-${crypto.randomUUID()}`;
const send = async (method: string, path: string, body?: unknown) => {
	const route = routes[path] ?? path;
	const url = new URL(route.startsWith("/application/") ? `http://localhost/ai-fde/api${route}` : `http://localhost${base}${route}`);
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	}), url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};
const call = async (method: string, path: string, body?: unknown) => {
	const response = await send(method, path, body);
	expect(response.status).toBe(200);
	return response.json();
};
const write = (content: unknown, ifLatestVersion?: number) => send("PUT", "/write", {
	scope, intent: { updateDocument: id }, writePayload: { content, metadata: { ifLatestVersion } },
});

test("browser config persists scoped documents, revisions, listings and history", async () => {
	expect((await (await write({ home: "first" })).json()).history.version).toBe(1);
	expect((await (await write({ home: "second" }, 1)).json()).history.version).toBe(2);
	expect((await write({ home: "stale" }, 1)).status).toBe(409);
	expect((await call("PUT", "/document/load", { scope, documentId: id })).content).toEqual({ home: "second" });
	expect((await call("PUT", "/document/load", { scope: { type: "namespace", namespace: "elsewhere" }, documentId: id })).content).toBeUndefined();
	const docs = await call("PUT", "/document", { scope });
	expect(docs.documents.find((d: { locator: { documentId: string } }) => d.locator.documentId === id).locator.version).toBe(2);
	const full = await call("PUT", "/document/full", { scope });
	expect(full.documents.find((d: { documentId: string }) => d.documentId === id).content).toEqual({ home: "second" });
	expect((await call("GET", `/application/configs/custom/browser-app-config/document/${id}`)).content).toEqual({ home: "second" });
	expect((await call("GET", `/application/configs/custom/browser-app-config/document/${id}/1`)).content).toEqual({ home: "first" });
	const paged = await call("PUT", "/document/history", { scope, documentId: id, pageSize: 1 });
	expect(paged.history[0].history.version).toBe(2);
	expect(paged.pagingToken).toBe("2");
	expect((await call("PUT", "/document/history", { scope, documentId: id, startingAfterVersion: 2 })).history[0].history.version).toBe(1);
	expect((await call("GET", `/application/configs/custom/browser-app-config/document/${id}/history?pageSize=1`)).history[0].history.version).toBe(2);
});

test("browser config schema, validation, import and reset operate on content", async () => {
	expect(await call("GET", "/type/schema/scope")).toBe("NAMESPACE");
	expect((await call("GET", "/type/schema")).properties.browserConfigV1.type).toBe("object");
	expect((await call("PUT", "/validate", { content: { browserConfigV1: {}, type: "browserConfigV1" } })).valid).toBe(true);
	expect((await call("PUT", "/validate", { content: { browserConfigV1: [] } })).valid).toBe(false);
	expect((await call("PUT", "/validate-content", { content: { browserConfigV1: {} } })).valid).toBe(true);
	expect((await call("PUT", "/validate-content", { content: { browserConfigV1: [] } })).valid).toBe(false);
	const imported = await call("PUT", "/import-marketplace-payload", { scope, documentId: id, payload: { home: "imported" } });
	expect(imported.history.version).toBe(3);
	expect((await call("PUT", "/document/load", { scope, documentId: id })).content).toEqual({ home: "imported" });
	const reset = await call("PUT", "/reset", { scope, documentId: id });
	expect(reset.history.version).toBe(4);
	expect((await call("PUT", "/document/load", { scope, documentId: id })).content).toEqual({});
	await userContext.run({ ...fallbackUser, isAdmin: false }, async () => {
		expect((await write({ home: "forbidden" })).status).toBe(403);
	});
});
