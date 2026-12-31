import { kvGet, kvWriter } from "../db";
import {
	deleteCredential,
	getCredential,
	listCredentials,
	putCredential,
} from "../lib/credentials";
import { publicOrigin } from "../lib/auth";
import { assertPublicUrl } from "../lib/egress";
import { currentUser, hasCurrentOrganizationRole } from "../lib/current-user";
import { me, now } from "../lib/store";
import { permissionDenied } from "../lib/conjure";
import { type Ctx, json, type Service } from "../router";

type Settings = {
	redirectUris: string[];
	clientUser: null;
	authorizationEndpoint: string | null;
	tokenEndpoint: string | null;
	externalClientId: string | null;
	scopes: string[];
	resourceRids?: string[];
};

type Client = {
	id: string;
	rid: string;
	name: string;
	description: string;
	hasThirdPartyApplication: boolean;
	createdBy: string;
	createdAt: string;
	updatedAt: string;
	settings: Settings;
};

type StoredClient = Client & { externalClientSecret?: string; organizationRid?: string };

type Grant = {
	clientId: string;
	userId: string;
	sessionId: string | null;
	accessToken: string;
	refreshToken: string | null;
	tokenType: string;
	scope: string | null;
	expiresAt: string | null;
	authorizedAt: string;
};

type OAuthSession = {
	sessionId: string;
	clientId: string;
	userId: string;
	state: string;
	createdAt: string;
};

type CdataGrant = {
	sourceRid: string;
	userId: string;
	authorizationCode: string | null;
	accessToken?: string | null;
	refreshToken?: string | null;
	authorizedAt: string;
	authenticatedAt?: string | null;
	lastRefreshedAt?: string | null;
};

const prefix = "/oauth2-clients/api";
const ridPrefix = "ri.multipass.main.oauth2-client.";
const callbackPath = "/workspace/oauth2-clients/callback";
const cid = (value: string) =>
	Buffer.from(`fossantir:${value}`).toString("base64");

const rawClients =
	(await kvGet<StoredClient[]>("oauth2-clients", "clients")) ?? [];
const clients = new Map<string, StoredClient>();
let migratedClientSecrets = false;
for (const client of rawClients) {
	const storedSecret = getCredential<{ externalClientSecret: string }>(
		"oauth2-client-secret",
		client.id,
	)?.externalClientSecret;
	if (!storedSecret && client.externalClientSecret) {
		await putCredential("oauth2-client-secret", client.id, {
			externalClientSecret: client.externalClientSecret,
		});
		migratedClientSecrets = true;
	}
	const secret = storedSecret ?? client.externalClientSecret;
	clients.set(client.id, {
		...client,
		...(secret !== undefined ? { externalClientSecret: secret } : {}),
	});
}

const grants = new Map<string, Grant>(
	listCredentials<Grant>("oauth2-grant").map(({ id, value }) => [id, value]),
);
let migratedGrants = false;
for (const legacy of (await kvGet<Grant[]>("oauth2-clients", "grants")) ?? []) {
	const key = `${legacy.clientId}:${legacy.userId}`;
	if (!grants.has(key) && legacy.accessToken) {
		grants.set(key, legacy);
		await putCredential("oauth2-grant", key, legacy);
		migratedGrants = true;
	} else if (legacy.accessToken || legacy.refreshToken) {
		migratedGrants = true;
	}
}

const sessions = new Map<string, OAuthSession>(
	((await kvGet<OAuthSession[]>("oauth2-clients", "sessions")) ?? []).map(
		(session) => [session.sessionId, session],
	),
);

const cdataGrants = new Map<string, CdataGrant>(
	listCredentials<CdataGrant>("oauth2-cdata-grant").map(({ id, value }) => [
		id,
		value,
	]),
);
let migratedCdataGrants = false;
for (const legacy of (await kvGet<CdataGrant[]>(
	"oauth2-clients",
	"cdata-grants",
)) ?? []) {
	const key = `${legacy.sourceRid}:${legacy.userId}`;
	if (!cdataGrants.has(key) && (legacy.authorizationCode || legacy.accessToken)) {
		cdataGrants.set(key, legacy);
		await putCredential("oauth2-cdata-grant", key, legacy);
		migratedCdataGrants = true;
	} else if (
		legacy.authorizationCode ||
		legacy.accessToken ||
		legacy.refreshToken
	) {
		migratedCdataGrants = true;
	}
}

const saveClients = kvWriter("oauth2-clients", "clients", () =>
	[...clients.values()].map(
		({ externalClientSecret: _secret, ...client }) => client,
	),
);
const saveGrants = kvWriter("oauth2-clients", "grants", () =>
	[...grants.values()].map(
		({ accessToken: _access, refreshToken: _refresh, ...meta }) => meta,
	),
);
const saveSessions = kvWriter("oauth2-clients", "sessions", () => [
	...sessions.values(),
]);
const saveCdataGrants = kvWriter("oauth2-clients", "cdata-grants", () =>
	[...cdataGrants.values()].map(
		({
			authorizationCode: _code,
			accessToken: _access,
			refreshToken: _refresh,
			...meta
		}) => ({
			...meta,
			authorizationCode: null,
		}),
	),
);

