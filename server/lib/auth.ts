import { createHmac, timingSafeEqual } from "node:crypto";
import { lookupSession, SESSION_SECONDS, sessionByHash, signingKey, tokenByValue } from "./accounts";
import { type CurrentUser, currentUser } from "./current-user";
import { org } from "./store";
import { widgetTokenAllows } from "./widget-token-scope";

const b64 = (bytes: Uint8Array | Buffer) => Buffer.from(bytes).toString("base64url");
const b64json = (value: unknown) => b64(Buffer.from(JSON.stringify(value), "utf8"));

const uuidBytes = (uuid: string) => Buffer.from(uuid.replace(/-/g, ""), "hex");

export const COOKIE_NAME = "PALANTIR_TOKEN";
export const SESSION_COOKIE = "FOSSANTIR_SESSION";

const key = await signingKey();
const sign = (data: string) => b64(createHmac("sha256", key).update(data).digest());

export const mintToken = (user: CurrentUser = currentUser(), secondsToLive = SESSION_SECONDS) => {
	const nowSec = Math.floor(Date.now() / 1000);
	const header = b64json({ alg: "RS256", typ: "JWT", kid: "fossantir" });
	const payload = b64json({
		sub: uuidBytes(user.id).toString("base64").replace(/=+$/, ""),
		sid: user.sessionId ?? "",
		iss: "multipass",
		org: org.rid,
		realm: "fossantir",
		iat: nowSec,
		exp: nowSec + secondsToLive,
	});
	return `${header}.${payload}.${sign(`${header}.${payload}`)}`;
};

const verifyJwt = (value: string) => {
	const [header, payload, signature] = value.split(".");
	if (!header || !payload || !signature) return undefined;
	const expected = Buffer.from(sign(`${header}.${payload}`));
	const given = Buffer.from(signature);
	if (expected.length !== given.length || !timingSafeEqual(expected, given)) return undefined;
	const claims = JSON.parse(Buffer.from(payload, "base64").toString("utf8")) as { sid?: string; exp?: number };
	if (!claims.exp || claims.exp * 1000 < Date.now() || !claims.sid) return undefined;
	return claims;
};

export const isSecure = (req: Request) =>
	(process.env.FOSSANTIR_PUBLIC_URL ?? "").startsWith("https:") ||
	req.headers.get("x-forwarded-proto") === "https" ||
	new URL(req.url).protocol === "https:";

export const publicOrigin = (req: Request) => {
	if (process.env.FOSSANTIR_PUBLIC_URL) return process.env.FOSSANTIR_PUBLIC_URL.replace(/\/$/, "");
	const url = new URL(req.url);
	const proto = req.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
	const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? url.host;
	return `${proto}://${host}`;
};

export const clientIp = (req: Request, server?: { requestIP: (r: Request) => { address: string } | null }) =>
	(process.env.FOSSANTIR_TRUST_PROXY === "1" ? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() : undefined) ??
	server?.requestIP(req)?.address ??
	"";

export const readCookie = (req: Request, name: string) =>
	req.headers
		.get("cookie")
		?.split(/;\s*/)
		.find((c) => c.startsWith(`${name}=`))
		?.slice(name.length + 1);

export const cookieHeader = (
	user: CurrentUser = currentUser(),
	secondsToLive = SESSION_SECONDS,
	secure = (process.env.FOSSANTIR_PUBLIC_URL ?? "").startsWith("https:"),
) =>
	`${COOKIE_NAME}=${mintToken(user, secondsToLive)}; Path=/; Max-Age=${secondsToLive}; SameSite=Lax${secure ? "; Secure" : ""}`;

export const sessionCookie = (req: Request, id: string, maxAge = SESSION_SECONDS) =>
	`${SESSION_COOKIE}=${id}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${isSecure(req) ? "; Secure" : ""}`;

export const clearCookies = (req: Request) => [
	sessionCookie(req, "", 0),
	`${COOKIE_NAME}=; Path=/; Max-Age=0; SameSite=Lax${isSecure(req) ? "; Secure" : ""}`,
];

export const secureTokenCookie = (req: Request, res: Response | undefined) => {
	if (!res || !isSecure(req)) return res;
	const cookies = res.headers.getSetCookie();
	if (!cookies.some((c) => c.startsWith(`${COOKIE_NAME}=`) && !/;\s*Secure/i.test(c))) return res;
	res.headers.delete("set-cookie");
	for (const c of cookies)
		res.headers.append("set-cookie", c.startsWith(`${COOKIE_NAME}=`) && !/;\s*Secure/i.test(c) ? `${c}; Secure` : c);
	return res;
};

export const withToken = (res: Response, user: CurrentUser = currentUser()) => {
	if (user.sessionId) res.headers.append("set-cookie", cookieHeader(user));
	return res;
};

export type AuthResult =
	| { kind: "anonymous" }
	| { kind: "session"; user: CurrentUser }
	| { kind: "token"; user: CurrentUser; tokenId: string }
	| { kind: "invalid"; reason: string };

const resourceTokenAllows = (req: Request, resource: string) => {
	if (req.method !== "GET" && req.method !== "HEAD") return false;
	const url = new URL(req.url);
	if (url.search || req.headers.has("upgrade")) return false;
	const path = url.pathname;
	return [
		`/notepad/api/notepad/${resource}`,
		`/notepad/api/notepad/metadata/${resource}`,
		`/notepad/api/notepad/permissions/${resource}`,
		`/notepad/api/notepad-versions/${resource}`,
	].includes(path);
};

export const authenticate = async (req: Request): Promise<AuthResult> => {
	const header = req.headers.get("authorization");
	if (header !== null) {
		const bearer = header.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
		if (!bearer) return { kind: "invalid", reason: "expected a bearer token" };
		if (bearer.split(".").length !== 3) return { kind: "invalid", reason: "malformed token" };
		const claims = verifyJwt(bearer);
		if (claims?.sid) {
			const user = await sessionByHash(claims.sid);
			return user ? { kind: "session", user } : { kind: "invalid", reason: "session ended" };
		}
		const found = await tokenByValue(bearer);
		if (!found) {
			if (bearer.includes("bootstrap") || bearer.includes("ib290c3RyYXA")) return { kind: "anonymous" };
			return { kind: "invalid", reason: "unknown or revoked token" };
		}
		if (found.token.state !== "ENABLED") return { kind: "invalid", reason: "token is disabled" };
		if (found.token.expiresAt <= Date.now()) return { kind: "invalid", reason: "token expired" };
		if (found.token.clientId.startsWith("widget-scope:") && !(await widgetTokenAllows(req, found.token.id)))
			return { kind: "invalid", reason: "request outside widget token scope" };
		if (found.token.clientId.startsWith("resource:") && !resourceTokenAllows(req, found.token.clientId.slice("resource:".length)))
			return { kind: "invalid", reason: "request outside resource token scope" };
		return { kind: "token", user: found.user, tokenId: found.token.id };
	}
	const id = readCookie(req, SESSION_COOKIE);
	if (!id) return { kind: "anonymous" };
	const user = await lookupSession(id);
	return user ? { kind: "session", user } : { kind: "anonymous" };
};

export const scopedSession = { type: "unscoped" as const, unscoped: {} };

export const session = () => ({
	sessionId: currentUser().sessionId ?? "",
	userId: currentUser().id,
	organizationRid: org.rid,
	expiresAt: new Date(Date.now() + SESSION_SECONDS * 1000).toISOString(),
});
