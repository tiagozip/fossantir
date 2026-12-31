import { expect, test } from "bun:test";
import oauth from "../services/multipass-oauth2";
import consent from "../services/multipass-consent";
import apps from "../services/third-party-applications";
import { userContext, fallbackUser } from "../lib/current-user";
import type { Service } from "../router";

const call = async (service: Service, path: string, method: string, data?: unknown) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, { method });
	const response = await service.handle({ url, req, path: url.pathname, method, body: async () => data });
	if (!response) throw new Error(`Unhandled ${path}`);
	return response;
};

test("consent requests are user-scoped and approving, denying and revoking affect oauth grants", async () => {
	const redirect = "http://localhost/callback";
	const { clientId } = await (await call(apps, `${apps.prefix}/clients`, "POST", { name: "Test App", redirectUris: [redirect] })).json();
	const authorize = () => call(oauth, `${oauth.prefix}/authorize?${new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: "code", scope: "api:read-data" })}`, "GET");
	const pending = async () => {
		const response = await authorize();
		expect(response.status).toBe(200);
		const id = response.headers.get("x-consent-request-id");
		if (!id) throw new Error("Missing pending consent request");
		return id;
	};
	const first = await pending();
	const details = () => call(consent, `/multipass/api/consent/requests/${first}`, "GET");
	const info = await (await details()).json();
	expect(info.requestedScopes).toEqual(["api:read-data"]);
	expect(info.client.displayName).toBe("Test App");
	expect(info.client.clientSecret).toBeUndefined();
	expect((await userContext.run({ ...fallbackUser, id: crypto.randomUUID() }, details)).status).toBe(404);
	expect(await (await call(consent, "/multipass/api/consent/deny", "POST", { consentRequestId: first })).json()).toBe(true);
	expect((await (await details()).json()).decision).toBe("DENIED");
	const second = await pending();
	expect(await (await call(consent, "/multipass/api/consent/approve", "POST", { consentRequestId: second })).json()).toBe(true);
	expect((await authorize()).status).toBe(302);
	const listed = async () => (await (await call(consent, "/multipass/api/consent", "GET")).json()).find((entry: { client: {clientId: string} }) => entry.client.clientId === clientId);
	expect((await listed()).scopes).toEqual(["api:read-data"]);
	expect(await (await call(consent, "/multipass/api/consent/revoke", "POST", { clientId })).json()).toBe(true);
	expect(await listed()).toBeUndefined();
	await pending();
});
