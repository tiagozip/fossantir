import { expect, test } from "bun:test";
import { aiFdeArtifactConfig, appConfigArtifacts } from "../services/gfis";
import { fallbackUser, userContext } from "../lib/current-user";
import type { Service } from "../router";

const id = `ri.appconfig..artifacts.fe-config.${crypto.randomUUID()}`;
const scope = { type: "namespace", namespace: "default" };
const call = async (path: string, method: string, body?: unknown, service: Service = aiFdeArtifactConfig) => {
 const url = new URL(path.startsWith("/artifacts/api/") ? path : `/ai-fde/api${path}`, "http://localhost");
 const response = await service.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => body });
 if (!response) throw new Error(`unhandled ${method} ${path}`);
 return response;
};
const put = (path: string, body: unknown) => call(path, "PUT", body);

test("artifact configuration versions, listing, validation, import and reset", async () => {
 const intent = { type: "updateDocument", updateDocument: id };
 const writePayload = { content: { tags: { urgent: "red" } }, metadata: { message: "first" } };
 expect((await (await put("/application/configs/custom/appconfig-artifacts-fe-config/write", { intent, scope, writePayload })).json()).history.version).toBe(1);
 expect((await (await put("/application/configs/custom/appconfig-artifacts-fe-config/document/load", { documentId: id, scope })).json()).content.tags.urgent).toBe("red");
 expect((await (await put("/application/configs/custom/appconfig-artifacts-fe-config/document", { scope })).json()).documents.find((item: { locator: { documentId: string } }) => item.locator.documentId === id).locator.version).toBe(1);
 expect((await (await put("/application/configs/custom/appconfig-artifacts-fe-config/document/full", { scope })).json()).documents.find((item: { documentId: string }) => item.documentId === id).content.tags.urgent).toBe("red");
 const otherId = `ri.appconfig..artifacts.fe-config.${crypto.randomUUID()}`;
 await put("/application/configs/custom/appconfig-artifacts-fe-config/write", { intent: { updateDocument: otherId }, scope, writePayload: { content: { tags: { other: "green" } } } });
 const paged = await (await call("/application/configs/custom/appconfig-artifacts-fe-config/document/full?pageSize=1", "PUT", { scope })).json();
 expect(paged.documents).toHaveLength(1);
 expect(paged.pagingToken).toBe("1");
 const next = await (await call(`/application/configs/custom/appconfig-artifacts-fe-config/document/full?pageSize=1&pagingToken=${paged.pagingToken}`, "PUT", { scope })).json();
 expect(next.documents[0].documentId).not.toBe(paged.documents[0].documentId);
 expect((await (await put("/application/configs/custom/appconfig-artifacts-fe-config/document/load", { documentId: id, scope: { type: "namespace", namespace: "different" } })).json()).content).toBeUndefined();
 expect((await (await call(`/application/configs/custom/appconfig-artifacts-fe-config/document/${id}`, "GET")).json()).content.tags.urgent).toBe("red");
 expect((await (await call(`/application/configs/custom/appconfig-artifacts-fe-config/document/${id}/1`, "GET")).json()).content.tags.urgent).toBe("red");
 expect((await (await put("/application/configs/custom/appconfig-artifacts-fe-config/validate", { intent, scope, writePayload })).json()).valid).toBe(true);
 expect((await (await put("/application/configs/custom/appconfig-artifacts-fe-config/validate", { intent, scope, writePayload: { content: { tags: 1 } } })).json()).valid).toBe(false);
 expect((await (await put("/application/configs/custom/appconfig-artifacts-fe-config/validate-content", { content: { tags: {} } })).json()).valid).toBe(true);
 expect((await (await put("/application/configs/custom/appconfig-artifacts-fe-config/validate-content", { content: { tags: "invalid" } })).json()).valid).toBe(false);
 expect((await put("/application/configs/custom/appconfig-artifacts-fe-config/write", { intent, scope, writePayload: { content: { tags: "invalid" } } })).status).toBe(400);
 const schema = await (await call("/application/configs/custom/appconfig-artifacts-fe-config/type/schema", "GET")).json();
 expect(schema.properties.tags.type).toBe("object");
 expect(await (await call("/application/configs/custom/appconfig-artifacts-fe-config/type/schema/scope", "GET")).json()).toBe("NAMESPACE");
 expect((await (await put("/application/configs/custom/appconfig-artifacts-fe-config/import-marketplace-payload", { scope, documentId: id, content: { tags: { important: "blue" } } })).json()).history.version).toBe(2);
 const hist = await (await put("/application/configs/custom/appconfig-artifacts-fe-config/document/history", { scope, documentId: id, pageSize: 1 })).json();
 expect(hist.history[0].history.version).toBe(2);
 expect(hist.pagingToken).toBe("2");
 const ghist = await (await call(`/application/configs/custom/appconfig-artifacts-fe-config/document/${id}/history?pageSize=1&startingAfterVersion=2`, "GET")).json();
 expect(ghist.history[0].history.version).toBe(1);
 expect((await (await put("/application/configs/custom/appconfig-artifacts-fe-config/reset", { scope, documentId: id })).json()).history.version).toBe(3);
 expect((await (await put("/application/configs/custom/appconfig-artifacts-fe-config/document/load", { scope, documentId: id })).json()).content).toEqual({});
 expect((await put("/application/configs/custom/appconfig-artifacts-fe-config/write", { intent, scope, writePayload: { content: {}, metadata: { ifLatestVersion: 1 } } })).status).toBe(409);
 expect((await (await call("/artifacts/api/application/configs/custom/appconfig-artifacts-fe-config/document/load", "PUT", { scope, documentId: id }, appConfigArtifacts)).json()).content).toEqual({});
 await userContext.run({ ...fallbackUser, isAdmin: false }, async () => {
  expect((await put("/application/configs/custom/appconfig-artifacts-fe-config/reset", { scope, documentId: id })).status).toBe(403);
  expect((await put("/application/configs/custom/appconfig-artifacts-fe-config/import-marketplace-payload", { scope, content: {} })).status).toBe(403);
 });
});
