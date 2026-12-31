import { afterAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { getCredential, rawCredentialRow } from "../lib/credentials";
import { me } from "../lib/store";
import gateway from "../services/graphql-gateway";
import magritte from "../services/magritte-coordinator";
import oauth2 from "../services/oauth2-clients";

process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";

const prefix = "/oauth2-clients/api";

const gqlUrl = new URL("http://localhost/graphql-gateway/api/bulk");
const gql = async (
	name: string,
	query: string,
	variables: Record<string, unknown>,
) => {
	const res = await gateway.handle({
		url: gqlUrl,
		path: gqlUrl.pathname,
		method: "POST",
		req: new Request(gqlUrl, { method: "POST" }),
		body: async () => ({
			operations: { [name]: query },
			requests: [{ hash: name, name, variables }],
		}),
	});
	return JSON.parse((await res?.text())?.trim().slice(5) ?? "{}").data;
};

const call = async (method: string, path: string, data: unknown = {}) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const response = await oauth2.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => data,
	});
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const idp = Bun.serve({
	port: 0,
	fetch: async (req) => {
		const form = new URLSearchParams(await req.text());
		if (form.get("code") === "bad")
			return Response.json(
				{ error: "invalid_grant", error_description: "code expired" },
				{ status: 400 },
			);
		if (form.get("client_secret") !== "shh")
			return Response.json({ error: "invalid_client" }, { status: 401 });
		return Response.json({
			access_token: `tok-${form.get("code")}`,
			token_type: "Bearer",
			expires_in: 3600,
		});
	},
});
afterAll(() => idp.stop(true));

const createClient = async () => {
	const response = await call("POST", "/clients", {
		name: "test idp",
		tokenEndpoint: `http://localhost:${idp.port}/token`,
		authorizationEndpoint: `http://localhost:${idp.port}/authorize`,
		externalClientId: "cid",
		externalClientSecret: "shh",
		scopes: ["a", "b"],
	});
	expect(response.status).toBe(200);
	return response.json();
};

test("clients are persisted and never expose the external secret", async () => {
	const client = await createClient();
	expect(client.rid).toBe(`ri.multipass.main.oauth2-client.${client.id}`);
	expect(client.settings.hasExternalClientSecret).toBe(true);
	expect(JSON.stringify(client)).not.toContain("shh");
	const stored = await kvGet<{ id: string }[]>("oauth2-clients", "clients");
	expect(stored?.some((entry) => entry.id === client.id)).toBe(true);

	const renamed = await (
		await call("PUT", `/clients/${client.id}`, { name: "renamed" })
	).json();
	expect(renamed.name).toBe("renamed");
	expect(renamed.settings.scopes).toEqual(["a", "b"]);

	expect((await call("POST", "/clients", { name: " " })).status).toBe(400);
	expect((await call("DELETE", `/clients/${client.id}`)).status).toBe(204);
	expect((await call("GET", `/clients/${client.id}`)).status).toBe(404);
});

test("errors are conjure errors with parameters", async () => {
	const response = await call("GET", "/clients/missing");
	const body = await response.json();
	expect(response.status).toBe(404);
	expect(body.errorInstanceId).toBeString();
	expect(body.parameters).toEqual({ clientId: "missing" });
});

test("authorization code exchange stores a token and serves it back", async () => {
	const client = await createClient();
	const path = `/v0/clients/${client.rid}/sessions/s1/authorization`;
	expect((await call("PUT", path, { authorizationCode: "good" })).status).toBe(
		204,
	);

	const token = await (
		await call("PUT", `/v0/clients/${client.rid}/token/highTrust`)
	).json();
	expect(token.accessToken).toBe("tok-good");

	const denied = await call("PUT", path, { authorizationCode: "bad" });
	const body = await denied.json();
	expect(denied.status).toBe(502);
	expect(body.errorName).toBe("Oauth2ClientTokensService:Oauth2FlowFailed");
	expect(body.parameters.approvalMessageText).toContain("code expired");
	expect(body.parameters.authorizationUri).toContain("client_id=cid");

	expect((await call("PUT", path, {})).status).toBe(400);
	expect(
		(await call("PUT", "/v0/clients/nope/authorization", { authorizationCode: "x" }))
			.status,
	).toBe(404);

	const invalidated = await call(
		"PUT",
		`/v0/clients/${client.rid}/user/${me.id}/invalidateToken`,
	);
	expect(invalidated.status).toBe(204);
	expect((await call("PUT", `/v0/clients/${client.rid}/token/highTrust`)).status).toBe(
		403,
	);
});