if (migratedClientSecrets) await saveClients();
if (migratedGrants) await saveGrants();
if (migratedCdataGrants) await saveCdataGrants();

const conjureError = (
	status: number,
	errorCode: string,
	errorName: string,
	parameters: Record<string, unknown> = {},
) =>
	json(
		{
			errorCode,
			errorName,
			errorInstanceId: crypto.randomUUID(),
			parameters,
		},
		{ status },
	);

const invalid = (name: string, parameters: Record<string, unknown> = {}) =>
	conjureError(400, "INVALID_ARGUMENT", name, parameters);

const clientIdOf = (value: string) =>
	value.startsWith(ridPrefix) ? value.slice(ridPrefix.length) : value;

const view = ({ externalClientSecret, ...client }: StoredClient): Client => ({
	...client,
	settings: {
		...client.settings,
		hasExternalClientSecret: externalClientSecret !== undefined,
	} as Settings,
});

const isStringArray = (value: unknown): value is string[] =>
	Array.isArray(value) && value.every((item) => typeof item === "string");

const isHttpUrl = (value: unknown) =>
	typeof value === "string" &&
	URL.canParse(value) &&
	["http:", "https:"].includes(new URL(value).protocol);

const optionalUrl = (value: unknown) =>
	value === undefined || value === null || isHttpUrl(value);

const optionalString = (value: unknown) =>
	value === undefined || value === null || typeof value === "string";

const validClientInput = (input: Record<string, unknown> | undefined) =>
	typeof input?.name === "string" &&
	input.name.trim() !== "" &&
	(input.redirectUris === undefined || isStringArray(input.redirectUris)) &&
	(input.scopes === undefined || isStringArray(input.scopes)) &&
	(input.resourceRids === undefined || isStringArray(input.resourceRids)) &&
	(input.description === undefined || typeof input.description === "string") &&
	optionalUrl(input.authorizationEndpoint) &&
	optionalUrl(input.tokenEndpoint) &&
	optionalString(input.externalClientId) &&
	optionalString(input.externalClientSecret);

const applyInput = (
	base: StoredClient,
	input: Record<string, unknown>,
): StoredClient => {
	const next: StoredClient = {
		...base,
		name: String(input.name).trim(),
		description: (input.description as string | undefined) ?? base.description,
		updatedAt: now(),
		settings: {
			...base.settings,
			redirectUris:
				(input.redirectUris as string[] | undefined) ??
				base.settings.redirectUris,
			scopes: (input.scopes as string[] | undefined) ?? base.settings.scopes,
			resourceRids:
				(input.resourceRids as string[] | undefined) ??
				base.settings.resourceRids,
			authorizationEndpoint:
				input.authorizationEndpoint === undefined
					? base.settings.authorizationEndpoint
					: ((input.authorizationEndpoint as string | null) ?? null),
			tokenEndpoint:
				input.tokenEndpoint === undefined
					? base.settings.tokenEndpoint
					: ((input.tokenEndpoint as string | null) ?? null),
			externalClientId:
				input.externalClientId === undefined
					? base.settings.externalClientId
					: ((input.externalClientId as string | null) ?? null),
		},
	};
	if (typeof input.externalClientSecret === "string")
		next.externalClientSecret = input.externalClientSecret || undefined;
	if (input.externalClientSecret === null) next.externalClientSecret = undefined;
	return next;
};

const listPage = (ctx: Ctx) => {
	const size = Number(ctx.url.searchParams.get("pageSize") ?? 100);
	const offset = Number(ctx.url.searchParams.get("pageToken") ?? 0);
	if (
		!Number.isInteger(size) ||
		size < 1 ||
		size > 1000 ||
		!Number.isInteger(offset) ||
		offset < 0
	)
		return undefined;
	return { size, offset };
};

const outboundApp = (client: StoredClient) => ({
	rid: client.rid,
	metadata: { name: client.name, description: client.description },
});

const encodeState = (clientRid: string, sessionId: string) =>
	Buffer.from(
		JSON.stringify({
			type: "oauth2Client",
			oauth2Client: { sessionId, clientId: clientRid },
		}),
	).toString("base64");

const createSession = (client: StoredClient, userId = me.id): OAuthSession => {
	const sessionId = crypto.randomUUID();
	const session: OAuthSession = {
		sessionId,
		clientId: client.id,
		userId,
		state: encodeState(client.rid, sessionId),
		createdAt: now(),
	};
	sessions.set(sessionId, session);
	void saveSessions();
	return session;
};

const sessionFor = (client: StoredClient, userId = me.id): OAuthSession => {
	for (const session of sessions.values())
		if (session.clientId === client.id && session.userId === userId)
			return session;
	return createSession(client, userId);
};

const redirectUriForOrigin = (client: StoredClient, origin: string) =>
	client.settings.redirectUris[0] ?? `${origin}${callbackPath}`;

const redirectUriFor = (client: StoredClient, ctx: Ctx) =>
	redirectUriForOrigin(client, ctx.url.origin);

