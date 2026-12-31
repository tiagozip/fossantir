import { afterAll, beforeAll, expect, test } from "bun:test";
import people from "../services/people";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let session = { cookie: "", jwt: "" };

beforeAll(async () => {
	server = await startServer("fossantir_test_bearer", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "bearer test password",
	});
	origin = server.origin;
	session = await login(origin, "admin", "bearer test password");
}, 180_000);

afterAll(() => server.stop());

test("enforce bearer auth before services, captured responses and fallback stubs", async () => {
	const paths = [
		"/multipass/api/whoami",
		"/multipass/api/authz/markings/usable",
		"/people/api/profile/current",
		"/workspace/api/auth-regression",
		"/documentation/api/v2/release-notes/pagination",
		"/fossantir/api/settings",
		"/auth-regression/api/unknown",
		"/map-rendering-service/ws/subscriptions",
	];
	for (const path of paths) {
		for (const authorization of ["Bearer invalid", "Basic invalid", "", "Bearer a.b.c"]) {
			const response = await fetch(`${origin}${path}`, {
				headers: { authorization, cookie: session.cookie },
			});
			expect(response.status).toBe(401);
			expect((await response.json()).errorCode).toBe("UNAUTHORIZED");
		}
	}
	for (const headers of [{ cookie: session.cookie }, { authorization: `Bearer ${session.jwt}` }]) {
		const response = await fetch(`${origin}/people/api/profile/current`, { headers });
		expect(response.status).toBe(200);
		expect((await response.json()).username).toBe("admin");
	}
});

test("honor personal token creation, disabling, enabling and revocation across services", async () => {
	const created = await fetch(`${origin}/multipass/api/tokens`, {
		method: "POST",
		headers: { "content-type": "application/json", cookie: session.cookie },
		body: JSON.stringify({ name: "auth regression", secondsToLive: 60 }),
	});
	expect(created.status).toBe(200);
	const { access_token, tokenId } = await created.json();
	const whoami = await fetch(`${origin}/multipass/api/whoami`, { headers: { authorization: `Bearer ${access_token}` } }).then((r) => r.json());
	expect(whoami.via).toBe("token");
	expect(whoami.username).toBe("admin");
	for (const [action, expectedStatus] of [
		[null, 200],
		["disable", 401],
		["enable", 200],
		["revoke", 401],
	] as const) {
		if (action) {
			const response = await fetch(`${origin}/multipass/api/tokens/${action}`, {
				method: "POST",
				headers: { "content-type": "application/json", cookie: session.cookie },
				body: JSON.stringify({ tokenId }),
			});
			expect(await response.json()).toBe(true);
		}
		for (const path of ["/people/api/profile/current", "/multipass/api/authz/markings/usable", "/auth-regression/api/unknown"]) {
			const response = await fetch(`${origin}${path}`, {
				headers: { authorization: `Bearer ${access_token}` },
			});
			expect(response.status).toBe(expectedStatus);
		}
	}
});

test("end the bearer jwt when its session logs out", async () => {
	const fresh = await login(origin, "admin", "bearer test password");
	const before = await fetch(`${origin}/multipass/api/whoami`, { headers: { authorization: `Bearer ${fresh.jwt}` } });
	expect(before.status).toBe(200);
	await fetch(`${origin}/logout`, { headers: { cookie: fresh.cookie }, redirect: "manual" });
	const after = await fetch(`${origin}/multipass/api/whoami`, { headers: { authorization: `Bearer ${fresh.jwt}` } });
	expect(after.status).toBe(401);
});
test("supply every field that ProfileEditor reads", async () => {
	const path = "/people/api/profile/get-profile-field-settings";
	const req = new Request(`${origin}${path}`, { method: "POST" });
	const response = await people.handle({
		req,
		path,
		url: new URL(req.url),
		method: "POST",
		body: async () => ({}),
	});
	expect(response?.status).toBe(200);
	if (!response) throw new Error("people did not return field settings");
	const { profileFieldSettings } = await response.json();
	for (const field of [
		"givenName",
		"familyName",
		"primaryEmail",
		"bio",
		"jobTitle",
		"department",
		"location",
		"imageUrl",
	]) {
		expect(profileFieldSettings[field]).toEqual({
			isEnabled: true,
			isEditable: true,
		});
	}
});