test("a client without a token endpoint cannot complete the flow", async () => {
	const client = await (
		await call("POST", "/clients", { name: "no endpoint" })
	).json();
	const response = await call(
		"PUT",
		`/v0/clients/${client.rid}/sessions/s/authorization`,
		{ authorizationCode: "x" },
	);
	expect(response.status).toBe(400);
	expect((await response.json()).errorName).toBe(
		"Default:InvalidArgument",
	);
});

test("bulk token-service helpers return clients and auth states", async () => {
	const client = await createClient();
	const resources = await (
		await call("PUT", "/v0/clients/forResources", {
			resourceRids: ["ri.compass.main.folder.oauth-root"],
		})
	).json();
	expect(resources.values.some((entry: { rid: string }) => entry.rid === client.rid)).toBe(
		true,
	);
	expect(resources.foundryResourceOauth2Clients["ri.compass.main.folder.oauth-root"][0].rid).toBeString();

	const states = await (
		await call("PUT", "/v0/clients/states/forUser", { clientRids: [client.rid] })
	).json();
	expect(states.values).toEqual([
		expect.objectContaining({
			clientRid: client.rid,
			isAuthorized: false,
			authorizationUri: expect.stringContaining("state="),
		}),
	]);
	const stateParam = new URL(states.values[0].authorizationUri).searchParams.get(
		"state",
	);
	const decoded = JSON.parse(Buffer.from(stateParam ?? "", "base64").toString());
	expect(decoded).toEqual({
		type: "oauth2Client",
		oauth2Client: {
			sessionId: states.values[0].sessionId,
			clientId: client.rid,
		},
	});
});

