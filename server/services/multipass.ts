import { kvGet, kvSet } from "../db";
import { organizationsOf } from "../lib/access";
import { completeErrorEnvelope, conjureErrorResponse } from "../lib/conjure";
import { randomBytes, randomUUID } from "node:crypto";
import {
	type ApiToken,
	deleteToken,
	getToken,
	insertToken,
	listSessions,
	listTokens,
	sha256,
	setTokenState as storeTokenState,
} from "../lib/accounts";
import { cookieHeader, scopedSession, session } from "../lib/auth";
import { currentUser } from "../lib/current-user";
import { me, org, principals } from "../lib/store";
import { json, type Service } from "../router";
import { directory, groups, toPrincipal } from "./_multipass-directory";
import { myProviderSettings } from "../lib/authentication-providers";
import gatekeeper from "./gatekeeper";
import scopedDefinitions, { definitionInfo, getDefinition, organizationSettings, organizationSettingsNamespace, readSelection, type Selection, selectionKey, selectionNamespace, unscopedAccessAllowed } from "./scoped-session-definitions";

export { authenticate } from "../lib/auth";

const userView = () => ({
	id: me.id,
	username: me.username,
	attributes: {
		"multipass:realm": ["fossantir"],
		"multipass:email-address": [me.email],
		"multipass:email:primary": [me.email],
		"multipass:given-name": [me.displayName],
		"multipass:family-name": [""],
		"multipass:organization": [org.name],
		"multipass:organization-rid": [org.rid],
	},
	organization: org.rid,
	realm: "fossantir",
	email: me.email,
	displayName: me.displayName,
});

const principalUser = (id: string) => {
	if (id === me.id) return userView();
	const p = principals.find((x) => x.id === id && x.type === "user");
	return p
		? {
				...toPrincipal(p),
				organization: org.rid,
				realm: "fossantir",
				email: p.email,
				displayName: p.displayName,
			}
		: undefined;
};

const sessionStarted = Date.now();
const MAX_TOKEN_SECONDS = 60 * 60 * 24 * 365;

const b64url = (value: string | Buffer) =>
	Buffer.from(value).toString("base64url");

const uuidB64 = (uuid: string) =>
	Buffer.from(uuid.replace(/-/g, ""), "hex")
		.toString("base64")
		.replace(/=+$/, "");

const mintApiToken = (tokenId: string, expiresAt: number, userId = me.id) => {
	const header = b64url(
		JSON.stringify({ alg: "ES256", typ: "JWT", kid: "fossantir-pat" }),
	);
	const payload = b64url(
		JSON.stringify({
			sub: uuidB64(userId),
			jti: uuidB64(tokenId),
			org: org.rid,
			realm: "fossantir",
			iat: Math.floor(Date.now() / 1000),
			exp: Math.floor(expiresAt / 1000),
		}),
	);
	return `${header}.${payload}.${b64url(randomBytes(32))}`;
};

export const issueShortLivedToken = async (
	name: string,
	seconds: number,
	userId = me.id,
	clientId = "fossantir-internal",
) => {
	const id = randomUUID();
	const expiresAt = Date.now() + seconds * 1000;
	const accessToken = mintApiToken(id, expiresAt, userId);
	await insertToken({
		id,
		userId,
		name,
		description: "",
		hash: sha256(accessToken),
		clientId,
		state: "ENABLED",
		expiresAt,
	});
	return { id, accessToken };
};

const toConjure = (t: ApiToken) => ({
	tokenId: t.id,
	name: t.name,
	description: t.description,
	state: t.state,
	clientId: t.clientId,
	userId: t.userId,
	username: principals.find((p) => p.id === t.userId)?.username ?? "",
	issuedAt: new Date(t.createdAt).toISOString(),
	expires_in: Math.max(0, Math.floor((t.expiresAt - Date.now()) / 1000)),
	scope: { type: "universal", universal: {} },
});

