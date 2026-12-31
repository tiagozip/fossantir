import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash, createPublicKey, generateKeyPairSync, X509Certificate } from "node:crypto";
import { kvGet, migrate, pg } from "../db";
import { createUser, deleteProvider, deleteUser, getProvider, linkOidcIdentity, listGroups } from "../lib/accounts";
import { administration, byRealm, providerId } from "../lib/authentication-providers";
import { fallbackUser, userContext } from "../lib/current-user";
import { org } from "../lib/store";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { dispatch, loadServices } from "../router";
import { groups } from "../services/_multipass-directory";

const uid = crypto.randomUUID();
const ids: string[] = [];
const called = new Set<string>();
const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...pair.publicKey.export({ format: "jwk" }), kid: uid, use: "sig" };
let issuer = "";
let service: ReturnType<typeof Bun.serve>;
let keyVersion = 1;
let xmlVersion = 1;
const metadata = () => `<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="urn:test:${uid}:${xmlVersion}"><md:IDPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol"><md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="${issuer}/sso/${xmlVersion}"/></md:IDPSSODescriptor></md:EntityDescriptor>`;

beforeAll(async () => {
	await migrate();
	service = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/.well-known/openid-configuration") return Response.json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks`, userinfo_endpoint: `${issuer}/userinfo` });
		if (path === "/jwks") return Response.json({ keys: [{ ...jwk, kid: `${uid}-${keyVersion}` }] });
		if (path === "/metadata") return new Response(metadata());
		return new Response("not found", { status: 404 });
	} });
	issuer = `http://127.0.0.1:${service.port}`;
	await loadServices();
});
afterAll(async () => {
	service?.stop(true);
	for (const id of ids) if (await getProvider(id)) await deleteProvider(id);
});

const call = async (method: string, path: string, value?: unknown, status = 200) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: value === undefined ? undefined : JSON.stringify(value) }), url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	if (response.ok) called.add(`${method} ${url.pathname}`);
	const result = response.status === 204 ? null : await response.json();
	expect({ status: response.status, ...(response.ok ? {} : { result }) }).toEqual({ status, ...(status >= 400 ? { result: expect.anything() } : {}) });
	return result;
};
const remember = (rid: string) => { ids.push(providerId(rid)); return rid; };
const oidcConfig = (realm: string) => ({ type: "oidc", oidc: { displayName: `provider-${realm}`, realm, issuer, clientId: "test-client", enabled: true, scope: ["openid", "email"] } });