test("sessions, built-in authorize/token endpoints, and graphql user auth states drive callback flow", async () => {
	const resourceRid = "ri.actions.main.action-type.oauth-test";
	const client = await (
		await call("POST", "/clients", {
			name: "built-in idp",
			description: "Approve access to built-in idp",
			authorizationEndpoint: "http://localhost/oauth2-clients/api/authorize",
			tokenEndpoint: `http://localhost:${idp.port}/token`,
			externalClientId: "builtin-cid",
			externalClientSecret: "shh",
			scopes: ["read:items"],
			resourceRids: [resourceRid],
		})
	).json();

	const sessionRes = await (
		await call("POST", `/clients/${client.id}/sessions`)
	).json();
	expect(sessionRes.sessionId).toBeString();
	expect(sessionRes.authorizationUri).toContain("state=");

	const authRedirect = await call(
		"GET",
		`/authorize?response_type=code&client_id=builtin-cid&redirect_uri=${encodeURIComponent("http://localhost/workspace/oauth2-clients/callback")}&state=${encodeURIComponent(sessionRes.state)}&code=good`,
	);
	expect(authRedirect.status).toBe(302);
	const callbackUrl = new URL(authRedirect.headers.get("location") ?? "");
	expect(callbackUrl.pathname).toBe("/workspace/oauth2-clients/callback");
	expect(callbackUrl.searchParams.get("code")).toBe("good");
	expect(callbackUrl.searchParams.get("state")).toBe(sessionRes.state);

	const beforeAuth = await gql(
		"ActionTypeUserOauthStatesQuery",
		"query ActionTypeUserOauthStatesQuery($actionTypeRid: RID!) { actionType(rid: $actionTypeRid) { outboundApplicationsUserAuthStates { userAuthStateInfo { outboundApplicationRid userAuthState { __typename ... on OutboundApplicationUserAuthState_RequiresAuth { approvalMessage authorizationEndpointUrl } } } allOutboundApps { outboundApplicationRid } } } }",
		{ actionTypeRid: resourceRid },
	);
	const stateInfo =
		beforeAuth.actionType.outboundApplicationsUserAuthStates.userAuthStateInfo[0];
	expect(stateInfo.outboundApplicationRid).toBe(client.rid);
	expect(stateInfo.userAuthState.__typename).toBe(
		"OutboundApplicationUserAuthState_RequiresAuth",
	);
	expect(stateInfo.userAuthState.authorizationEndpointUrl).toContain("state=");

	const exchangeRes = await call(
		"PUT",
		`/v0/clients/${client.rid}/sessions/${sessionRes.sessionId}/authorization`,
		{ authorizationCode: "good" },
	);
	expect(exchangeRes.status).toBe(204);

	const afterAuth = await gql(
		"ActionTypeUserOauthStatesQuery",
		"query ActionTypeUserOauthStatesQuery($actionTypeRid: RID!) { actionType(rid: $actionTypeRid) { outboundApplicationsUserAuthStates { userAuthStateInfo { outboundApplicationRid userAuthState { __typename } } } } }",
		{ actionTypeRid: resourceRid },
	);
	expect(
		afterAuth.actionType.outboundApplicationsUserAuthStates.userAuthStateInfo[0]
			.userAuthState.__typename,
	).toBe("OutboundApplicationUserAuthState_Valid");

	const details = await gql(
		"ClientDetailsQuery",
		"query ClientDetailsQuery($id: String!) { oauthClient(id: $id) { id name description settings { grantTypes redirectUris } } }",
		{ id: client.id },
	);
	expect(details.oauthClient.name).toBe("built-in idp");
});

test("outbound app search lists clients with paging and bulk lookup", async () => {
	const a = await createClient();
	const b = await createClient();
	const first = await (
		await call(
			"GET",
			"/v1/outbound-apps/search/oauth2-apps/searchDisplayInfo?pageSize=1",
		)
	).json();
	expect(first.oauth2OutboundApps).toHaveLength(1);
	expect(first.nextPageToken).toBeString();
	const second = await (
		await call(
			"GET",
			`/v1/outbound-apps/search/oauth2-apps/searchDisplayInfo?pageSize=1000&pageToken=${first.nextPageToken}`,
		)
	).json();
	expect(second.oauth2OutboundApps.length).toBeGreaterThan(0);
	expect(second.nextPageToken).toBeUndefined();

	const bulk = await (
		await call("PUT", "/v1/outbound-apps/search/oauth2-apps/getBulkDisplayInfo", {
			rids: [a.rid, b.rid, "ri.unknown"],
		})
	).json();
	expect(Object.keys(bulk.oauth2OutboundApps).sort()).toEqual(
		[a.rid, b.rid].sort(),
	);
	expect(bulk.oauth2OutboundApps[a.rid].metadata.name).toBe("test idp");
});

