import { expect, test } from "bun:test";
import { migrate } from "../db";
import { putCredential } from "../lib/credentials";
import { fallbackUser, userContext } from "../lib/current-user";
import { polisSecretsScope } from "../lib/polis-config";
import { org } from "../lib/store";

await migrate();
const { default: admin } = await import("../services/polis-admin");
const { default: fde } = await import("../services/ai-fde");
const request = async (service: typeof admin, path: string, payload: unknown) => {
 const url = new URL(path, "http://localhost");
 const method = "PUT";
 const response = await service.handle({ url, path, method, req: new Request(url, { method }), body: async () => payload });
 if (!response) throw new Error(`unhandled ${path}`);
 return response;
};

test("polis admin exports the organization's current config and separately stored secrets", async () => {
 const documentId = "ri.appconfig..polis.config";
 const scope = { type: "organization", organization: org.rid };
 const written = await request(fde, "/ai-fde/api/application/configs/custom/appconfig-polis-config/write", { scope, intent: { updateDocument: documentId }, writePayload: { content: { gazetteers: [{ name: "atlas" }] }, metadata: {} } });
 expect(written.status).toBe(200);
 const version = (await written.json()).history.version;
 await putCredential(polisSecretsScope(org.rid), "api-key", "test-secret");
 const exported = await request(admin, "/ai-fde/api/admin/appconfig/export", { organization: org.rid });
 const payload = await exported.json();
 expect(payload.payload.content).toEqual({ gazetteers: [{ name: "atlas" }] });
 expect(payload.payload.metadata.locator.version).toBe(version);
 expect(payload.warnings).toEqual([]);
 const secrets = await request(admin, "/ai-fde/api/admin/appconfig/secrets/export", { organization: org.rid, expectedDocumentVersion: version });
 expect((await secrets.json()).secrets).toEqual([{ name: "api-key", value: "test-secret" }]);
 const stale = await request(admin, "/ai-fde/api/admin/appconfig/secrets/export", { organization: org.rid, expectedDocumentVersion: version + 1 });
 expect(stale.status).toBe(409);
 const missing = await request(admin, "/ai-fde/api/admin/appconfig/export", { organization: "different" });
 expect(missing.status).toBe(404);
 const denied = await userContext.run({ ...fallbackUser, isAdmin: false }, () => request(admin, "/ai-fde/api/admin/appconfig/secrets/export", { organization: org.rid, expectedDocumentVersion: version }));
 expect(denied.status).toBe(403);
});