test("control panel persists provider lifecycle, enrollment filtering, categories and directory group mutations", async () => {
	expect(await call("GET", `/control-panel/api/authentication-provider/enrollment/${enrollmentRid}/creation-info`)).toMatchObject({ maxAuthenticationProviders: 50, providerCount: expect.any(Number) });
	const created = await call("POST", `/control-panel/api/authentication-provider/enrollment/${enrollmentRid}/create`, oidcConfig(`cp-${uid}`));
	const rid = remember(created.rid);
	expect(created.provider.oidc).toMatchObject({ issuer, clientId: "test-client", enabled: true });
	expect((await call("GET", `/control-panel/api/authentication-provider/${rid}`)).oidc.displayName).toBe(`provider-cp-${uid}`);
	await call("PUT", `/control-panel/api/authentication-provider/${rid}`, { type: "oidc", oidc: { displayName: "Renamed", groupAccessMessage: "Ask the owner", groupAccessUrl: `${issuer}/access`, users: { usernameAttributeMapper: { attributeNames: ["login"] } } } });
	expect((await call("GET", `/control-panel/api/authentication-provider/${rid}`)).oidc).toMatchObject({ displayName: "Renamed", groupAccessMessage: "Ask the owner", users: { usernameAttributeMapper: { attributeNames: ["login"] } } });
	await call("PUT", `/control-panel/api/authentication-provider/${rid}/enabled/false`);
	expect((await getProvider(providerId(rid)))?.enabled).toBe(false);
	await call("PUT", `/control-panel/api/authentication-provider/${rid}/enabled/true`);
	await call("PUT", `/control-panel/api/authentication-provider/${rid}/enrollment/${enrollmentRid}`, {});
	expect((await call("GET", `/control-panel/api/authentication-provider/enrollment/${enrollmentRid}`)).some((p: { rid: string }) => p.rid === rid)).toBe(true);
	await call("GET", "/control-panel/api/authentication-provider/enrollment/missing", undefined, 404);
	await call("PUT", `/control-panel/api/authentication-provider/${rid}/enrollment/missing`, {}, 404);
	const secondEnrollment = `ri.control-panel.main.enrollment.${uid}`;
	const originalEnrollments = await kvGet<{ enrollments: Record<string, unknown> }>("control-panel", "enrollment-management");
	const { readEnrollments } = await import("../lib/enrollment-store");
	const { kvSet } = await import("../db");
	const state = await readEnrollments();
	state.enrollments[secondEnrollment] = { ...state.enrollments[enrollmentRid], rid: secondEnrollment, enrollmentRid: secondEnrollment };
	await kvSet("control-panel", "enrollment-management", state);
	try {
		await call("PUT", `/control-panel/api/authentication-provider/${rid}/enrollment/${secondEnrollment}`, {});
		expect((await call("GET", `/control-panel/api/authentication-provider/enrollment/${enrollmentRid}`)).some((p: { rid: string }) => p.rid === rid)).toBe(false);
		expect((await call("GET", `/control-panel/api/authentication-provider/enrollment/${secondEnrollment}`)).map((p: { rid: string }) => p.rid)).toEqual([rid]);
	} finally {
		await call("PUT", `/control-panel/api/authentication-provider/${rid}/enrollment/${enrollmentRid}`, {});
		if (originalEnrollments) await kvSet("control-panel", "enrollment-management", originalEnrollments);
		else await pg`delete from kv where namespace = 'control-panel' and key = 'enrollment-management'`;
	}
	const directory = await call("POST", `/control-panel/api/authentication-provider/enrollment/${enrollmentRid}/create-user-directory-v2-provider`, { displayName: "Directory", realm: `directory-${uid}` });
	const directoryRid = remember(directory.rid);
	expect(directory.provider.type).toBe("userDirectoryV2");
	const category = { type: "external", external: { name: "Partners" } };
	await call("PUT", `/control-panel/api/authentication-provider/${directoryRid}/update-category`, category, 204);
	expect(await call("PUT", "/control-panel/api/authentication-provider/categories", [directoryRid, rid])).toEqual({ [directoryRid]: category });
	const managed = await call("POST", `/control-panel/api/authentication-provider/organization/${org.rid}/create/managed-by-palantir?displayName=Managed`);
	remember(managed.rid);
	expect(managed.provider.managedByPalantir.displayName).toBe("Managed");
	const groupId = await call("POST", `/control-panel/api/authentication-provider/${directoryRid}/group`, { groupName: `team-${uid}`, attributes: { costCenter: ["one"] } });
	expect((await listGroups()).find((g) => g.id === groupId)?.name).toBe(`team-${uid}`);
	await call("POST", `/control-panel/api/authentication-provider/${directoryRid}/group`, { groupName: `invalid-${uid}`, attributes: { costCenter: "not-an-array" } }, 400);
	expect((await listGroups()).some((g) => g.name === `invalid-${uid}`)).toBe(false);
	await call("PUT", `/control-panel/api/authentication-provider/${directoryRid}/groups/${groupId}`, "Renamed team", 204);
	await call("PUT", `/control-panel/api/authentication-provider/${directoryRid}/groups/${groupId}/attributes`, { costCenter: ["two"], "multipass:description": ["team description"] }, 204);
	await call("PUT", `/control-panel/api/authentication-provider/${directoryRid}/groups/${groupId}/attributes`, { costCenter: ["ignored"], "multipass:description": "not-an-array" }, 400);
	await call("PUT", `/control-panel/api/authentication-provider/${directoryRid}/groups/${groupId}/organizations`, [], 204);
	expect((await groups()).find((g) => g.id === groupId)).toMatchObject({ name: "Renamed team", attributes: { costCenter: ["two"], "multipass:description": ["team description"], "multipass:organization-rid": [] } });
	await call("PUT", `/control-panel/api/authentication-provider/${rid}/groups/${groupId}`, "Wrong owner", 404);
	await call("PUT", `/control-panel/api/authentication-provider/${directoryRid}/groups/${groupId}/organizations`, [org.rid], 204);
	expect((await groups()).find((g) => g.id === groupId)?.attributes["multipass:organization-rid"]).toEqual([org.rid]);
	await call("DELETE", `/control-panel/api/authentication-provider/${directoryRid}/groups/${groupId}`, undefined, 204);
	expect((await listGroups()).some((g) => g.id === groupId)).toBe(false);
	await call("DELETE", `/control-panel/api/authentication-provider/${directoryRid}`, undefined, 204);
	expect(await getProvider(providerId(directoryRid))).toBeUndefined();
});