const authorizationUriForOrigin = (
	client: StoredClient,
	origin: string,
	session = sessionFor(client),
) => {
	const redirect = redirectUriForOrigin(client, origin);
	const endpoint =
		client.settings.authorizationEndpoint ?? `${origin}${prefix}/authorize`;
	const url = new URL(endpoint);
	url.searchParams.set("response_type", "code");
	url.searchParams.set(
		"client_id",
		client.settings.externalClientId ?? client.id,
	);
	url.searchParams.set("redirect_uri", redirect);
	if (client.settings.scopes.length)
		url.searchParams.set("scope", client.settings.scopes.join(" "));
	url.searchParams.set("state", session.state);
	return url.toString();
};

const authorizationUriFor = (
	client: StoredClient,
	ctx: Ctx,
	session?: OAuthSession,
) => authorizationUriForOrigin(client, ctx.url.origin, session);

const exchange = async (client: StoredClient, code: string, ctx: Ctx) => {
	const tokenEndpoint = client.settings.tokenEndpoint;
	if (!tokenEndpoint) return { notConfigured: true as const };
	const form = new URLSearchParams({
		grant_type: "authorization_code",
		code,
		redirect_uri: redirectUriFor(client, ctx),
	});
	if (client.settings.externalClientId)
		form.set("client_id", client.settings.externalClientId);
	if (client.externalClientSecret)
		form.set("client_secret", client.externalClientSecret);
	const authorizationUri = authorizationUriFor(client, ctx);
	const sameOrigin = new URL(tokenEndpoint).origin === ctx.url.origin;
	const headers: Record<string, string> = {
		"content-type": "application/x-www-form-urlencoded",
		accept: "application/json",
	};
	if (sameOrigin) {
		const cookie = ctx.req.headers.get("cookie");
		const auth = ctx.req.headers.get("authorization");
		if (cookie) headers.cookie = cookie;
		if (auth) headers.authorization = auth;
	}
	let response: Response;
	try {
		if (!sameOrigin) await assertPublicUrl(tokenEndpoint);
		response = await fetch(tokenEndpoint, {
			method: "POST",
			headers,
			body: form,
			redirect: "manual",
			signal: AbortSignal.timeout(10_000),
		});
	} catch (error) {
		return {
			failure: conjureError(
				502,
				"INTERNAL",
				"Oauth2ClientTokensService:UnexpectedResponseFromOauth2Server",
				{
					authorizationUri,
					approvalMessageText: `The authorization server at ${tokenEndpoint} could not be reached: ${(error as Error).message}`,
				},
			),
		};
	}
	const payload = (await response.json().catch(() => undefined)) as
		| Record<string, unknown>
		| undefined;
	if (!response.ok || typeof payload?.access_token !== "string") {
		const reason =
			typeof payload?.error_description === "string"
				? payload.error_description
				: typeof payload?.error === "string"
					? payload.error
					: `HTTP ${response.status}`;
		return {
			failure: conjureError(
				502,
				"INTERNAL",
				payload && typeof payload.error === "string"
					? "Oauth2ClientTokensService:Oauth2FlowFailed"
					: "Oauth2ClientTokensService:UnexpectedResponseFromOauth2Server",
				{
					authorizationUri,
					approvalMessageText: `The authorization server rejected the authorization code: ${reason}`,
				},
			),
		};
	}
	const expiresIn = Number(payload.expires_in);
	return {
		token: {
			accessToken: payload.access_token,
			refreshToken:
				typeof payload.refresh_token === "string" ? payload.refresh_token : null,
			tokenType:
				typeof payload.token_type === "string" ? payload.token_type : "Bearer",
			scope: typeof payload.scope === "string" ? payload.scope : null,
			expiresAt: Number.isFinite(expiresIn)
				? new Date(Date.now() + expiresIn * 1000).toISOString()
				: null,
		},
	};
};

const denied = (parameters: Record<string, unknown> = {}) =>
	permissionDenied("Default:PermissionDenied", parameters);

const canManageClients = () =>
	hasCurrentOrganizationRole("organization-application-builder");

const redirectAllowed = (redirect: string, ctx: Ctx) => {
	const target = new URL(redirect);
	if (target.origin === ctx.url.origin) return true;
	if (target.origin === publicOrigin(ctx.req)) return true;
	if (target.href === `http://localhost:5173${callbackPath}`) return true;
	return [...clients.values()].some((client) =>
		client.settings.redirectUris.includes(redirect),
	);
};

const clientNotFound = (clientRid: string) =>
	conjureError(
		404,
		"NOT_FOUND",
		"Default:NotFound",
		{ clientRid },
	);

const canManage = (client: StoredClient) => {
	const user = currentUser();
	if (client.createdBy !== user.id && !user.isAdmin) return false;
	return canManageClients();
};

const activeGrant = (client: StoredClient, userId: string) => {
	const grant = grants.get(`${client.id}:${userId}`);
	if (!grant || (grant.expiresAt && Date.parse(grant.expiresAt) <= Date.now()))
		return undefined;
	return grant;
};

