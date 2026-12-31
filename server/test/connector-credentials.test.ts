import { expect, test } from "bun:test";
import { rawCredentialRow, getCredential } from "../lib/credentials";
import { userContext, fallbackUser } from "../lib/current-user";
import connectorCredentials from "../services/connector-credentials";

const paths: Record<string, string> = { "/credentials": "/ai-fde/api/connector-credentials/v1/credentials", "/configuration": "/ai-fde/api/connector-credentials/v1/configuration" };
const call = async (path: string, method: string, input: unknown = {}) => {
	const url = new URL(paths[path], "http://localhost");
	const response = await connectorCredentials.handle({ req: new Request(url, { method }), path: url.pathname, url, method, body: async () => input });
	expect(response).toBeDefined();
	return response as Response;
};

test("credentials are encrypted, scoped and removable, and configuration reflects stored credentials", async () => {
	const suffix = crypto.randomUUID();
	const request = { sourceSystemId: `system-${suffix}`, namespaceRid: `namespace-${suffix}`, changes: { updatedSecrets: { "auth.token": "private-token", "auth.key": "second-secret" }, removedSecrets: [] } };
	const id = (alias: string) => JSON.stringify([request.namespaceRid, request.sourceSystemId, alias]);
	const denied = await userContext.run({ ...fallbackUser, isAdmin: false }, () => call("/credentials", "PUT", request));
	expect(denied.status).toBe(403);
	expect((await call("/credentials", "PUT", request)).status).toBe(204);
	expect((await (await call("/configuration", "GET")).json())).toBe(true);
	expect(getCredential("external-system-connector", id("auth.token"))).toBe("private-token");
	const stored = await rawCredentialRow("external-system-connector", id("auth.token"));
	expect(stored?.ciphertext).not.toContain("private-token");
	expect((await call("/credentials", "PUT", { ...request, changes: { updatedSecrets: { "auth.token": "rotated" }, removedSecrets: ["auth.key"] } })).status).toBe(204);
	expect(getCredential("external-system-connector", id("auth.token"))).toBe("rotated");
	expect(getCredential("external-system-connector", id("auth.key"))).toBeUndefined();
	expect((await call("/credentials", "PUT", { ...request, changes: {} })).status).toBe(400);
});