const ownedToken = async (tokenId: unknown) => {
	const token = await getToken(String(tokenId ?? ""));
	if (!token) return undefined;
	return token.userId === currentUser().id || currentUser().isAdmin
		? token
		: undefined;
};

const exactJson = (data: unknown, status = 200) =>
	new Response(JSON.stringify(completeErrorEnvelope(data, status).body), {
		status,
		headers: { "content-type": "application/json" },
	});

export const unauthorized = (reason: string) =>
	exactJson(
		{
			errorCode: "UNAUTHORIZED",
			errorName: "Default:Unauthorized",
			errorInstanceId: randomUUID(),
			parameters: { reason },
		},
		401,
	);

const setTokenState = async (
	body: () => Promise<{ tokenId?: string }>,
	state: ApiToken["state"],
) => {
	const found = await ownedToken((await body())?.tokenId);
	if (!found) return exactJson(false);
	await storeTokenState(found.id, state);
	return exactJson(true);
};

const withCookie = (res: Response, secondsToLive?: number) => {
	if (currentUser().sessionId)
		res.headers.append(
			"set-cookie",
			cookieHeader(
				currentUser(),
				secondsToLive && secondsToLive > 0 ? secondsToLive : undefined,
			),
		);
	if (res.headers.get("content-type")?.startsWith("application/json"))
		res.headers.set("content-type", "application/json");
	return res;
};