test("OIDC discovery and JWK refresh use a real local identity provider", async () => {
	for (const [method, path] of [
		["POST", "/control-panel/api/authentication-provider/oidc/discover"],
		["PUT", `/control-panel/api/authentication-provider/enrollment/${enrollmentRid}/oidc/discover`],
		["POST", "/multipass/api/providers/v2/oidc/discover"],
	]) expect(await call(method, path, { issuer })).toMatchObject({ issuer, authorizationEndpoint: `${issuer}/authorize`, tokenEndpoint: `${issuer}/token`, jwkSetUri: `${issuer}/jwks` });
	const created = await call("POST", `/control-panel/api/authentication-provider/enrollment/${enrollmentRid}/create`, oidcConfig(`refresh-${uid}`));
	const rid = remember(created.rid);
	const refreshed = await call("PUT", `/control-panel/api/authentication-provider/${rid}/refreshJwkSet`);
	expect(refreshed.keys[0].kid).toBe(`${uid}-1`);
	keyVersion = 2;
	expect((await call("POST", `/multipass/api/providers/v2/oidc/realm/refresh-${uid}/jwkSet`)).keys[0].kid).toBe(`${uid}-2`);
	const p = await getProvider(providerId(rid));
	if (!p) throw new Error("provider missing after refresh");
	expect((await administration(p)).settings.jwkSet).toMatchObject({ keys: [{ kid: `${uid}-2` }] });
	await call("POST", "/control-panel/api/authentication-provider/oidc/discover", { issuer: `${issuer}/not-found` }, 400);
});

test("multipass realm APIs share providers, filter requests and rotate SCIM tokens", async () => {
	const realm = `mp-${uid}`;
	const created = await call("POST", "/multipass/api/providers/v2", oidcConfig(realm));
	const p = await byRealm(realm);
	if (!p) throw new Error("provider missing after creation");
	ids.push(p.id);
	expect(created.oidc).toMatchObject({ realm, issuer });
	expect((await call("GET", "/multipass/api/providers/v2")).some((p: { oidc?: { realm: string } }) => p.oidc?.realm === realm)).toBe(true);
	const selected = await call("PUT", "/multipass/api/providers/v2", [realm, `missing-${uid}`]);
	expect(selected).toHaveLength(1);
	expect(selected[0].oidc.realm).toBe(realm);
	await call("PUT", `/multipass/api/providers/v2/realm/${realm}`, { type: "oidc", oidc: { displayName: "Updated realm", groupAccessMessage: "Request access", groupAccessUrl: `${issuer}/request` } });
	const controlPanelView = await call("GET", `/control-panel/api/authentication-provider/ri.multipass..authentication-provider.${p.id}`);
	expect(controlPanelView.oidc).toMatchObject({ displayName: "Updated realm", realm, issuer, clientId: "test-client" });
	expect(await call("GET", `/multipass/api/providers/v2/realm/${realm}`)).toEqual(controlPanelView);
	await call("PUT", `/multipass/api/providers/v2/realm/${realm}`, { type: "saml", saml: { displayName: "Unexpected type" } }, 400);
	expect((await call("GET", `/multipass/api/providers/v2/realm/${realm}`)).oidc.displayName).toBe("Updated realm");
	const first = await call("POST", `/multipass/api/providers/v2/realm/${realm}/scim/token`);
	const second = await call("POST", `/multipass/api/providers/v2/realm/${realm}/scim/token`);
	expect(second.token).not.toBe(first.token);
	expect((await administration(p)).settings.scimTokenHash).toBe(createHash("sha256").update(second.token).digest("hex"));
	expect(JSON.stringify(await call("GET", `/multipass/api/providers/v2/realm/${realm}`))).not.toContain(second.token);
	const user = await createUser({ username: `provider-user-${uid}`, password: "provider-test-password", displayName: "Provider user" });
	try {
		await linkOidcIdentity(p.id, `sub-${uid}`, user.id);
		const settings = await userContext.run({ ...fallbackUser, id: user.id, isAdmin: false }, () => call("GET", "/multipass/api/providers/v2/me"));
		expect(settings).toEqual({ realm, groupAccessMessage: "Request access", groupAccessUrl: `${issuer}/request` });
		await userContext.run({ ...fallbackUser, id: user.id, isAdmin: false }, () => call("GET", "/multipass/api/providers/v2", undefined, 403));
	} finally { await deleteUser(user.id); }
	await call("DELETE", `/multipass/api/providers/v2/realm/${realm}`, undefined, 204);
	expect(await byRealm(realm)).toBeUndefined();
	await call("GET", `/multipass/api/providers/v2/realm/${realm}`, undefined, 404);
});

