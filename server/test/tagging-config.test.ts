import { expect, test } from "bun:test";
import "./setup";
import { kvGet, kvSet } from "../db";
import { org } from "../lib/store";
import { aiFdeTaggingConfig } from "../services/gfis";
import { dispatch, loadServices } from "../router";

await loadServices();

const scope = { type: "organization", organization: org.rid };
const documentId = `tagging-${crypto.randomUUID()}`;
const call = async (path: string, method: string, input: unknown = {}) => {
 const url = new URL(`/ai-fde/api${path}`, "http://localhost");
 const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, ...(method === "GET" ? {} : { body: JSON.stringify(input) }) }), url, url.pathname);
 expect(response).toBeDefined();
 expect(response?.status).toBe(200);
 return response?.json();
};

test("tagging configuration revisions, paging, validation, schema and reset", async () => {
 const first = await call("/application/configs/custom/gotham-tagging-config/write", "PUT", { scope, intent: { createDocument: documentId }, writePayload: { content: { tags: ["urgent"] } } });
 expect(first.history.version).toBe(1);
 const second = await call("/application/configs/custom/gotham-tagging-config/write", "PUT", { scope, intent: { updateDocument: documentId }, writePayload: { content: { tags: ["review"], enabled: true }, metadata: { ifLatestVersion: 1 } } });
 expect(second.history.version).toBe(2);
 const conflictUrl = new URL("/ai-fde/api/application/configs/custom/gotham-tagging-config/write", "http://localhost");
 const conflict = await aiFdeTaggingConfig.handle({ path: conflictUrl.pathname, url: conflictUrl, method: "PUT", req: new Request(conflictUrl, { method: "PUT" }), body: async () => ({ scope, intent: { updateDocument: documentId }, writePayload: { content: { tags: ["stale"] }, metadata: { ifLatestVersion: 1 } } }) });
 expect(conflict?.status).toBe(409);
 expect((await call(`/application/configs/custom/gotham-tagging-config/document/${documentId}`, "GET")).content.tags).toEqual(["review"]);
 expect((await call(`/application/configs/custom/gotham-tagging-config/document/${documentId}/1`, "GET")).content.tags).toEqual(["urgent"]);
 expect((await call(`/application/configs/custom/gotham-tagging-config/document/${documentId}/history?pageSize=1`, "GET")).history[0].history.version).toBe(2);
 expect((await call("/application/configs/custom/gotham-tagging-config/document/history", "PUT", { scope, documentId, startingAfterVersion: 2 })).history[0].history.version).toBe(1);
 expect((await call("/application/configs/custom/gotham-tagging-config/document/load", "PUT", { scope, documentId })).metadata.locator.version).toBe(2);
 const listed = await call("/application/configs/custom/gotham-tagging-config/document", "PUT", { scope });
 expect(listed.documents.some((item: { locator: { documentId: string } }) => item.locator.documentId === documentId)).toBe(true);
 const full = await call("/application/configs/custom/gotham-tagging-config/document/full", "PUT", { scope });
 expect(full.documents.find((item: { documentId: string }) => item.documentId === documentId).content.enabled).toBe(true);
 expect((await call("/application/configs/custom/gotham-tagging-config/validate", "PUT", { content: "bad" })).errors).toHaveLength(1);
 expect((await call("/application/configs/custom/gotham-tagging-config/validate", "PUT", { content: { tags: [] } })).valid).toBe(true);
 expect((await call("/application/configs/custom/gotham-tagging-config/validate-content", "PUT", { tags: [] })).valid).toBe(true);
 expect((await call("/application/configs/custom/gotham-tagging-config/validate-content", "PUT", [1])).valid).toBe(false);
 await call("/application/configs/custom/gotham-tagging-config/import-marketplace-payload", "PUT", { scope, documentId, payload: { tags: ["imported"] } });
 expect((await call(`/application/configs/custom/gotham-tagging-config/document/${documentId}`, "GET")).content.tags).toEqual(["imported"]);
 const stored = await kvGet<Record<string, unknown>>("app-config", "documents");
 expect(Object.keys(stored ?? {}).some((key) => key.endsWith(`|${documentId}`))).toBe(true);
 expect((await call("/application/configs/custom/gotham-tagging-config/type/schema", "GET")).properties.tags.type).toBe("array");
 await kvSet("app-config", "types", { "gotham-tagging-config": { scope: "ORGANIZATION" } });
 expect(await call("/application/configs/custom/gotham-tagging-config/type/schema/scope", "GET")).toBe("ORGANIZATION");
 await call("/application/configs/custom/gotham-tagging-config/reset", "PUT", { scope, documentId });
 expect((await call(`/application/configs/custom/gotham-tagging-config/document/${documentId}`, "GET")).content).toEqual({});
 expect((await call(`/application/configs/custom/gotham-tagging-config/document/${documentId}/history`, "GET")).history).toHaveLength(4);
});
