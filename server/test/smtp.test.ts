import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { userContext, fallbackUser } from "../lib/current-user";
import { rawCredentialRow } from "../lib/credentials";
import { smtpCredential } from "../services/smtp";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost/email-service/api${path}`);
	const req = new Request(url, { method, body: input === undefined ? undefined : JSON.stringify(input) });
	const response = await dispatch(req, url, url.pathname);
	expect(response).toBeDefined();
	return response as Response;
};

test("smtp configuration, credentials, domains and status persist per enrollment", async () => {
	const rid = `enrollment-${crypto.randomUUID()}`;
	const path = `/smtp/configuration/${rid}`;
	const configuration = { host: "mail.local", port: 2525, protocol: "SMTP_TLS", defaultSenderAddress: "test@example.com" };
	expect((await call("POST", path, configuration)).status).toBe(204);
	expect(await (await call("GET", path)).json()).toEqual(configuration);
	expect((await call("POST", path, { ...configuration, protocol: "unknown" })).status).toBe(400);
	expect(await (await call("GET", path)).json()).toEqual(configuration);
	expect((await call("POST", `/smtp/configuration/${rid}/credentials`, { username: "user", password: "private-password" })).status).toBe(204);
	expect(smtpCredential(rid)?.password).toBe("private-password");
	expect(JSON.stringify(await rawCredentialRow("smtp", rid))).not.toContain("private-password");
	expect((await call("POST", `/smtp/configuration/${rid}/domain`, "Example.COM")).status).toBe(204);
	await call("POST", `/smtp/configuration/${rid}/domain`, "example.com");
	expect(await (await call("GET", `/smtp/configuration/${rid}/domains`)).json()).toEqual([{ domain: "example.com", valid: false }]);
	expect((await call("DELETE", `/smtp/configuration/${rid}/domain`, "example.com")).status).toBe(204);
	expect(await (await call("GET", `/smtp/configuration/${rid}/domains`)).json()).toEqual([]);
	expect((await call("POST", `/smtp/status/${rid}`, true)).status).toBe(204);
	expect(await (await call("GET", `/smtp/status/${rid}`)).json()).toBe(true);
	expect(await (await call("GET", "/smtp/status/another-enrollment")).json()).toBe(false);
	const stored = await kvGet<Record<string, { enabled: boolean }>>("smtp", "enrollments");
	expect(stored?.[rid].enabled).toBe(true);
	expect((await call("DELETE", path)).status).toBe(204);
	expect((await call("GET", path)).status).toBe(204);
	expect(await rawCredentialRow("smtp", rid)).toBeNull();
	expect(smtpCredential(rid)).toBeUndefined();
	expect(await (await call("GET", `/smtp/configuration/${rid}/domains`)).json()).toEqual([]);
	expect((await kvGet<Record<string, unknown>>("smtp", "enrollments"))?.[rid]).toBeUndefined();
	expect(await (await call("GET", `/smtp/status/${rid}`)).json()).toBe(false);
});

test("smtp routes through the shared dispatcher", async () => {
	await loadServices();
	const rid = `router-${crypto.randomUUID()}`;
	const path = `/email-service/api/smtp/configuration/${rid}`;
	const send = async (method: string, input?: unknown) => {
		const url = new URL(`http://localhost${path}`);
		const req = new Request(url, { method, body: input === undefined ? undefined : JSON.stringify(input) });
		return dispatch(req, url, url.pathname);
	};
	const config = { host: "dispatch.local", port: 465, protocol: "SMTPS", defaultSenderAddress: "sender@example.com" };
	expect((await send("POST", config))?.status).toBe(204);
	expect(await (await send("GET"))?.json()).toEqual(config);
	expect((await send("DELETE"))?.status).toBe(204);
	expect((await send("GET"))?.status).toBe(204);
});

test("smtp rejects invalid configuration and status without changing state", async () => {
	expect((await call("POST", "/smtp/configuration/invalid", { host: "mail", port: -1 })).status).toBe(400);
	expect((await call("POST", "/smtp/status/invalid", "true")).status).toBe(400);
	expect((await call("GET", "/smtp/configuration/invalid")).status).toBe(204);
	const denied = await userContext.run({ ...fallbackUser, isAdmin: false }, () => call("GET", "/smtp/configuration/invalid"));
	expect(denied.status).toBe(403);
});