const tokenFor = (clientRef: string, userId: string) => {
	if (userId !== currentUser().id)
		return denied({ clientRid: clientRef, userId });
	const client = clients.get(clientIdOf(clientRef));
	if (!client) return clientNotFound(clientRef);
	const grant = activeGrant(client, userId);
	if (!grant)
		return conjureError(
			403,
			"PERMISSION_DENIED",
			"Default:PermissionDenied",
			{ clientRid: client.rid, userId },
		);
	return json({
		accessToken: grant.accessToken,
		tokenType: grant.tokenType,
		expiresAt: grant.expiresAt,
	});
};

const stringValues = (value: unknown) => {
	if (isStringArray(value)) return value;
	if (typeof value === "object" && value !== null) {
		for (const key of ["clientRids", "resourceRids", "rids", "values"]) {
			const item = (value as Record<string, unknown>)[key];
			if (isStringArray(item)) return item;
		}
	}
	return [];
};

const clientsForResource = (resourceRid: string): StoredClient[] => {
	const all = [...clients.values()];
	const scoped = all.filter((client) =>
		client.settings.resourceRids?.includes(resourceRid),
	);
	return scoped.length ? scoped : all;
};

const approvalMessageFor = (client: StoredClient) =>
	client.description || `Allow Foundry to access ${client.name} on your behalf?`;

const authStateFor = (client: StoredClient, ctx: Ctx, userId = me.id) => {
	const session = sessionFor(client, userId);
	return {
		clientRid: client.rid,
		oauth2ClientRid: client.rid,
		sessionId: session.sessionId,
		state: session.state,
		userId,
		isAuthorized: activeGrant(client, userId) !== undefined,
		authorizationUri: authorizationUriFor(client, ctx, session),
		approvalMessageText: approvalMessageFor(client),
	};
};

const authorize = async (
	ctx: Ctx,
	clientRef: string,
	sessionId: string | null,
) => {
	const client = clients.get(clientIdOf(clientRef));
	if (!client) return clientNotFound(clientRef);
	const existingSession = sessionId ? sessions.get(sessionId) : undefined;
	if (
		existingSession &&
		(existingSession.userId !== currentUser().id ||
			existingSession.clientId !== client.id)
	)
		return denied({ clientRid: client.rid });
	const input = await ctx.body();
	const code = input?.authorizationCode;
	if (typeof code !== "string" || code === "")
		return invalid("Default:InvalidArgument", {
			clientRid: client.rid,
		});
	const result = await exchange(client, code, ctx);
	if ("notConfigured" in result)
		return invalid("Default:InvalidArgument", {
			clientRid: client.rid,
			reason: "the client has no token endpoint configured",
		});
	if ("failure" in result) return result.failure;
	const userId = currentUser().id;
	if (sessionId && existingSession) {
		sessions.delete(sessionId);
		await saveSessions();
	}
	const grantKey = `${client.id}:${userId}`;
	const grant: Grant = {
		clientId: client.id,
		userId,
		sessionId,
		...result.token,
		authorizedAt: now(),
	};
	grants.set(grantKey, grant);
	await Promise.all([
		putCredential("oauth2-grant", grantKey, grant),
		saveGrants(),
	]);
	return new Response(null, { status: 204 });
};

export const outboundApplicationsUserAuthStatesFor = (
	resourceRid: string,
	origin = "http://localhost:5173",
) => {
	const linked = clientsForResource(resourceRid);
	return {
		__typename: "OutboundApplicationUserAuthStates",
		_id: cid(`OutboundApplicationUserAuthStates:${resourceRid}`),
		userAuthStateInfo: linked.map((client) => {
			const authorized = activeGrant(client, me.id) !== undefined;
			const session = sessionFor(client, me.id);
			return {
				__typename: "OutboundApplicationUserAuthStateInfo",
				_id: cid(
					`OutboundApplicationUserAuthStateInfo:${resourceRid}:${client.rid}`,
				),
				outboundApplicationRid: client.rid,
				userAuthState: authorized
					? {
							__typename: "OutboundApplicationUserAuthState_Valid",
						}
					: {
							__typename: "OutboundApplicationUserAuthState_RequiresAuth",
							approvalMessage: approvalMessageFor(client),
							authorizationEndpointUrl: authorizationUriForOrigin(
								client,
								origin,
								session,
							),
						},
			};
		}),
		allOutboundApps: linked.map((client) => ({
			__typename: "OutboundApplicationWithoutUserAuthState",
			_id: cid(`OutboundApplicationWithoutUserAuthState:${client.rid}`),
			outboundApplicationRid: client.rid,
		})),
	};
};

const encodeCdataState = (sourceRid: string) =>
	Buffer.from(
		JSON.stringify({
			type: "cdata",
			cdata: { sourceRid },
		}),
	).toString("base64");

export const cdataAuthorizationUrlFor = (
	sourceRid: string,
	origin = "http://localhost:5173",
) => {
	const url = new URL(`${origin}${prefix}/authorize`);
	url.searchParams.set("response_type", "code");
	url.searchParams.set("client_id", sourceRid);
	url.searchParams.set("redirect_uri", `${origin}${callbackPath}`);
	url.searchParams.set("state", encodeCdataState(sourceRid));
	return url.toString();
};

