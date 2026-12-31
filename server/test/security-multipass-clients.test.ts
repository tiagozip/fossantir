import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { oauth2PublicEndpoint } from "../services/multipass-oauth2";
import { getUser } from "../lib/accounts";

const plain: CurrentUser = { ...fallbackUser, id: crypto.randomUUID(), username: "clients-plain", isAdmin: false, roles: [] };
const builder: CurrentUser = { ...fallbackUser, id: crypto.randomUUID(), username: "clients-builder", isAdmin: false, roles: ["organization-application-builder"] };

const call = async (user: CurrentUser, method: string, path: string, input?: unknown) => {
	const full = `/multipass/api/clients${path}`;
	const url = new URL(`http://localhost${full}`);
	const req = new Request(url, {
		method,
		headers: input === undefined ? undefined : { "content-type": "application/json" },
		body: input === undefined ? undefined : JSON.stringify(input),
	});
	return userContext.run(user, async () => (await dispatch(req, url, full)) ?? new Response(null, { status: 404 }));
};

beforeAll(async () => {
	await loadServices();
});

test("an ordinary user cannot register an organization oauth client", async () => {
	const response = await call(plain, "POST", "", { displayName: "attacker app" });
	expect(response.status).toBe(403);
});

test("an ordinary user cannot mint a client-credentials service account through their personal apps", async () => {
	const response = await call(plain, "POST", "/personal", {
		displayName: "svc",
		clientType: "CONFIDENTIAL",
		grantTypes: ["CLIENT_CREDENTIALS"],
	});
	expect(response.status).toBe(403);
});

test("an ordinary user can still register a personal authorization-code app", async () => {
	const created = await (await call(plain, "POST", "/personal", { displayName: "my app" })).json();
	expect(created.isPersonal).toBe(true);
	expect(created.grantTypes).toEqual(["AUTHORIZATION_CODE"]);
	await call(plain, "DELETE", `/${created.clientId}`);
});

test("an application builder can register an organization client and mint a token for it", async () => {
	const created = await (await call(builder, "POST", "", {
		displayName: "service tool",
		clientType: "CONFIDENTIAL",
		grantTypes: ["CLIENT_CREDENTIALS"],
	})).json();
	const path = "/multipass/api/oauth2/token";
	const req = new Request(`http://localhost${path}`, {
		method: "POST",
		body: new URLSearchParams({ grant_type: "client_credentials", client_id: created.clientId, client_secret: created.clientSecret }),
	});
	const token = await userContext.run(builder, () => oauth2PublicEndpoint(req, path, crypto.randomUUID()));
	expect(token?.status).toBe(200);
	const body = await token?.json();
	expect(typeof body.access_token).toBe("string");
	await call(builder, "DELETE", `/${created.clientId}`);
});

test("an ordinary user cannot upgrade their personal app to client credentials by editing it", async () => {
	const created = await (await call(plain, "POST", "/personal", { displayName: "upgrade me" })).json();
	const edited = await call(plain, "PUT", `/${created.clientId}`, {
		displayName: "upgrade me",
		clientType: "CONFIDENTIAL",
		grantTypes: ["CLIENT_CREDENTIALS"],
	});
	expect(edited.status).toBe(403);
	const path = "/multipass/api/oauth2/token";
	const req = new Request(`http://localhost${path}`, {
		method: "POST",
		body: new URLSearchParams({ grant_type: "client_credentials", client_id: created.clientId, client_secret: created.clientSecret }),
	});
	const token = await userContext.run(plain, () => oauth2PublicEndpoint(req, path, crypto.randomUUID()));
	expect(token?.status).not.toBe(200);
	await call(plain, "DELETE", `/${created.clientId}`);
});
