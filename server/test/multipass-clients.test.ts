import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { tokenByValue } from "../lib/accounts";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";
import { oauth2PublicEndpoint, oauth2ServiceUser } from "../services/multipass-oauth2";
import { findInboundClient } from "../services/third-party-applications";

beforeAll(async () => {
	await loadServices();
});

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost${path.startsWith("/multipass/api") ? path : `/multipass/api${path}`}`);
	const req = new Request(url, {
		method,
		headers: input === undefined ? undefined : { "content-type": "application/json" },
		body: input === undefined ? undefined : JSON.stringify(input),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const requestToken = async (clientId: string, clientSecret: string) => {
	const path = "/multipass/api/oauth2/token";
	const req = new Request(`http://localhost${path}`, {
		method: "POST",
		body: new URLSearchParams({ grant_type: "client_credentials", client_id: clientId, client_secret: clientSecret }),
	});
	const response = await oauth2PublicEndpoint(req, path, crypto.randomUUID());
	if (!response) throw new Error("unhandled token request");
	return response;
};

test("client creation, grants, secret rotation, organization listing, and deletion", async () => {
	const org = `ri.multipass..organization.${crypto.randomUUID()}`;
	const created = await (await call("POST", `/multipass/api/clients?organizationRid=${org}`, {
		displayName: "Release tool", clientType: "CONFIDENTIAL", redirectUris: ["http://localhost/callback"],
		grantTypes: ["AUTHORIZATION_CODE", "CLIENT_CREDENTIALS"], roleGrants: { editor: ["write"] },
	})).json();
	expect(created.organizationRid).toBe(org);
	expect(created.clientSecret).toBeString();
	expect(findInboundClient(created.clientId)?.clientSecret).toBe(created.clientSecret);
	const fetched = await (await call("GET", `/clients/${created.clientId}`)).json();
	expect(fetched.displayName).toBe("Release tool");
	expect(fetched.client).toMatchObject({ id: created.clientId, name: "Release tool" });
	expect(fetched.clientSettings).toMatchObject({ type: "CONFIDENTIAL", redirectUris: ["http://localhost/callback"] });
	expect(fetched.clientSecret).toBeUndefined();
	expect((await (await call("GET", `/multipass/api/clients?organizationRid=${org}`)).json()).some((c: { clientId: string }) => c.clientId === created.clientId)).toBe(true);
	expect((await (await call("POST", "/clients/batch", { clientIds: [created.clientId] })).json())[created.clientId].displayName).toBe("Release tool");
	expect((await (await call("GET", `/clients/organization/${org}?pageSize=1`)).json()).values[0].clientId).toBe(created.clientId);
	expect((await (await call("GET", `/clients/organization/${org}/configuration`)).json()).allowedGrantTypes).toContain("CLIENT_CREDENTIALS");
	const updated = await (await call("PUT", `/clients/${created.clientId}`, { displayName: "Renamed", grantTypes: ["CLIENT_CREDENTIALS"] })).json();
	expect(updated.displayName).toBe("Renamed");
	expect(updated.client.name).toBe("Renamed");
	expect(updated.clientSettings.grantTypes).toEqual(["CLIENT_CREDENTIALS"]);
	expect(findInboundClient(created.clientId)?.grantTypes).toEqual(["CLIENT_CREDENTIALS"]);
	expect((await (await call("PUT", `/clients/${created.clientId}/role-grants`, { roleGrants: { reader: ["read"] } })).json()).roleGrants).toEqual({ reader: ["read"] });
	const beforeRotation = await requestToken(created.clientId, created.clientSecret);
	expect(beforeRotation.status).toBe(200);
	const rotated = await (await call("PUT", `/clients/${created.clientId}/rotateSecret`)).json();
	expect(rotated.clientSecret).not.toBe(created.clientSecret);
	expect(findInboundClient(created.clientId)?.clientSecret).toBe(rotated.clientSecret);
	expect((await requestToken(created.clientId, created.clientSecret)).status).toBe(401);
	const afterRotation = await requestToken(created.clientId, rotated.clientSecret);
	expect(afterRotation.status).toBe(200);
	const issued = await tokenByValue((await afterRotation.json()).access_token);
	expect(issued?.token.clientId).toBe(created.clientId);
	expect(issued?.user.id).toBe(oauth2ServiceUser(created.clientId));
	expect((await (await call("GET", `/clients/${created.clientId}`)).json()).clientSecret).toBeUndefined();
	const stored = await kvGet<{ entries: [string, { clientId: string }][] }>("third-party-application-service", "clients");
	expect(stored?.entries.find(([, c]) => c.clientId === created.clientId)?.[1]).toMatchObject({
		displayName: "Renamed", roleGrants: { reader: ["read"] }, clientSecret: rotated.clientSecret,
	});
	expect((await call("DELETE", `/clients/${created.clientId}`)).status).toBe(204);
	expect((await call("GET", `/clients/${created.clientId}`)).status).toBe(404);
	expect((await requestToken(created.clientId, rotated.clientSecret)).status).toBe(401);
	const deleted = await kvGet<{ entries: [string, { clientId: string }][] }>("third-party-application-service", "clients");
	expect(deleted?.entries.some(([, c]) => c.clientId === created.clientId)).toBe(false);
});