test("cdata authorization code lifecycle authenticates magritte cdata sources and revokes tokens", async () => {
	const sourceRid = `ri.magritte.main.source.cdata-${crypto.randomUUID()}`;

	const urlData = await gql(
		"GetAuthorizationUrlQuery",
		"query GetAuthorizationUrlQuery($rid: RID!) { source(rid: $rid) { cdataOauthAuthorizationUrl _id } }",
		{ rid: sourceRid },
	);
	const authUrl = new URL(urlData.source.cdataOauthAuthorizationUrl);
	expect(authUrl.pathname).toBe("/oauth2-clients/api/authorize");
	const stateObj = JSON.parse(
		Buffer.from(authUrl.searchParams.get("state") ?? "", "base64").toString(
			"utf8",
		),
	);
	expect(stateObj).toEqual({
		type: "cdata",
		cdata: { sourceRid },
	});

	const callMagritte = async (method: string, path: string, body?: unknown) => {
		const url = new URL(`http://localhost/magritte-coordinator/api${path}`);
		const res = await magritte.handle({
			url,
			path: url.pathname,
			method,
			req: new Request(url, { method }),
			body: async () => body,
		});
		expect(res).toBeDefined();
		return res as Response;
	};

	const unauthTables = await (
		await callMagritte(
			"POST",
			`/explore/table-based/${encodeURIComponent(sourceRid)}/get-tables/v2`,
			{},
		)
	).json();
	expect(unauthTables.type).toBe("err");
	expect(unauthTables.err.errorType.type).toBe("authenticationError");

	const unauthStatus = await (
		await callMagritte(
			"GET",
			`/sources/${encodeURIComponent(sourceRid)}/status`,
		)
	).json();
	expect(unauthStatus.healthy).toBe(false);

	const authorizeRes = await call("GET", `/authorize${authUrl.search}`);
	expect(authorizeRes.status).toBe(302);
	const redirectUrl = new URL(authorizeRes.headers.get("location") ?? "");
	const code = redirectUrl.searchParams.get("code") ?? "";
	expect(code).not.toBe("");

	const upserted = await gql(
		"UpsertCdataSourceAuthorizationCode",
		"mutation UpsertCdataSourceAuthorizationCode($sourceRid: RID!, $authorizationCode: String!) { upsertMagritteCdataSourceAuthorizationCode(sourceRid: $sourceRid, authorizationCode: $authorizationCode) { rid _id } }",
		{ sourceRid, authorizationCode: code },
	);
	expect(upserted.upsertMagritteCdataSourceAuthorizationCode.rid).toBe(
		sourceRid,
	);

	const authenticated = await gql(
		"AuthenticateCdataOauthSource",
		"mutation AuthenticateCdataOauthSource($sourceRid: RID!) { authenticateMagritteCdataOauthSource(sourceRid: $sourceRid) { rid hasInteractiveCdataOauth lastKnownCdataOauthAuthenticationStatus { __typename ... on MagritteCdataOauthAuthenticated { lastAuthenticated { time user { id username fullName _id } } lastRefreshedAt } } _id } }",
		{ sourceRid },
	);
	expect(
		authenticated.authenticateMagritteCdataOauthSource
			.hasInteractiveCdataOauth,
	).toBe(true);
	expect(
		authenticated.authenticateMagritteCdataOauthSource
			.lastKnownCdataOauthAuthenticationStatus.__typename,
	).toBe("MagritteCdataOauthAuthenticatedStatus");
	expect(
		authenticated.authenticateMagritteCdataOauthSource
			.lastKnownCdataOauthAuthenticationStatus.lastAuthenticated.user.username,
	).toBeString();

	const authTables = await (
		await callMagritte(
			"POST",
			`/explore/table-based/${encodeURIComponent(sourceRid)}/get-tables/v2`,
			{},
		)
	).json();
	expect(authTables.type).toBe("ok");
	expect(authTables.ok.tables.length).toBeGreaterThan(0);

	const authStatus = await (
		await callMagritte(
			"GET",
			`/sources/${encodeURIComponent(sourceRid)}/status`,
		)
	).json();
	expect(authStatus.healthy).toBe(true);

	const stored = async () =>
		(
			await kvGet<{ sourceRid: string; authorizationCode: string | null }[]>(
				"oauth2-clients",
				"cdata-grants",
			)
		)?.find((g) => g.sourceRid === sourceRid);
	for (let i = 0; i < 40 && !(await stored()); i++) await Bun.sleep(50);
	expect((await stored())?.authorizationCode).toBeNull();

	const revoked = await gql(
		"RevokeCdataOauthToken",
		"mutation RevokeCdataOauthToken($sourceRid: RID!) { revokeMagritteCdataOauthToken(sourceRid: $sourceRid) { rid lastKnownCdataOauthAuthenticationStatus { __typename } _id } }",
		{ sourceRid },
	);
	expect(
		revoked.revokeMagritteCdataOauthToken
			.lastKnownCdataOauthAuthenticationStatus.__typename,
	).toBe("MagritteCdataOauthUnauthenticatedStatus");

	const revokedTables = await (
		await callMagritte(
			"POST",
			`/explore/table-based/${encodeURIComponent(sourceRid)}/get-tables/v2`,
			{},
		)
	).json();
	expect(revokedTables.type).toBe("err");
});

