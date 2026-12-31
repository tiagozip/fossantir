import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { createOidcProvider, deleteProvider } from "../lib/accounts";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(async () => {
	await loadServices();
});

const call = async (path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost/control-panel/api${path}`);
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	}), url, url.pathname);
	if (!response) throw new Error(path);
	return response;
};

test("scim settings persist, isolate providers, rotate tokens and require an admin", async () => {
	const provider = await createOidcProvider(`scim-${crypto.randomUUID()}`, { issuer: "https://example.org", clientId: "test" });
	const other = await createOidcProvider(`scim-other-${crypto.randomUUID()}`, { issuer: "https://example.org", clientId: "other" });
	const status = async () => (await call(`/scim/providers/${provider.id}/status`)).json();
	const provision = (host: string, token: string) => {
		const url = new URL(`http://${host}/scim/v2/${provider.id}/Users`);
		return dispatch(new Request(url, { headers: { authorization: `Bearer ${token}` } }), url, url.pathname);
	};
	try {
		expect(await status()).toMatchObject({ enabled: false, enabledHosts: [], clientId: null });
		expect((await call(`/scim/providers/${provider.id}/enabled`, "PUT", { enabled: true })).status).toBe(200);
		expect((await call(`/scim/providers/${provider.id}/enable-host`, "PUT", { host: "sso.example.org" })).status).toBe(200);
		expect((await call(`/scim/providers/${provider.id}/enable-host`, "PUT", { host: "sso.example.org" })).status).toBe(200);
		expect((await call(`/scim/providers/${provider.id}/enable-host`, "PUT", { host: "other.example.org" })).status).toBe(200);
		const parallel = await Promise.all([
			call(`/scim/providers/${provider.id}/clientId`, "PUT", { clientId: "new-client" }),
			call(`/scim/providers/${provider.id}/enable-host`, "PUT", { host: "parallel.example.org" }),
		]);
		expect(parallel.map(response => response.status)).toEqual([200, 200]);
		expect(await status()).toMatchObject({ clientId: "new-client", enabledHosts: ["sso.example.org", "other.example.org", "parallel.example.org"] });
		expect((await call(`/scim/providers/${provider.id}/disable-host`, "PUT", { host: "parallel.example.org" })).status).toBe(200);
		const settings = { enabled: true, enabledHosts: ["sso.example.org", "other.example.org"], clientId: "new-client" };
		expect(await status()).toMatchObject(settings);
		expect(await kvGet("scim", `provider:${provider.id}`)).toMatchObject(settings);
		const token = await (await call(`/scim/providers/${provider.id}/token`, "POST", {})).json();
		expect(token.token).toMatch(/^[0-9a-f-]{36}$/);
		expect((await kvGet<{ token: string }>("scim", `provider:${provider.id}`))?.token).toBe(token.token);
		const rotated = await (await call(`/scim/providers/${provider.id}/token`, "POST", {})).json();
		expect(rotated.token).not.toBe(token.token);
		expect((await kvGet<{ token: string }>("scim", `provider:${provider.id}`))?.token).toBe(rotated.token);
		expect(await status()).not.toHaveProperty("token");
		expect((await provision("sso.example.org", token.token))?.status).toBe(401);
		const provisioned = await provision("sso.example.org", rotated.token);
		expect(provisioned?.status).toBe(200);
		expect(await provisioned?.json()).toMatchObject({ totalResults: 0, Resources: [] });
		expect((await call(`/scim/providers/${provider.id}/disable-host`, "PUT", { host: "sso.example.org" })).status).toBe(200);
		expect((await provision("sso.example.org", rotated.token))?.status).toBe(403);
		expect((await provision("other.example.org", rotated.token))?.status).toBe(200);
		expect((await call(`/scim/providers/${provider.id}/enabled`, "PUT", { enabled: false })).status).toBe(200);
		expect((await provision("other.example.org", rotated.token))?.status).toBe(403);
		expect(await status()).toMatchObject({ enabled: false, enabledHosts: ["other.example.org"], clientId: "new-client" });
		expect(await (await call(`/scim/providers/${other.id}/status`)).json()).toMatchObject({ enabled: false, enabledHosts: [], clientId: null });
		expect(await kvGet("scim", `provider:${other.id}`)).toBeUndefined();
		const before = await kvGet("scim", `provider:${provider.id}`);
		for (const [operation, body] of [["enabled", {}], ["enabled", { enabled: "false" }], ["clientId", {}], ["clientId", { clientId: 12 }], ["enable-host", {}], ["disable-host", {}]] as const) {
			expect((await call(`/scim/providers/${provider.id}/${operation}`, "PUT", body)).status).toBe(400);
		}
		expect(await kvGet("scim", `provider:${provider.id}`)).toEqual(before);
		for (const [operation, method, body] of [
			["enabled", "PUT", { enabled: true }],
			["enable-host", "PUT", { host: "denied.example.org" }],
			["disable-host", "PUT", { host: "other.example.org" }],
			["clientId", "PUT", { clientId: "denied" }],
			["token", "POST", {}],
		] as const) {
			const denied = await userContext.run({ ...fallbackUser, isAdmin: false }, () => call(`/scim/providers/${provider.id}/${operation}`, method, body));
			expect(denied.status).toBe(403);
		}
		expect(await kvGet("scim", `provider:${provider.id}`)).toEqual(before);
		expect((await call(`/scim/providers/${provider.id}/clientId`, "PUT", { clientId: null })).status).toBe(200);
		expect(await status()).toMatchObject({ enabled: false, enabledHosts: ["other.example.org"], clientId: null });
		for (const [path, method] of [
			["/scim/providers/nonexistent/status", "GET"],
			["/scim/providers/nonexistent/enabled", "PUT"],
			["/scim/providers/nonexistent/enable-host", "PUT"],
			["/scim/providers/nonexistent/disable-host", "PUT"],
			["/scim/providers/nonexistent/clientId", "PUT"],
			["/scim/providers/nonexistent/token", "POST"],
		] as const) {
			const missing = await call(path, method, method === "GET" ? undefined : {});
			expect(missing.status).toBe(404);
			expect(await missing.json()).toMatchObject({ errorName: "ControlPanel:NotFound", parameters: { providerRid: "nonexistent" } });
		}
	} finally {
		await deleteProvider(provider.id);
		await deleteProvider(other.id);
	}
});
