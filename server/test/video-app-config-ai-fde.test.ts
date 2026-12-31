import { expect, test } from "bun:test";
import aiFde from "../services/ai-fde";

const base = "/ai-fde/api";
const routes: Record<string, string> = {
 "/write": "/application/configs/custom/video-app-config/write",
 "/document": "/application/configs/custom/video-app-config/document",
 "/document/full": "/application/configs/custom/video-app-config/document/full",
 "/document/load": "/application/configs/custom/video-app-config/document/load",
 "/document/history": "/application/configs/custom/video-app-config/document/history",
 "/validate": "/application/configs/custom/video-app-config/validate",
 "/validate-content": "/application/configs/custom/video-app-config/validate-content",
 "/reset": "/application/configs/custom/video-app-config/reset",
 "/import-marketplace-payload": "/application/configs/custom/video-app-config/import-marketplace-payload",
 "/type/schema": "/application/configs/custom/video-app-config/type/schema",
 "/type/schema/scope": "/application/configs/custom/video-app-config/type/schema/scope",
};
const scope = { type: "namespace", namespace: "ri.compass.main.folder.video-test" };
const id = `ri.video..app.${crypto.randomUUID()}`;
const call = async (method: string, path: string, value: unknown = {}) => {
 const url = new URL(`http://localhost${base}${routes[path] ?? path}`);
 const response = await aiFde.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => value });
 if (!response) throw new Error("unhandled");
 return response;
};

test("video config documents are versioned, paged and scoped", async () => {
 const write = (content: unknown, version?: number) => call("PUT", "/write", { scope, intent: { type: "updateDocument", updateDocument: id }, writePayload: { content, metadata: { ifLatestVersion: version } } });
 expect((await (await write({ cameras: ["one"] })).json()).history.version).toBe(1);
 expect((await (await write({ cameras: ["two"] }, 1)).json()).history.version).toBe(2);
 expect((await write({ cameras: [] }, 1)).status).toBe(409);
 expect((await (await call("PUT", "/document/load", { scope, documentId: id })).json()).content).toEqual({ cameras: ["two"] });
 expect((await (await call("GET", `/application/configs/custom/video-app-config/document/${id}`)).json()).content).toEqual({ cameras: ["two"] });
 expect((await (await call("GET", `/application/configs/custom/video-app-config/document/${id}/1`)).json()).content).toEqual({ cameras: ["one"] });
 expect((await (await call("PUT", "/document", { scope })).json()).documents.some((d: { locator: { documentId: string }; documentId: string; content: unknown }) => d.locator.documentId === id)).toBe(true);
 expect((await (await call("PUT", "/document/full", { scope })).json()).documents.find((d: { locator: { documentId: string }; documentId: string; content: unknown }) => d.documentId === id).content).toEqual({ cameras: ["two"] });
 expect((await (await call("PUT", "/document/history", { scope, documentId: id })).json()).history.map((x: { history: { version: number } }) => x.history.version)).toEqual([2, 1]);
 expect((await (await call("GET", `/application/configs/custom/video-app-config/document/${id}/history?pageSize=1`)).json()).history[0].history.version).toBe(2);
 expect((await (await call("PUT", "/document/load", { scope: { type: "namespace", namespace: "other" }, documentId: id })).json()).content).toBeUndefined();
});

test("video config validates, resets, imports and describes its schema", async () => {
 const doc = `ri.video..app.${crypto.randomUUID()}`;
 const body = (extra: Record<string, unknown>) => ({ scope, intent: { type: "createDocument", createDocument: doc }, ...extra });
 const good = await (await call("PUT", "/validate-content", { writePayload: { content: { cameras: ["a", { id: "b" }] } } })).json();
 expect(good).toEqual({ valid: true, errors: [] });
 const bad = await (await call("PUT", "/validate-content", { writePayload: { content: { cameras: [1, "x", true] } } })).json();
 expect(bad.valid).toBe(false);
 expect(bad.errors.map((e: { path: string }) => e.path)).toEqual(["/cameras/0", "/cameras/2"]);
 expect((await (await call("PUT", "/validate", body({ writePayload: { content: { cameras: "no" } } }))).json()).valid).toBe(false);
 expect((await (await call("PUT", "/validate", body({ writePayload: { content: {} } }))).json()).valid).toBe(true);
 expect((await call("PUT", "/write", body({ writePayload: { content: { cameras: 5 } } }))).status).toBe(400);
 expect((await call("PUT", "/reset", body({}))).status).toBe(404);
 await call("PUT", "/write", body({ writePayload: { content: { cameras: ["one"] } } }));
 await call("PUT", "/write", body({ writePayload: { content: { cameras: ["two"] } } }));
 const imported = await (await call("PUT", "/import-marketplace-payload", body({ marketplacePayload: { content: { cameras: ["market"] } } }))).json();
 expect(imported.history.version).toBe(3);
 expect((await (await call("PUT", "/document/load", { scope, documentId: doc })).json()).content).toEqual({ cameras: ["market"] });
 const reset = await (await call("PUT", "/reset", body({ version: 1 }))).json();
 expect(reset.history.version).toBe(4);
 expect((await (await call("GET", `/application/configs/custom/video-app-config/document/${doc}?scope=${encodeURIComponent(JSON.stringify(scope))}`)).json()).content).toEqual({ cameras: ["one"] });
 expect((await (await call("PUT", "/reset", body({}))).json()).history.version).toBe(5);
 expect((await (await call("PUT", "/document/load", { scope, documentId: doc })).json()).content).toEqual({});
 expect(await (await call("GET", "/type/schema/scope")).json()).toBe("NAMESPACE");
 expect((await (await call("GET", "/type/schema")).json()).properties.cameras.type).toBe("array");
});