test("SAML metadata, entity identifiers, certificates and keystores are computed and persisted", async () => {
	for (const [method, path] of [["PUT", `/control-panel/api/authentication-provider/enrollment/${enrollmentRid}/samlIdentityProviderMetadata`], ["POST", "/multipass/api/providers/v2/saml/metadata"]]) {
		const result = await call(method, path, { metadataUrl: `${issuer}/metadata` });
		expect(result).toMatchObject({ entityId: `urn:test:${uid}:1`, singleSignOnServices: [{ location: `${issuer}/sso/1` }] });
	}
	const realm = `saml-${uid}`;
	const created = await call("POST", `/control-panel/api/authentication-provider/enrollment/${enrollmentRid}/create`, { type: "saml", saml: { displayName: "SAML test", realm, metadataUrl: `${issuer}/metadata` } });
	const rid = remember(created.rid);
	expect((await call("GET", `/control-panel/api/authentication-provider/${rid}`)).saml.groupAssignmentRules).toEqual({ rules: [] });
	const rules = [{ groupId: `group-${uid}`, conditions: [] }];
	await call("PUT", `/control-panel/api/authentication-provider/${rid}`, { type: "saml", saml: { groupAssignmentRules: { rules } } });
	expect((await call("GET", `/control-panel/api/authentication-provider/${rid}`)).saml).toMatchObject({ displayName: "SAML test", realm, groupAssignmentRules: { rules } });
	const entityId = await call("POST", `/control-panel/api/authentication-provider/${rid}/entityId`);
	expect(entityId).toStartWith("urn:fossantir:saml:");
	await call("PUT", `/control-panel/api/authentication-provider/${rid}/entityId`, "urn:test:service-provider");
	expect((await call("GET", `/control-panel/api/authentication-provider/${rid}`)).saml.entityId).toBe("urn:test:service-provider");
	const first = await call("POST", `/control-panel/api/authentication-provider/${rid}/saml-key-pair`, { validityDays: 2 });
	const cert = new X509Certificate(first.certificate);
	expect(cert.fingerprint256).toBe(first.fingerprint);
	expect(cert.checkIssued(cert)).toBe(true);
	const provider = await getProvider(providerId(rid));
	if (!provider) throw new Error("SAML provider missing");
	const data = await administration(provider);
	const privateKey = data.settings.privateKey as string;
	const [row] = await pg`select settings from authentication_provider_administration where provider_id = ${provider.id}`;
	expect(JSON.stringify(row.settings)).not.toContain(privateKey);
	expect(row.settings.privateKey.ciphertext).toBeString();
	expect(createPublicKey(privateKey).export({ type: "spki", format: "pem" })).toBe(first.publicKey);
	expect(JSON.stringify(await call("GET", `/control-panel/api/authentication-provider/${rid}`))).not.toContain(privateKey);
	await call("PUT", `/control-panel/api/authentication-provider/${rid}/keyStore`, { certificate: first.certificate, privateKey }, 204);
	const uploaded = (await administration(provider)).settings;
	expect(uploaded.keyStore).toMatchObject({ certificate: first.certificate, privateKey });
	expect(uploaded).toMatchObject({ certificate: first.certificate, fingerprint: first.fingerprint, expiresAt: cert.validTo });
	expect(uploaded.privateKey).toBeUndefined();
	const second = await call("POST", `/multipass/api/providers/v2/saml/realm/${realm}/keys`, { validityDays: 3 });
	expect(second.fingerprint).not.toBe(first.fingerprint);
	const rotated = (await administration(provider)).settings;
	expect(rotated.certificate).toBe(second.certificate);
	expect(rotated.keyStore).toBeUndefined();
	expect(createPublicKey(rotated.privateKey as string).export({ type: "spki", format: "pem" })).toBe(second.publicKey);
	await call("PUT", `/control-panel/api/authentication-provider/${rid}/keyStore`, { certificate: second.certificate, privateKey }, 400);
	expect((await administration(provider)).settings.certificate).toBe(second.certificate);
	const refreshed = await call("PUT", `/control-panel/api/authentication-provider/${rid}/refreshIdentityProviderMetadata`);
	expect(refreshed.entityId).toBe(`urn:test:${uid}:1`);
	xmlVersion = 2;
	expect((await call("POST", `/multipass/api/providers/v2/saml/realm/${realm}/metadata`)).entityId).toBe(`urn:test:${uid}:2`);
	expect((await administration(provider)).settings.identityProviderMetadata).toMatchObject({ entityId: `urn:test:${uid}:2` });
	await call("POST", "/multipass/api/providers/v2/saml/metadata", { metadata: "<!DOCTYPE foo><foo/>" }, 400);
	await call("POST", `/control-panel/api/authentication-provider/${rid}/saml-key-pair`, { validityDays: -1 }, 400);
});