export const cdataGrantFor = (sourceRid: string, userId = me.id) =>
	cdataGrants.get(`${sourceRid}:${userId}`);

export const isCdataSourceAuthenticated = (
	sourceRid: string,
	userId = me.id,
) => {
	const grant = cdataGrantFor(sourceRid, userId);
	return Boolean(grant && (grant.accessToken || grant.authorizationCode));
};

export const cdataOauthStatusFor = (sourceRid: string, userId = me.id) => {
	const grant = cdataGrantFor(sourceRid, userId);
	if (grant && (grant.accessToken || grant.authorizationCode)) {
		const timestamp = grant.authenticatedAt ?? grant.authorizedAt;
		return {
			__typename: "MagritteCdataOauthAuthenticatedStatus",
			_id: cid(`MagritteCdataOauthAuthenticatedStatus:${sourceRid}`),
			lastAuthenticated: {
				__typename: "UserAndTime",
				time: timestamp,
				user: {
					__typename: "User",
					id: grant.userId,
					username: me.username,
					fullName: me.displayName,
					displayName: me.displayName,
					_id: cid(`User:${grant.userId}`),
				},
			},
			lastRefreshedAt: grant.lastRefreshedAt ?? timestamp,
		};
	}
	return {
		__typename: "MagritteCdataOauthUnauthenticatedStatus",
		_id: cid(`MagritteCdataOauthUnauthenticatedStatus:${sourceRid}`),
	};
};

export const cdataSourceFieldsFor = (
	sourceRid: string,
	origin = "http://localhost:5173",
) => ({
	hasInteractiveCdataOauth: true,
	cdataOauthAuthorizationUrl: cdataAuthorizationUrlFor(sourceRid, origin),
	lastKnownCdataOauthAuthenticationStatus: cdataOauthStatusFor(sourceRid),
});

export const oauth2Resolvers = {
	oauthClient: (args: Record<string, unknown>) => {
		const id = clientIdOf(String(args.id ?? ""));
		const client = clients.get(id);
		if (!client) return null;
		return {
			__typename: "OAuthClient",
			_id: cid(`OAuthClient:${client.id}`),
			id: client.id,
			name: client.name,
			description: client.description,
			logoUrl: null,
			hasThirdPartyApplication: client.hasThirdPartyApplication,
			thirdPartyApplication: null,
			organization: {
				__typename: "Organization",
				rid: "ri.multipass..organization.fossantir",
				name: "Fossantir",
				_id: cid("Organization:ri.multipass..organization.fossantir"),
			},
			settings: {
				__typename: "OAuthClientSettings",
				_id: cid(`OAuthClientSettings:${client.id}`),
				grantTypes: ["AUTHORIZATION_CODE", "REFRESH_TOKEN"],
				redirectUris: client.settings.redirectUris,
				type: "CONFIDENTIAL",
				allowedOrganizations: [],
				clientUser: {
					__typename: "User",
					id: me.id,
					username: me.username,
					fullName: me.displayName,
					_id: cid(`User:${me.id}`),
				},
			},
		};
	},
	webhook: (args: Record<string, unknown>) => {
		const rid = String(args.rid ?? "");
		if (!rid) return null;
		return {
			__typename: "Webhook",
			_id: cid(`Webhook:${rid}`),
			rid,
			version: (versionArgs: Record<string, unknown>) => {
				const version = Number(versionArgs.version ?? 1);
				return {
					__typename: "WebhookVersion",
					_id: cid(`WebhookVersion:${rid}:${version}`),
					version,
					outboundApplicationsUserAuthStates:
						outboundApplicationsUserAuthStatesFor(rid),
				};
			},
		};
	},
	upsertMagritteCdataSourceAuthorizationCode: (
		args: Record<string, unknown>,
	) => {
		const sourceRid = String(args.sourceRid ?? "");
		const code = String(args.authorizationCode ?? "");
		if (!code || !sourceRid.startsWith("ri.")) return null;
		const timestamp = now();
		const key = `${sourceRid}:${me.id}`;
		const grant: CdataGrant = {
			sourceRid,
			userId: me.id,
			authorizationCode: code,
			accessToken: `cdata-tok-${code}`,
			refreshToken: `cdata-refresh-${code}`,
			authorizedAt: timestamp,
			authenticatedAt: timestamp,
			lastRefreshedAt: timestamp,
		};
		cdataGrants.set(key, grant);
		void putCredential("oauth2-cdata-grant", key, grant);
		void saveCdataGrants();
		return {
			__typename: "MagritteSource",
			rid: sourceRid,
			_id: cid(`MagritteSource:${sourceRid}`),
			...cdataSourceFieldsFor(sourceRid),
		};
	},
	authenticateMagritteCdataOauthSource: (args: Record<string, unknown>) => {
		const sourceRid = String(args.sourceRid ?? "");
		if (!sourceRid.startsWith("ri.")) return null;
		const key = `${sourceRid}:${me.id}`;
		const existing = cdataGrants.get(key);
		if (existing && (existing.authorizationCode || existing.refreshToken)) {
			const timestamp = now();
			const tokenSeed = existing.authorizationCode ?? crypto.randomUUID();
			const updated: CdataGrant = {
				...existing,
				authorizationCode: null,
				accessToken: `cdata-tok-${tokenSeed}`,
				refreshToken: existing.refreshToken ?? `cdata-refresh-${tokenSeed}`,
				authenticatedAt: existing.authenticatedAt ?? timestamp,
				lastRefreshedAt: timestamp,
			};
			cdataGrants.set(key, updated);
			void putCredential("oauth2-cdata-grant", key, updated);
			void saveCdataGrants();
		}
		return {
			__typename: "MagritteSource",
			rid: sourceRid,
			_id: cid(`MagritteSource:${sourceRid}`),
			...cdataSourceFieldsFor(sourceRid),
		};
	},
	revokeMagritteCdataOauthToken: (args: Record<string, unknown>) => {
		const sourceRid = String(args.sourceRid ?? "");
		if (!sourceRid.startsWith("ri.")) return null;
		const key = `${sourceRid}:${me.id}`;
		cdataGrants.delete(key);
		void deleteCredential("oauth2-cdata-grant", key);
		void saveCdataGrants();
		return {
			__typename: "MagritteSource",
			rid: sourceRid,
			_id: cid(`MagritteSource:${sourceRid}`),
			...cdataSourceFieldsFor(sourceRid),
		};
	},
};

