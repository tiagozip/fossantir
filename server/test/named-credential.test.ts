import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { rawCredentialRow, readCredential } from "../lib/credentials";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (method: string, path: string, data?: unknown, key?: string) => {
	const url = new URL(path, "http://localhost");
	if (!path.startsWith("/magritte-coordinator/api/")) {
		url.pathname = `/magritte-coordinator/api${path}`;
	}
	const response = await dispatch(new Request(url, {
		method,
		headers: key ? { "x-one-time-access-key": key } : undefined,
		body: data === undefined ? undefined : JSON.stringify(data),
	}), url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const read = async (...args: Parameters<typeof call>) => {
	const response = await call(...args);
	expect(response.ok).toBe(true);
	return response.json();
};

test("named credentials replace, patch, redact, and delete secrets", async () => {
	const parentRid = `ri.magritte.main.source.${crypto.randomUUID()}`;
	const list = `/named-credentials/${parentRid}/list`;
	expect(await read("GET", list)).toEqual({ values: [] });
	const credentialId = await read("POST", "/magritte-coordinator/api/named-credentials", { name: "original", parentRid, credential: { secrets: { original: "fixture" } } });
	const created = await read("GET", `/named-credentials/${credentialId}/info`);
	expect(created).toMatchObject({ name: "original", parentRid, secretNames: ["original"] });
	expect(created).not.toHaveProperty("secrets");
	expect(await read("GET", list)).toEqual({ values: [created] });
	expect(await rawCredentialRow("magritte-credential", credentialId)).not.toBeNull();
	const stored = await kvGet<{ credentialId: string; secrets: unknown }[]>("magritte-coordinator", "credentials");
	expect(stored?.find((item) => item.credentialId === credentialId)?.secrets).toEqual({});
	const base = `/named-credentials/${credentialId}`;
	const replaced = await read("POST", base, { credential: { secrets: { token: "a", spare: "b" } } });
	expect(replaced.secretNames).toEqual(["token", "spare"]);
	expect(await readCredential("magritte-credential", credentialId)).toEqual({ token: "a", spare: "b" });
	const updated = await read("POST", `/named-credentials/update/${credentialId}`, {
		name: "patched", credential: { secrets: { token: "c" } }, secretsToRemove: ["spare"],
	});
	expect(updated).toMatchObject({ name: "patched", secretNames: ["token"] });
	expect(await readCredential("magritte-credential", credentialId)).toEqual({ token: "c" });
	const info = await read("GET", `${base}/info`);
	expect(info).toEqual(updated);
	expect(info).not.toHaveProperty("secrets");
	expect(await read("PUT", "/named-credentials/batch", [credentialId, "unknown"])).toEqual({ [credentialId]: info });
	const plaintext = await call("GET", `${base}/plaintext`);
	expect(plaintext.headers.get("cache-control")).toBe("no-store");
	expect(await plaintext.json()).toEqual({ secrets: { token: "c" } });
	expect((await call("POST", base, { credential: { secrets: "invalid" } })).status).toBe(400);
	expect((await call("POST", `/named-credentials/update/${credentialId}`, { secretsToRemove: "invalid" })).status).toBe(400);
	expect(await read("GET", list)).toEqual({ values: [updated] });
	await userContext.run({ ...fallbackUser, id: "another-user", isAdmin: false }, async () => {
		expect(await read("GET", list)).toEqual({ values: [] });
		expect((await call("DELETE", base)).status).toBe(404);
		expect((await call("POST", base, { credential: { secrets: { token: "unauthorized" } } })).status).toBe(404);
		expect((await call("POST", `/named-credentials/update/${credentialId}`, { name: "unauthorized" })).status).toBe(404);
	});
	expect(await read("GET", `${base}/plaintext`)).toEqual({ secrets: { token: "c" } });
	expect(await read("GET", `${base}/info`)).toEqual(updated);
	await read("DELETE", base);
	expect(await rawCredentialRow("magritte-credential", credentialId)).toBeNull();
	expect(await read("GET", list)).toEqual({ values: [] });
	expect((await call("GET", `${base}/plaintext`)).status).toBe(404);
});

test("temporary credentials promote with metadata, plaintext, or an expiring one-use key", async () => {
	const temporary = () => read("POST", "/named-credentials/temporary", { credential: { secrets: { token: "fixture" } } });
	const first = await temporary();
	expect(await read("POST", `/named-credentials/temporary/${first}/make-permanent`, { parentRid: "test-parent" })).toMatchObject({ temporary: false, parentRid: "test-parent" });
	const second = await temporary();
	await userContext.run({ ...fallbackUser, id: "another-user", isAdmin: false }, async () => {
		for (const path of ["/named-credentials/temporary/make-permanent-plaintext", "/named-credentials/temporary/generate-one-time-access-key"]) {
			expect((await call("POST", path, { credentialId: second })).status).toBe(404);
		}
	});
	expect(await read("GET", `/named-credentials/${second}/info`)).toMatchObject({ temporary: true });
	const promotion = await call("POST", "/named-credentials/temporary/make-permanent-plaintext", { credentialId: second });
	expect(promotion.ok).toBe(true);
	expect(promotion.headers.get("cache-control")).toBe("no-store");
	expect(await promotion.json()).toEqual({ secrets: { token: "fixture" } });
	expect(await read("GET", `/named-credentials/${second}/info`)).toMatchObject({ temporary: false });
	const third = await temporary();
	const path = `/named-credentials/${third}/plaintext`;
	const grant = await call("POST", "/named-credentials/temporary/generate-one-time-access-key", { credentialId: third });
	expect(grant.ok).toBe(true);
	expect(grant.headers.get("cache-control")).toBe("no-store");
	const { credentialId, oneTimeAccessKey } = await grant.json();
	expect(credentialId).toBe(third);
	const rows = await kvGet<{ credentialId: string; accessGrant?: { digest: string } }[]>("magritte-coordinator", "credentials");
	expect(rows?.find((item) => item.credentialId === third)?.accessGrant?.digest).toBeDefined();
	expect(JSON.stringify(rows)).not.toContain(oneTimeAccessKey);
	await userContext.run({ ...fallbackUser, id: "another-user", isAdmin: false }, async () => {
		expect((await call("GET", path)).status).toBe(404);
		expect((await call("GET", path, undefined, "wrong-key")).status).toBe(404);
		expect(await read("GET", path, undefined, oneTimeAccessKey)).toEqual({ secrets: { token: "fixture" } });
		expect((await call("GET", path, undefined, oneTimeAccessKey)).status).toBe(404);
	});
	expect((await call("POST", "/named-credentials/temporary/generate-one-time-access-key", { credentialId: third })).status).toBe(400);
	const fourth = await temporary();
	const rotatedPath = `/named-credentials/${fourth}/plaintext`;
	const { oneTimeAccessKey: rotatedKey } = await read("POST", "/named-credentials/temporary/generate-one-time-access-key", { credentialId: fourth });
	await read("POST", `/named-credentials/update/${fourth}`, { credential: { secrets: { token: "rotated" } } });
	await userContext.run({ ...fallbackUser, id: "another-user", isAdmin: false }, async () => {
		expect((await call("GET", rotatedPath, undefined, rotatedKey)).status).toBe(404);
	});
	expect(await read("GET", rotatedPath)).toEqual({ secrets: { token: "rotated" } });
	const fifth = await temporary();
	const { oneTimeAccessKey: deletedKey } = await read("POST", "/named-credentials/temporary/generate-one-time-access-key", { credentialId: fifth });
	await read("DELETE", `/named-credentials/${fifth}`);
	expect(await rawCredentialRow("magritte-credential", fifth)).toBeNull();
	expect((await call("GET", `/named-credentials/${fifth}/plaintext`, undefined, deletedKey)).status).toBe(404);
	for (const id of [first, second, third, fourth]) await read("DELETE", `/named-credentials/${id}`);
});