test("provider routes distinguish missing resources from unsupported operations", async () => {
	const realm = `routes-${uid}`;
	const created = await call("POST", "/multipass/api/providers/v2", oidcConfig(realm));
	const provider = await byRealm(created.oidc.realm);
	if (!provider) throw new Error("provider missing after creation");
	const rid = remember(`ri.multipass..authentication-provider.${provider.id}`);
	for (const [method, path] of [
		["GET", "/control-panel/api/authentication-provider/zz-no-such-route-7f3a/leaf"],
		["PUT", `/control-panel/api/authentication-provider/${rid}/unknown`],
		["POST", `/control-panel/api/authentication-provider/${rid}/group/extra`],
		["POST", "/control-panel/api/authentication-provider/oidc/discover/extra"],
		["PUT", "/control-panel/api/authentication-provider/categories/extra"],
		["PUT", `/control-panel/api/authentication-provider/enrollment/${enrollmentRid}/oidc/discover/extra`],
		["POST", `/control-panel/api/authentication-provider/enrollment/${enrollmentRid}/create/extra`],
		["POST", `/control-panel/api/authentication-provider/enrollment/${enrollmentRid}/create-user-directory-v2-provider/extra`],
		["PUT", `/control-panel/api/authentication-provider/enrollment/${enrollmentRid}/samlIdentityProviderMetadata/extra`],
		["POST", `/control-panel/api/authentication-provider/organization/${org.rid}/create/managed-by-palantir/extra`],
		["GET", `/multipass/api/providers/v2/realm/${realm}/unknown`],
		["GET", "/multipass/api/providers/v2/me/extra"],
		["POST", "/multipass/api/providers/v2/oidc/discover/extra"],
		["POST", "/multipass/api/providers/v2/saml/metadata/extra"],
		["DELETE", "/multipass/api/providers/v2/realm/missing/extra"],
		["POST", `/multipass/api/providers/v2/oidc/realm/${realm}/jwkSet/extra`],
	]) {
		const url = new URL(`http://localhost${path}`);
		const response = await dispatch(new Request(url, { method }), url, url.pathname);
		expect(response).toBeUndefined();
	}
	expect(await call("GET", "/control-panel/api/authentication-provider/missing-provider", undefined, 404)).toMatchObject({ errorCode: "NOT_FOUND", errorName: "Default:NotFound" });
	expect(await call("GET", "/multipass/api/providers/v2/realm/missing-provider", undefined, 404)).toMatchObject({ errorCode: "NOT_FOUND", errorName: "Default:NotFound" });
	expect((await call("GET", `/control-panel/api/authentication-provider/${rid}`)).oidc.realm).toBe(realm);
});