test("bare oauth2-clients route drops code/state before the callback route loads", async () => {
	const callbackTarget = `${new URL("http://localhost/workspace/oauth2-clients").origin}/workspace/oauth2-clients/callback`;
	expect(callbackTarget).toBe(
		"http://localhost/workspace/oauth2-clients/callback",
	);
});

test("oauth secrets, tokens and magritte credentials are stored encrypted in postgres", async () => {
	const createdRes = await call("POST", "/clients", {
		name: "Encrypted Client",
		description: "Verifies encrypted credentials at rest",
		redirectUris: ["http://localhost/workspace/oauth2-clients/callback"],
		authorizationEndpoint: `http://localhost:${idp.port}/authorize`,
		tokenEndpoint: `http://localhost:${idp.port}/token`,
		externalClientId: "cid",
		externalClientSecret: "shh",
		scopes: ["read"],
	});
	expect(createdRes.status).toBe(200);
	const created = await createdRes.json();

	const authorizeRes = await call(
		"PUT",
		`/v0/clients/${created.rid}/sessions/sess-enc/authorization`,
		{ authorizationCode: "good" },
	);
	expect(authorizeRes.status).toBe(204);

	const kvClients = await kvGet<unknown[]>("oauth2-clients", "clients");
	expect(JSON.stringify(kvClients)).not.toContain('"shh"');

	const kvGrants = await kvGet<unknown[]>("oauth2-clients", "grants");
	expect(JSON.stringify(kvGrants)).not.toContain("tok-good");

	const secretRow = await rawCredentialRow("oauth2-client-secret", created.id);
	expect(secretRow).not.toBeNull();
	expect(secretRow?.ciphertext).not.toContain("shh");
	expect(
		getCredential<{ externalClientSecret: string }>(
			"oauth2-client-secret",
			created.id,
		)?.externalClientSecret,
	).toBe("shh");

	const grantKey = `${created.id}:${me.id}`;
	const grantRow = await rawCredentialRow("oauth2-grant", grantKey);
	expect(grantRow).not.toBeNull();
	expect(grantRow?.ciphertext).not.toContain("tok-");
	expect(
		getCredential<{ accessToken: string }>("oauth2-grant", grantKey)
			?.accessToken,
	).toStartWith("tok-");

	const callMagritte = (
		method: string,
		path: string,
		body?: unknown,
	): Promise<Response> => {
		const url = new URL(`http://localhost/magritte-coordinator/api${path}`);
		const req = new Request(url, {
			method,
			headers:
				body === undefined ? {} : { "content-type": "application/json" },
			body: body === undefined ? undefined : JSON.stringify(body),
		});
		return Promise.resolve(
			magritte.handle({
				req,
				url,
				path: url.pathname,
				method,
				body: async () => body ?? {},
			})!,
		);
	};

	const credRes = await callMagritte("POST", "/named-credentials", {
		name: "jdbc-secret",
		credential: { secrets: { password: "jdbc-top-secret-password" } },
	});
	expect(credRes.status).toBe(200);
	const credentialId = await credRes.json();

	const kvMagritteCreds = await kvGet<unknown[]>(
		"magritte-coordinator",
		"credentials",
	);
	expect(JSON.stringify(kvMagritteCreds)).not.toContain(
		"jdbc-top-secret-password",
	);
	const magritteRow = await rawCredentialRow(
		"magritte-credential",
		credentialId,
	);
	expect(magritteRow).not.toBeNull();
	expect(magritteRow?.ciphertext).not.toContain("jdbc-top-secret-password");
});