export const hasGrant = (clientRef: string, userId = me.id) =>
	grants.has(`${clientIdOf(clientRef)}:${userId}`);

export const outboundAppsRegistry: Service = {
	name: "outbound-apps-registry",
	prefix: "/ai-fde/api/v1/outbound-apps/registry",
	async handle(ctx) {
		const route = ctx.path.slice(this.prefix.length);
		const delegate = (method: string, path: string, body?: unknown) => oauthClients.handle({ ...ctx, method, path: `${prefix}${path}`, body: async () => body });
		if (route === "/oauth2-apps" && ctx.method === "POST") {
			const input = await ctx.body();
			if (!input || typeof input !== "object" || Array.isArray(input)) return invalid("OutboundAppsRegistry:InvalidApplication");
			const metadata = input.metadata ?? {};
			const response = await delegate("POST", "/clients", { ...input, name: input.name ?? metadata.name, description: input.description ?? metadata.description });
			if (!response?.ok) return response;
			const created = await response.json() as Client;
			const client = clients.get(created.id);
			if (!client) return clientNotFound(created.rid);
			client.organizationRid = input.organizationRid;
			await saveClients();
			return json({ oauth2OutboundApp: { ...view(client), metadata: { name: client.name, description: client.description }, organizationRid: client.organizationRid } });
		}
		if (route === "/oauth2-apps/getBulk" && ctx.method === "PUT") {
			const input = await ctx.body();
			const rids = Array.isArray(input) ? input : input?.rids ?? input?.outboundAppRids;
			if (!isStringArray(rids)) return invalid("OutboundAppsRegistry:InvalidRids");
			return json({ oauth2OutboundApps: Object.fromEntries(rids.flatMap((rid) => {
				const client = clients.get(clientIdOf(rid));
				return client ? [[rid, { ...view(client), metadata: { name: client.name, description: client.description }, organizationRid: client.organizationRid }]] : [];
			})) });
		}
		const organization = /^\/organizations\/([^/]+)\/oauth2-apps$/.exec(route);
		if (organization && ctx.method === "GET") {
			const page = listPage(ctx);
			if (!page) return invalid("OutboundAppsRegistry:InvalidPage");
			const all = [...clients.values()].filter((client) => client.organizationRid === decodeURIComponent(organization[1]));
			return json({ oauth2OutboundApps: all.slice(page.offset, page.offset + page.size).map((client) => ({ ...view(client), metadata: { name: client.name, description: client.description }, organizationRid: client.organizationRid })), nextPageToken: page.offset + page.size < all.length ? String(page.offset + page.size) : null });
		}
		const match = /^\/oauth2-apps\/([^/]+)(\/data)?$/.exec(route);
		if (!match) return undefined;
		const rid = decodeURIComponent(match[1]);
		const id = clientIdOf(rid);
		const client = clients.get(id);
		if (!client) return clientNotFound(rid);
		if (ctx.method === "DELETE" && match[2]) {
			if (!canManage(client)) return permissionDenied();
			const deleted: Promise<void>[] = [];
			for (const key of [...grants.keys()]) if (key.startsWith(`${id}:`)) {
				grants.delete(key);
				deleted.push(deleteCredential("oauth2-grant", key));
			}
			for (const [key, session] of sessions) if (session.clientId === id) sessions.delete(key);
			await Promise.all([...deleted, saveGrants(), saveSessions()]);
			return json(null);
		}
		if (!match[2] && ctx.method === "DELETE") return delegate("DELETE", `/clients/${encodeURIComponent(id)}`);
		if (!match[2] && ctx.method === "PUT") {
			const input = await ctx.body();
			if (!input || typeof input !== "object" || Array.isArray(input)) return invalid("OutboundAppsRegistry:InvalidApplication");
			const metadata = input.metadata ?? {};
			const response = await delegate("PUT", `/clients/${encodeURIComponent(id)}`, { ...input, name: input.name ?? metadata.name ?? client.name, description: input.description ?? metadata.description ?? client.description });
			if (!response?.ok) return response;
			const updated = clients.get(id);
			if (!updated) return clientNotFound(rid);
			if (typeof input.organizationRid === "string") updated.organizationRid = input.organizationRid;
			await saveClients();
			return json({ oauth2OutboundApp: { ...view(updated), metadata: { name: updated.name, description: updated.description }, organizationRid: updated.organizationRid } });
		}
		return undefined;
	},
};

