import { beforeAll, expect, test } from "bun:test";
import { pg } from "../db";
import { encryptSecret, loadCredentials, rawCredentialRow } from "../lib/credentials";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost/magritte-coordinator/api${path}`);
	const req = new Request(url, { method, body: input === undefined ? undefined : JSON.stringify(input) });
	const response = await dispatch(req, url, url.pathname);
	expect(response).toBeDefined();
	return response as Response;
};

test("source certificates persist encrypted bundles and redact private keys", async () => {
	const sourceId = `source-${crypto.randomUUID()}`;
	const pem = { type: "pem", pem: "public certificate" };
	const client = { privateKey: { type: "pem", pem: "secret-private-key" }, certificates: [pem] };
	expect((await call("PUT", `/source-certificates/source/${sourceId}/server/trust`, pem)).status).toBe(204);
	expect((await call("PUT", `/source-certificates/source/${sourceId}/client/identity`, client)).status).toBe(204);
	await loadCredentials();
	const full = await (await call("GET", `/source-certificates/source/${sourceId}`)).json();
	expect(full.server.trust).toEqual(pem);
	expect(full.client.identity).toEqual(client);
	const redacted = await (await call("GET", `/source-certificates/source/${sourceId}/redacted`)).json();
	expect(redacted).toEqual({ server: { trust: pem }, client: { identity: [pem] } });
	expect(JSON.stringify(redacted)).not.toContain("secret-private-key");
	expect(JSON.stringify(await rawCredentialRow("source-certificates", sourceId))).not.toContain("secret-private-key");
	expect((await call("PUT", `/source-certificates/source/${sourceId}/client/identity`, { privateKey: "invalid", certificates: [pem] })).status).toBe(400);
	expect((await (await call("GET", `/source-certificates/source/${sourceId}`)).json()).client.identity).toEqual(client);
	expect((await call("DELETE", `/source-certificates/source/${sourceId}/client/identity`)).status).toBe(204);
	expect((await (await call("GET", `/source-certificates/source/${sourceId}`)).json()).client).toEqual({});
	expect((await call("DELETE", `/source-certificates/source/${sourceId}/server/trust`)).status).toBe(204);
	expect((await (await call("GET", `/source-certificates/source/${sourceId}`)).json()).server).toEqual({});
	expect(await rawCredentialRow("source-certificates", sourceId)).toBeNull();
	await loadCredentials();
	expect(await (await call("GET", `/source-certificates/source/${sourceId}`)).json()).toEqual({ server: {}, client: {} });
});

test("certificate reads observe persisted replacements without reloading the process cache", async () => {
	const sourceId = `source-${crypto.randomUUID()}`;
	const path = `/source-certificates/source/${sourceId}`;
	await call("PUT", `${path}/server/trust`, { type: "pem", pem: "old" });
	const replacement = { server: { trust: { type: "pem", pem: "persisted replacement" } }, client: {} };
	const encrypted = encryptSecret(replacement);
	await pg`update encrypted_credentials set ciphertext=${encrypted.ciphertext}, iv=${encrypted.iv}, auth_tag=${encrypted.authTag} where scope='source-certificates' and id=${sourceId}`;
	expect(await (await call("GET", path)).json()).toEqual(replacement);
	expect(await (await call("GET", `${path}/redacted`)).json()).toEqual(replacement);
	await call("DELETE", `${path}/server/trust`);
});

test("certificate aliases replace independently and private operations require admin", async () => {
	const sourceId = `source-${crypto.randomUUID()}`;
	const otherId = `source-${crypto.randomUUID()}`;
	const first = { type: "pem", pem: "first certificate" };
	const replacement = { type: "pem", pem: "replacement certificate" };
	await call("PUT", `/source-certificates/source/${sourceId}/server/trust`, first);
	await call("PUT", `/source-certificates/source/${otherId}/server/trust`, first);
	await call("PUT", `/source-certificates/source/${sourceId}/server/trust`, replacement);
	await loadCredentials();
	expect((await (await call("GET", `/source-certificates/source/${sourceId}`)).json()).server.trust).toEqual(replacement);
	const otherAlias = { type: "pem", pem: "second trust certificate" };
	await call("PUT", `/source-certificates/source/${sourceId}/server/other`, otherAlias);
	const redacted = await (await call("GET", `/source-certificates/source/${sourceId}/redacted`)).json();
	expect(redacted.server).toEqual({ trust: replacement, other: otherAlias });
	expect((await (await call("GET", `/source-certificates/source/${otherId}/redacted`)).json()).server.trust).toEqual(first);
	expect((await call("PUT", `/source-certificates/source/${sourceId}/client/invalid`, { certificates: ["not a pem"] })).status).toBe(400);
	await userContext.run({ ...fallbackUser, isAdmin: false }, async () => {
		expect((await call("GET", `/source-certificates/source/${sourceId}`)).status).toBe(403);
		expect((await call("PUT", `/source-certificates/source/${sourceId}/server/trust`, first)).status).toBe(403);
		expect((await call("DELETE", `/source-certificates/source/${sourceId}/server/trust`)).status).toBe(403);
		expect((await call("GET", `/source-certificates/source/${sourceId}/redacted`)).status).toBe(200);
	});
	await call("DELETE", `/source-certificates/source/${sourceId}/server/trust`);
	expect((await (await call("GET", `/source-certificates/source/${sourceId}`)).json()).server).toEqual({ other: otherAlias });
	await call("DELETE", `/source-certificates/source/${sourceId}/server/other`);
	await call("DELETE", `/source-certificates/source/${otherId}/server/trust`);
});