const svc: Service = {
	name: "multipass",
	prefix: "/multipass/api",
	handle: async ({ req, url, path, method, body }) => {
		const rest = path.slice("/multipass/api".length);
		const user = userView();
		const directoryResponse = await directory(
			{ req, url, path, method, body },
			user,
		);
		if (directoryResponse) return withCookie(directoryResponse);

		if (rest === "/me/expanded-authorization-filter")
			return withCookie(json({ groupIds: [], markingIdMapping: {} }));

		if (rest === "/whoami")
			return exactJson({
				authenticated: true,
				via: currentUser().tokenId ? "token" : "session",
				userId: me.id,
				tokenId: currentUser().tokenId ?? null,
				username: me.username,
				isAdmin: currentUser().isAdmin,
			});

		if (rest === "/realms/internal-enabled") return exactJson(true);
		if (rest === "/realms" || rest === "/realms-scoped")
			return exactJson({ entries: [{ realm: "fossantir", displayName: "fossantir" }] });
		if (rest === "/providers/v2/me")
			return exactJson(await myProviderSettings());

		if (rest === "/search/v2/search" && method === "POST") {
			const request = await body();
			const query = String(request?.query ?? "")
				.trim()
				.toLowerCase();
			const size = Math.min(
				1000,
				Math.max(1, Number(request?.pageSize) || 100),
			);
			const start = Math.max(0, Number(request?.pageToken) || 0);
			const idFilter: unknown = request?.attributeFilters?.id;
			const wantedIds = Array.isArray(idFilter) ? idFilter.filter((id) => typeof id === "string") : undefined;
			const matches = principals.filter(
				(principal) =>
					(!wantedIds || wantedIds.includes(principal.id)) &&
					(!request?.principalTypes?.length ||
						request.principalTypes.includes(principal.type.toUpperCase())) &&
					[principal.username, principal.displayName, principal.email].some(
						(value) => value.toLowerCase().includes(query),
					),
			);
			const groupViews = new Map((await groups()).map((group) => [group.id, group]));
			return exactJson({
				values: matches.slice(start, start + size).map((principal) => ({
					principal: (principal.type === "group" && groupViews.get(principal.id)) || toPrincipal(principal),
				})),
				nextPageToken:
					start + size < matches.length ? String(start + size) : null,
			});
		}

		if (rest === "/consent" && method === "GET") return exactJson([]);
		const consentRequest = rest.match(/^\/consent\/requests\/([^/]+)$/);
		if (consentRequest && method === "GET") {
			return exactJson({ client: { clientId: consentRequest[1], displayName: "Unknown App", redirectUris: [], grantTypes: [] }, requestedScopes: [] });
		}
		if (rest === "/consent/approve" && method === "POST") return exactJson(true);
		if (rest === "/consent/deny" && method === "POST") return exactJson(true);
		if (rest === "/consent/revoke" && method === "POST") return exactJson(true);

		if (rest === "/tokens/maxTokenSeconds") return exactJson(MAX_TOKEN_SECONDS);
		if (rest === "/tokens" && method === "GET") {
			const limit = Number(url.searchParams.get("limit") ?? 100);
			const start = Number(url.searchParams.get("start") ?? 0);
			const all =
				url.searchParams.get("all") === "true" && currentUser().isAdmin;
			const live = (await listTokens(all ? undefined : me.id)).filter(
				(t) => t.expiresAt > Date.now(),
			);
			const page = live.slice(start, start + limit).map(toConjure);
			const next = start + limit < live.length ? String(start + limit) : null;
			return exactJson({ values: page, nextPageToken: next });
		}
		if (rest === "/tokens" && method === "POST") {
			const req = (await body()) as {
				name?: string;
				description?: string;
				secondsToLive?: number;
			};
			const name = (req?.name ?? "").trim();
			if (!name || name.length > 99)
				return exactJson(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "Default:InvalidArgument",
					},
					400,
				);
			const ttl = Math.min(
				MAX_TOKEN_SECONDS,
				Math.max(60, Math.floor(req?.secondsToLive ?? MAX_TOKEN_SECONDS)),
			);
			const tokenId = randomUUID();
			const expiresAt = Date.now() + ttl * 1000;
			const accessToken = mintApiToken(tokenId, expiresAt);
			await insertToken({
				id: tokenId,
				userId: me.id,
				name,
				description: req?.description ?? "",
				hash: sha256(accessToken),
				clientId: "user-generated",
				state: "ENABLED",
				expiresAt,
			});
			return exactJson({
				access_token: accessToken,
				token_type: "bearer",
				expires_in: ttl,
				tokenId,
			});
		}
		if (rest === "/tokens/revoke") {
			const found = await ownedToken(
				((await body()) as { tokenId?: string })?.tokenId,
			);
			if (!found) return exactJson(false);
			await deleteToken(found.id);
			return exactJson(true);
		}
		if (rest === "/tokens/enable") return setTokenState(body, "ENABLED");
		if (rest === "/tokens/disable") return setTokenState(body, "DISABLED");
		if (rest.startsWith("/authz/")) {
			const authzRes = await gatekeeper.handle({
				req,
				url,
				path,
				method,
				body,
			});
			if (authzRes) return withCookie(authzRes);
		}

		const organizationManagement = rest.match(/^\/sessions\/organization-management\/([^/]+)$/);
		if (organizationManagement) {
			const organizationRid = decodeURIComponent(organizationManagement[1]);
			const memberOf = organizationsOf(currentUser().id);
			if (memberOf.length ? !memberOf.includes(organizationRid) : !currentUser().isAdmin && organizationRid !== org.rid) return conjureErrorResponse("PERMISSION_DENIED");
			if (method === "GET") return json(await organizationSettings(organizationRid));
			if (method === "PUT") {
				if (!currentUser().isAdmin) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, { status: 403 });
				const settings = await body();
				if (typeof settings?.enabled !== "boolean") return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, { status: 400 });
				const access = settings.unscopedAccessGroups;
				const groupLists = access == null ? [] : [access.allowGroups, access.denyGroups];
				if (groupLists.some((ids) => !Array.isArray(ids) || ids.some((id) => typeof id !== "string"))) return conjureErrorResponse("INVALID_ARGUMENT");
				if (settings.selectionStrategy != null && !["DEFAULT", "ALWAYS_SHOW"].includes(settings.selectionStrategy)) return conjureErrorResponse("INVALID_ARGUMENT");
				await kvSet(organizationSettingsNamespace, organizationRid, settings);
				return new Response(null, { status: 204 });
			}
		}
		if (rest === "/sessions/definitions/current" && method === "GET") {
			const selection = await kvGet<Selection & { legacyScopedSessionId?: string }>(selectionNamespace, selectionKey());
			if (selection?.legacyScopedSessionId) return withCookie(json({ ...scopedSession, type: "scoped", scoped: { id: selection.legacyScopedSessionId } }));
		}
		const definitionResponse = await scopedDefinitions.handle({ req, url, path, method, body });
		if (definitionResponse) return withCookie(definitionResponse);
		if (rest === "/sessions/selection" && method === "GET") return withCookie(json(await definitionInfo()));
		if (rest === "/sessions/selection/v2" && method === "GET") {
			const selection = await readSelection();
			return withCookie(json(selection.type === "unscoped" ? scopedSession : selection));
		}
		if (rest === "/sessions/selection" && method === "POST") {
			const input = (await body()) as {
				type?: string;
				definition?: { scopedSessionDefinitionId?: string };
				unscoped?: object;
				sessionSelection?: { scopedSessionId?: string } | null;
			};
			const key = selectionKey();
			if (input && input.type === undefined && Object.hasOwn(input, "sessionSelection")) {
				const id = input.sessionSelection?.scopedSessionId;
				if (id !== undefined && typeof id !== "string") return conjureErrorResponse("INVALID_ARGUMENT");
				if (!id && !(await unscopedAccessAllowed())) return conjureErrorResponse("PERMISSION_DENIED");
				await kvSet(selectionNamespace, key, id ? { ...scopedSession, legacyScopedSessionId: id } : scopedSession);
				return withCookie(json({}));
			}
			if (input?.type !== "definition" && input?.type !== "unscoped") return conjureErrorResponse("INVALID_ARGUMENT");
			const id = input.definition?.scopedSessionDefinitionId;
			if (input.type === "definition" && (!id || !await getDefinition(id))) return conjureErrorResponse("NOT_FOUND");
			if (input.type === "unscoped" && !(await unscopedAccessAllowed())) return conjureErrorResponse("PERMISSION_DENIED");
			const selection = input.type === "definition"
				? { type: "definition", definition: { scopedSessionDefinitionId: String(id) } }
				: scopedSession;
			await kvSet(selectionNamespace, key, selection);
			return withCookie(json({}));
		}
		if (rest === "/sessions/refresh") return withCookie(json(session()));

		if (rest === "/roles/v2/roleSets" && method === "PUT")
			return json({ roleSets: {} });

		if (rest === "/token/cookie") {
			const req = (await body()) as { secondsToLive?: number };
			return withCookie(json({}), req?.secondsToLive);
		}
		if (rest === "/token/ttl")
			return withCookie(
				json(
					Math.max(
						0,
						Math.floor(
							(new Date(session().expiresAt).getTime() - Date.now()) / 1000,
						),
					),
				),
			);
		if (rest === "/tokenPublicKey")
			return withCookie(json({ keyId: "fossantir", publicKey: "" }));

		if (rest === "/me/logins") {
			const sessions = await listSessions(me.id);
			return withCookie(
				json(
					sessions.length
						? sessions.map((s) => ({
								loginTime: Math.floor(new Date(s.createdAt!).getTime() / 1000),
							}))
						: [{ loginTime: Math.floor(sessionStarted / 1000) }],
				),
			);
		}

		if (rest === "/user-logins" && method === "POST") {
			const input = await body();
			const requested: string[] = Array.isArray(input) ? input.map(String) : [];
			const ids = currentUser().isAdmin
				? requested
				: requested.filter((id) => id === currentUser().id);
			const result: Record<string, { loginTime: number }[]> = {};
			for (const id of ids) {
				const sessions = await listSessions(id);
				result[id] = sessions.length
					? sessions.map((s) => ({
							loginTime: Math.floor(new Date(s.createdAt!).getTime() / 1000),
						}))
					: [{ loginTime: Math.floor(sessionStarted / 1000) }];
			}
			return withCookie(json(result));
		}
		if (rest === "/users/current" || rest === "/me")
			return withCookie(json(user));
		const userById = rest.match(/^\/users\/([^/]+)$/);
		if (method === "GET" && userById) {
			const id = decodeURIComponent(userById[1]);
			const found = principalUser(id);
			if (!found) return exactJson({ errorCode: "NOT_FOUND", errorName: "Default:NotFound", errorInstanceId: randomUUID() }, 404);
			return withCookie(json(found));
		}
		if (method === "POST" && rest === "/organizations/info") {
			const rids = await body();
			return withCookie(
				json(
					(Array.isArray(rids) ? rids : [])
						.filter((rid) => rid === org.rid)
						.map((rid) => ({ rid, displayName: org.name, name: org.name })),
				),
			);
		}
		if (rest === "/organizations/current")
			return withCookie(
				json({ rid: org.rid, displayName: org.name, name: org.name }),
			);
		if (
			(method === "PUT" || method === "POST") &&
			(rest === "/organizations/v2/metadata" || rest === "/organizations/v2/all")
		) {
			const rids = rest === "/organizations/v2/all" ? [org.rid] : await body();
			const list = Array.isArray(rids) ? rids : [org.rid];
			return withCookie(
				json(
					Object.fromEntries(
						list
							.filter((rid) => rid === org.rid)
							.map((rid) => [
								rid,
								{
									organizationRid: rid,
									displayName: org.name,
									name: org.name,
									description: "",
									host: url.host,
									markingId: org.id,
									administrators: [],
								},
							]),
					),
				),
			);
		}

		if (method === "POST" && rest === "/search/v2/search/users") {
			const req = (await body()) as { query?: string } | null;
			const q = String(req?.query ?? "")
				.trim()
				.toLowerCase();
			const matches = principals.filter(
				(p) =>
					p.type === "user" &&
					(!q ||
						[p.username, p.displayName, p.email].some((v) =>
							v.toLowerCase().includes(q),
						)),
			);
			return withCookie(
				json({
					values: matches.map((p) => ({ user: principalUser(p.id) ?? p })),
					nextPageToken: null,
				}),
			);
		}

		if (rest === "/users" && method === "POST") {
			const ids = await body();
			return withCookie(
				json(
					Array.isArray(ids)
						? ids.map((id) => principalUser(String(id))).filter(Boolean)
						: [],
				),
			);
		}

		if (rest === "/users/get-batch" || rest.startsWith("/users/batch")) {
			const ids = (await body()) as string[];
			const list = Array.isArray(ids) ? ids : [];
			return withCookie(
				json(
					Object.fromEntries(
						list.map((id) => [id, principalUser(String(id)) ?? user]),
					),
				),
			);
		}

		if (rest === "/authz/markings/resources/summaries" && method === "POST")
			return withCookie(json({ markingsSummaries: {} }));

		if (rest === "/authz/markings/markings" && method === "POST")
			return withCookie(json({ markings: {} }));

		if (rest === "/authz/organizations/guests" && method === "POST")
			return withCookie(json({ guests: [] }));

		if (rest.startsWith("/authz/operations/") && method === "GET") {
			return withCookie(json([
				"compass:view",
				"compass:edit",
				"compass:discover",
				"foundry-sync:read-sync",
				"foundry-sync:modify-sync",
				"foundry-sync:create-sync"
			]));
		}

		if (method === "POST" && rest.startsWith("/authz"))
			return withCookie(json({ resourceToOperationsMap: {} }));

		if (rest === "/principals" || rest === "/groups")
			return withCookie(json(principals));
		if (rest.startsWith("/groups/") && rest.split("/").length === 3) {
			const match = principals.find((p) => p.id === rest.split("/")[2]);
			if (match) return withCookie(json(match));
		}

		return undefined;
	},
};

export default svc;