const oauthClients = {
	name: "oauth2-clients",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		const tokens = /^\/v0\/clients\/([^/]+)(?:\/sessions\/([^/]+))?\/authorization$/.exec(
			path,
		);
		if (tokens && ctx.method === "PUT")
			return authorize(
				ctx,
				decodeURIComponent(tokens[1]),
				tokens[2] ? decodeURIComponent(tokens[2]) : null,
			);
		if (path === "/authorize" && ctx.method === "GET") {
			const redirectParam =
				ctx.url.searchParams.get("redirect_uri") ??
				`${ctx.url.origin}${callbackPath}`;
			if (!isHttpUrl(redirectParam) || !redirectAllowed(redirectParam, ctx))
				return invalid("OAuth2ClientService:InvalidRedirectUri");
			let state = ctx.url.searchParams.get("state");
			if (!state) {
				const clientParam = ctx.url.searchParams.get("client_id") ?? "";
				const found =
					clients.get(clientIdOf(clientParam)) ??
					[...clients.values()].find(
						(entry) => entry.settings.externalClientId === clientParam,
					);
				if (found) state = createSession(found, me.id).state;
			}
			const code =
				ctx.url.searchParams.get("code") ?? `code-${crypto.randomUUID()}`;
			const target = new URL(redirectParam);
			target.searchParams.set("code", code);
			if (state) target.searchParams.set("state", state);
			return Response.redirect(target.toString(), 302);
		}
		if (path === "/token" && ctx.method === "POST") {
			const contentType = ctx.req.headers.get("content-type") ?? "";
			const params = contentType.includes("application/x-www-form-urlencoded")
				? Object.fromEntries(new URLSearchParams(await ctx.req.text()))
				: ((await ctx.body()) ?? {});
			const code = typeof params.code === "string" ? params.code : "";
			if (!code)
				return json(
					{
						error: "invalid_grant",
						error_description: "missing authorization code",
					},
					{ status: 400 },
				);
			return json({
				access_token: `tok-${code}`,
				refresh_token: `refresh-${code}`,
				token_type: "Bearer",
				expires_in: 3600,
			});
		}
		if (path === "/v0/clients/forResources" && ctx.method === "PUT") {
			const input = await ctx.body();
			const resourceRids = stringValues(input);
			const all = [...clients.values()].map(view);
			const foundryResourceOauth2Clients = Object.fromEntries(
				resourceRids.map((rid) => [rid, clientsForResource(rid).map(view)]),
			);
			return json({ foundryResourceOauth2Clients, values: all });
		}
		if (path === "/v0/clients/states/forUser" && ctx.method === "PUT") {
			const input = await ctx.body();
			const clientRids = stringValues(input);
			const selected = clientRids.length
				? clientRids
						.map((rid) => clients.get(clientIdOf(rid)))
						.filter((client) => client !== undefined)
				: [...clients.values()];
			const states = selected.map((client) => authStateFor(client, ctx));
			await saveSessions();
			return json({ oauth2ClientUserAuthStates: states, values: states });
		}
		const invalidate =
			/^\/v0\/clients\/([^/]+)\/user\/([^/]+)\/invalidateToken$/.exec(path);
		if (invalidate && ctx.method === "PUT") {
			const owner = decodeURIComponent(invalidate[2]);
			const clientRef = decodeURIComponent(invalidate[1]);
			const clientId = clientIdOf(clientRef);
			if (owner !== currentUser().id)
				return denied({ clientId, userId: owner });
			if (!clients.has(clientId)) return clientNotFound(clientRef);
			const grantKey = `${clientId}:${owner}`;
			grants.delete(grantKey);
			await Promise.all([
				deleteCredential("oauth2-grant", grantKey),
				saveGrants(),
			]);
			return new Response(null, { status: 204 });
		}
		const webhookToken =
			/^\/v0\/clients\/([^/]+)\/user\/([^/]+)\/webhook\/[^/]+\/token$/.exec(
				path,
			);
		if (webhookToken && ctx.method === "GET")
			return tokenFor(
				decodeURIComponent(webhookToken[1]),
				decodeURIComponent(webhookToken[2]),
			);
		const highTrust = /^\/v0\/clients\/([^/]+)\/token\/highTrust$/.exec(path);
		if (highTrust && ctx.method === "PUT")
			return tokenFor(decodeURIComponent(highTrust[1]), me.id);
		if (path === "/v1/outbound-apps/search/oauth2-apps/searchDisplayInfo") {
			if (ctx.method !== "GET") return undefined;
			const page = listPage(ctx);
			if (!page) return invalid("OutboundAppsSearch:InvalidPageToken");
			const all = [...clients.values()];
			const nextOffset = page.offset + page.size;
			return json({
				oauth2OutboundApps: all
					.slice(page.offset, nextOffset)
					.map(outboundApp),
				...(nextOffset < all.length && { nextPageToken: `${nextOffset}` }),
			});
		}
		if (path === "/v1/outbound-apps/search/oauth2-apps/getBulkDisplayInfo") {
			if (ctx.method !== "PUT") return undefined;
			const input = await ctx.body();
			const rids: unknown = Array.isArray(input) ? input : input?.rids;
			if (!isStringArray(rids))
				return invalid("OutboundAppsSearch:InvalidRids");
			const found: Record<string, unknown> = {};
			for (const rid of rids) {
				const client = clients.get(clientIdOf(rid));
				if (client) found[rid] = outboundApp(client);
			}
			return json({ oauth2OutboundApps: found });
		}
		if (path === "/clients" && ctx.method === "GET") {
			const page = listPage(ctx);
			if (!page) return invalid("OAuth2ClientService:InvalidPage");
			const all = [...clients.values()];
			return json({
				values: all.slice(page.offset, page.offset + page.size).map(view),
				nextPageToken:
					page.offset + page.size < all.length
						? `${page.offset + page.size}`
						: null,
			});
		}
		const sessionMatch = /^\/clients\/([^/]+)\/sessions$/.exec(path);
		if (sessionMatch && ctx.method === "POST") {
			const id = clientIdOf(decodeURIComponent(sessionMatch[1]));
			const client = clients.get(id);
			if (!client)
				return conjureError(
					404,
					"NOT_FOUND",
					"OAuth2ClientService:ClientNotFound",
					{ clientId: id },
				);
			const session = createSession(client, me.id);
			await saveSessions();
			return json({
				sessionId: session.sessionId,
				clientId: client.id,
				clientRid: client.rid,
				state: session.state,
				authorizationUri: authorizationUriFor(client, ctx, session),
			});
		}
		const match = /^\/clients\/([^/]+)$/.exec(path);
		if (path !== "/clients" && !match) return undefined;
		if (path === "/clients" && ctx.method === "POST") {
			if (!canManageClients()) return denied();
			const input = await ctx.body();
			if (!validClientInput(input))
				return invalid("OAuth2ClientService:InvalidClient");
			const id = crypto.randomUUID();
			const stamp = now();
			const created = applyInput(
				{
					id,
					rid: `${ridPrefix}${id}`,
					name: "",
					description: "",
					hasThirdPartyApplication: false,
					createdBy: me.id,
					createdAt: stamp,
					updatedAt: stamp,
					settings: {
						redirectUris: [],
						clientUser: null,
						authorizationEndpoint: null,
						tokenEndpoint: null,
						externalClientId: null,
						scopes: [],
					},
				},
				input,
			);
			clients.set(id, created);
			if (created.externalClientSecret !== undefined)
				await putCredential("oauth2-client-secret", id, {
					externalClientSecret: created.externalClientSecret,
				});
			await saveClients();
			return json(view(created));
		}
		if (!match || !["GET", "PUT", "DELETE"].includes(ctx.method))
			return undefined;
		const id = clientIdOf(decodeURIComponent(match[1]));
		const client = clients.get(id);
		if (!client)
			return conjureError(
				404,
				"NOT_FOUND",
				"OAuth2ClientService:ClientNotFound",
				{ clientId: id },
			);
		if (ctx.method === "GET") return json(view(client));
		if (!canManage(client)) return denied({ clientId: id });
		if (ctx.method === "DELETE") {
			clients.delete(id);
			const deletedGrants: Promise<void>[] = [];
			for (const key of [...grants.keys()])
				if (key.startsWith(`${id}:`)) {
					grants.delete(key);
					deletedGrants.push(deleteCredential("oauth2-grant", key));
				}
			for (const [sessionId, session] of [...sessions.entries()])
				if (session.clientId === id) sessions.delete(sessionId);
			await Promise.all([
				deleteCredential("oauth2-client-secret", id),
				...deletedGrants,
				saveClients(),
				saveGrants(),
				saveSessions(),
			]);
			return new Response(null, { status: 204 });
		}
		const input = await ctx.body();
		if (!validClientInput(input))
			return invalid("OAuth2ClientService:InvalidClient");
		const updated = applyInput(client, input);
		clients.set(id, updated);
		if (updated.externalClientSecret !== undefined)
			await putCredential("oauth2-client-secret", id, {
				externalClientSecret: updated.externalClientSecret,
			});
		else await deleteCredential("oauth2-client-secret", id);
		await saveClients();
		return json(view(updated));
	},
} satisfies Service;

export default oauthClients;