test("provider administration rejects unauthorized mutations, conflicting realms and covers all service operations", async () => {
	const path = "/control-panel/api/authentication-provider/enrollment/ri.control-panel.main.enrollment.fossantir/create";
	const realm = `duplicate-${uid}`;
	const created = await call("POST", path, oidcConfig(realm));
	const rid = remember(created.rid);
	await call("POST", path, oidcConfig(realm), 409);
	await userContext.run({ ...fallbackUser, isAdmin: false }, () => call("DELETE", `/control-panel/api/authentication-provider/${rid}`, undefined, 403));
	expect(await getProvider(providerId(rid))).toBeDefined();
	await call("DELETE", "/control-panel/api/authentication-provider/ri.multipass..authentication-provider.password", undefined, 409);
	await call("GET", "/multipass/api/providers/v2/realm/unknown-provider", undefined, 404);
	for (const op of [
		"GET /authentication-provider/{providerRid}",
		"PUT /authentication-provider/{providerRid}",
		"DELETE /authentication-provider/{providerRid}",
		"PUT /authentication-provider/{providerRid}/enabled/{enabled}",
		"PUT /authentication-provider/{providerRid}/enrollment/{enrollmentRid}",
		"POST /authentication-provider/{providerRid}/entityId",
		"PUT /authentication-provider/{providerRid}/entityId",
		"POST /authentication-provider/{providerRid}/group",
		"DELETE /authentication-provider/{providerRid}/groups/{groupId}",
		"PUT /authentication-provider/{providerRid}/groups/{groupId}",
		"PUT /authentication-provider/{providerRid}/groups/{groupId}/attributes",
		"PUT /authentication-provider/{providerRid}/groups/{groupId}/organizations",
		"PUT /authentication-provider/{providerRid}/keyStore",
		"PUT /authentication-provider/{providerRid}/refreshIdentityProviderMetadata",
		"PUT /authentication-provider/{providerRid}/refreshJwkSet",
		"POST /authentication-provider/{providerRid}/saml-key-pair",
		"PUT /authentication-provider/{providerRid}/update-category",
		"PUT /authentication-provider/categories",
		"GET /authentication-provider/enrollment/{enrollmentRid}",
		"POST /authentication-provider/enrollment/{enrollmentRid}/create",
		"POST /authentication-provider/enrollment/{enrollmentRid}/create-user-directory-v2-provider",
		"GET /authentication-provider/enrollment/{enrollmentRid}/creation-info",
		"PUT /authentication-provider/enrollment/{enrollmentRid}/oidc/discover",
		"PUT /authentication-provider/enrollment/{enrollmentRid}/samlIdentityProviderMetadata",
		"POST /authentication-provider/oidc/discover",
		"POST /authentication-provider/organization/{organizationRid}/create/managed-by-palantir",
		"GET /providers/v2",
		"POST /providers/v2",
		"PUT /providers/v2",
		"GET /providers/v2/me",
		"POST /providers/v2/oidc/discover",
		"POST /providers/v2/oidc/realm/{realm}/jwkSet",
		"DELETE /providers/v2/realm/{realm}",
		"GET /providers/v2/realm/{realm}",
		"PUT /providers/v2/realm/{realm}",
		"POST /providers/v2/realm/{realm}/scim/token",
		"POST /providers/v2/saml/metadata",
		"POST /providers/v2/saml/realm/{realm}/keys",
		"POST /providers/v2/saml/realm/{realm}/metadata",
	]) {
		const [method, template] = op.split(" ");
		const prefix = template.startsWith("/providers/v2") ? "/multipass/api" : "/control-panel/api";
		const re = new RegExp(`^${method} ${prefix}${template.replace(/\{[^}]+\}/g, "[^/]+")}$`);
		expect([...called].some((c) => re.test(c))).toBe(true);
	}
});