test("personal clients are scoped to their organization", async () => {
	const org = `ri.multipass..organization.${crypto.randomUUID()}`;
	const created = await (await call("POST", "/clients/personal", { displayName: "My app", organizationRid: org })).json();
	const other = `ri.multipass..organization.${crypto.randomUUID()}`;
	expect((await (await call("GET", "/clients/personal")).json()).some((c: { clientId: string }) => c.clientId === created.clientId)).toBe(true);
	expect((await (await call("GET", `/clients/personal/${org}`)).json()).values.some((c: { clientId: string }) => c.clientId === created.clientId)).toBe(true);
	expect((await (await call("GET", `/clients/personal/${other}`)).json()).values).toEqual([]);
	expect((await call("POST", "/multipass/api/clients", { displayName: "", clientType: "CONFIDENTIAL" })).status).toBe(400);
	expect((await call("POST", "/multipass/api/clients", null)).status).toBe(400);
	expect((await call("POST", "/clients/batch", null)).status).toBe(400);
	await call("DELETE", `/clients/${created.clientId}`);
});

test("the default organization lists personal clients created without an organization rid", async () => {
	const created = await (await call("POST", "/clients/personal", { displayName: "Default organization app" })).json();
	expect(created.isPersonal).toBe(true);
	for (const rid of ["ri.multipass..organization.0000", "ri.multipass..organization.fossantir"]) {
		const page = await (await call("GET", `/clients/personal/${rid}`)).json();
		expect(page.values).toContainEqual(expect.objectContaining({ clientId: created.clientId, displayName: "Default organization app" }));
	}
	expect((await call("DELETE", `/clients/${created.clientId}`)).status).toBe(204);
});

test("client lists paginate and enforce ownership without leaking secrets", async () => {
	const org = `ri.multipass..organization.${crypto.randomUUID()}`;
	const first = await (await call("POST", `/multipass/api/clients?organizationRid=${org}`, { displayName: "First" })).json();
	const second = await (await call("POST", "/clients/personal", { displayName: "Second", organizationRid: org })).json();
	const page = await (await call("GET", `/clients/organization/${org}?pageSize=1`)).json();
	expect(page.values.map((c: { clientId: string }) => c.clientId)).toEqual([first.clientId]);
	expect(page.nextPageToken).toBe("1");
	const next = await (await call("GET", `/clients/organization/${org}?pageSize=1&pageToken=${page.nextPageToken}`)).json();
	expect(next.values.map((c: { clientId: string }) => c.clientId)).toEqual([second.clientId]);
	expect(next.nextPageToken).toBeUndefined();
	expect(JSON.stringify(page)).not.toContain(first.clientSecret);
	expect(await (await call("GET", `/clients/organization/${org}/configuration`)).json()).toMatchObject({ clientCount: 2, personalClientCount: 1 });
	expect((await call("GET", `/clients/organization/${org}?pageSize=0`)).status).toBe(400);
	for (const input of [{ allowedOrganizationRids: "bad" }, { roleGrants: [] }, { organizationRid: 42 }]) {
		expect((await call("POST", "/multipass/api/clients", { displayName: "Invalid", ...input })).status).toBe(400);
	}
	for (const roleGrants of ["bad", null]) {
		expect((await call("PUT", `/clients/${first.clientId}/role-grants`, { roleGrants })).status).toBe(400);
	}
	expect((await (await call("GET", `/clients/${first.clientId}`)).json()).roleGrants).toEqual({});
	await userContext.run({ ...fallbackUser, id: crypto.randomUUID(), isAdmin: false }, async () => {
		expect((await call("GET", `/clients/${first.clientId}`)).status).toBe(403);
		expect((await call("PUT", `/clients/${first.clientId}/rotateSecret`)).status).toBe(403);
		expect((await call("DELETE", `/clients/${first.clientId}`)).status).toBe(403);
		expect(await (await call("GET", `/multipass/api/clients?organizationRid=${org}`)).json()).toEqual([]);
		expect(await (await call("POST", "/clients/batch", [first.clientId, second.clientId])).json()).toEqual({});
	});
	expect((await (await call("POST", "/clients/batch", [first.clientId, "missing"])).json())[first.clientId].client.id).toBe(first.clientId);
	await call("DELETE", `/clients/${first.clientId}`);
	await call("DELETE", `/clients/${second.clientId}`);
	expect(await (await call("GET", `/clients/organization/${org}/configuration`)).json()).toMatchObject({ clientCount: 0, personalClientCount: 0, allowedGrantTypes: [] });
});
