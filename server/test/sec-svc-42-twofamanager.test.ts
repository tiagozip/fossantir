import { afterAll, beforeAll, expect, test } from "bun:test";
import { base32Decode, totpAt } from "../lib/totp";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let session = { cookie: "", jwt: "" };
let pat = "";

const api = (path: string, init: { method?: string; body?: unknown; bearer?: string } = {}) =>
	fetch(`${origin}/twofamanager/api${path}`, {
		method: init.method ?? "GET",
		headers: {
			"content-type": "application/json",
			...(init.bearer ? { authorization: `Bearer ${init.bearer}` } : { cookie: session.cookie, origin }),
		},
		body: init.body === undefined ? undefined : JSON.stringify(init.body),
	});

beforeAll(async () => {
	server = await startServer("fossantir_r18_sec_svc_42_2fa", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "twofa test password",
	});
	origin = server.origin;
	session = await login(origin, "admin", "twofa test password");
	const created = await fetch(`${origin}/multipass/api/tokens`, {
		method: "POST",
		headers: { "content-type": "application/json", cookie: session.cookie, origin },
		body: JSON.stringify({ name: "stolen", secondsToLive: 600 }),
	});
	pat = (await created.json()).access_token;
}, 180_000);

afterAll(() => server.stop());

test("a personal access token cannot enroll or change two-factor on the owner's account", async () => {
	const start = await api("/enrollment/start", { method: "POST", bearer: pat });
	expect(start.status).toBe(403);
	const status = await (await api("/status")).json();
	expect(status.pending).toBe(false);
	expect(status.enrolled).toBe(false);
	for (const path of ["/verify", "/disable", "/recovery-codes/regenerate", "/enrollment/confirm"]) {
		const response = await api(path, { method: "POST", bearer: pat, body: { code: "000000" } });
		expect(response.status).toBe(403);
	}
	expect((await api("/status", { bearer: pat })).status).toBe(200);
});

test("the signed-in session can still enroll and verify", async () => {
	const start = await api("/enrollment/start", { method: "POST" });
	expect(start.status).toBe(200);
	const { secret } = await start.json();
	const code = totpAt(base32Decode(secret), Date.now());
	const confirm = await api("/enrollment/confirm", { method: "POST", body: { code } });
	expect(confirm.status).toBe(200);
	expect((await confirm.json()).recoveryCodes).toHaveLength(10);
	const status = await (await api("/status", { bearer: pat })).json();
	expect(status.enrolled).toBe(true);
	const attempt = await api("/disable", { method: "POST", bearer: pat, body: { code: "AAAA-BBBBB" } });
	expect(attempt.status).toBe(403);
	const after = await (await api("/status")).json();
	expect(after.blocked).toBe(false);
	expect(after.recoveryCodesRemaining).toBe(10);
});
