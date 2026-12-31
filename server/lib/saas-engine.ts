import { createHash } from "node:crypto";
import { kvGet, kvSet } from "../db";
import { assertPublicTarget, flatten } from "./connector-rest";
import type { ConnectorKind, ConnectorKindId, Row } from "./connectors";
import { detectFormat, parseBody, type BodyFormat } from "./saas-formats";
import { signV4 } from "./saas-signing";
import {
	accessToken,
	invalidateJwt,
	invalidateToken,
	jwtAccessToken,
	OAuthError,
	type TokenRequest,
} from "./saas-oauth";

export type Config = Record<string, unknown>;

export type AuthMode =
	| "none"
	| "bearer"
	| "api-key"
	| "basic"
	| "oauth2-client-credentials"
	| "oauth2-refresh"
	| "jwt-bearer"
	| "aws-sigv4";

export type AuthSpec = {
	default: AuthMode;
	modes: AuthMode[];
	header?: string;
	prefix?: string;
	query?: string;
	basicUser?: string;
	basicPassword?: string;
	tokenUrl?: string;
	authorizeUrl?: string;
	authorizeScope?: string;
	authorizeParams?: Record<string, string>;
	scope?: string;
	tokenAuth?: "body" | "basic";
	tokenPrefix?: string;
	awsService?: string;
	tokenExtra?: Record<string, string>;
};

export type Where = "query" | "body";

export type PaginationSpec =
	| { type: "none" }
	| {
			type: "offset";
			limit?: number;
			limitParam?: string;
			offsetParam?: string;
			in?: Where;
			shortStops?: boolean;
			template?: { param: string; text: string };
	  }
	| {
			type: "page";
			limit?: number;
			limitParam?: string;
			pageParam?: string;
			start?: number;
			in?: Where;
			shortStops?: boolean;
	  }
	| {
			type: "cursor";
			cursorPath: string;
			cursorParam: string;
			in?: Where;
			limit?: number;
			limitParam?: string;
			hasMorePath?: string;
	  }
	| {
			type: "last-id";
			param: string;
			hasMorePath: string;
			idField?: string;
			limit?: number;
			limitParam?: string;
	  }
	| { type: "next-url"; nextPath: string }
	| { type: "link-header" }
	| {
			type: "custom";
			next: (
				data: unknown,
				info: { page: number; rows: number; url: URL },
			) => { url: string; method?: "GET" | "POST"; body?: unknown } | null;
	  };

export type SinceFormat =
	| "raw"
	| "iso"
	| "epoch"
	| "epoch-ms"
	| "date"
	| "jql"
	| "soql";

export type StreamSpec = {
	path: string;
	method?: "GET" | "POST";
	query?: Record<string, string | number | boolean | null | undefined>;
	body?: unknown;
	headers?: Record<string, string>;
	recordPath?: string;
	records?: (data: unknown) => unknown[];
	pagination?: PaginationSpec;
	incremental?: {
		field: string;
		param?: string;
		format?: SinceFormat;
		initial?: string | number;
		descending?: boolean;
	};
	key?: string;
	map?: (record: unknown) => unknown;
	drop?: string[];
	failIf?: { path: string; equals?: unknown; messagePath?: string };
	stopWhen?: { path: string; equals: unknown };
	separator?: string;
	format?: BodyFormat;
	delimiter?: string;
	bodyFormat?: "json" | "form" | "multipart";
};

export type FieldSpec = {
	key: string;
	label: string;
	required: boolean;
	secret?: boolean;
};

export type WebhookProvider =
	| "github"
	| "gitlab"
	| "stripe"
	| "shopify"
	| "slack"
	| "hubspot"
	| "zendesk"
	| "jira"
	| "hmac-sha256"
	| "token";

export type StreamCtx = {
	config: Config;
	stream: string;
	since?: string | number;
};

export type SourceSpec = {
	id: string;
	name: string;
	description: string;
	category: string;
	baseUrl: string;
	fields: FieldSpec[];
	auth: AuthSpec;
	headers?: Record<string, string>;
	streams: string[];
	stream: (ctx: StreamCtx) => StreamSpec;
	webhook?: WebhookProvider;
	requestsPerSecond?: number;
	defaults?: Record<string, string>;
};

export type StateRecord = {
	cursor?: string | number;
	rows?: Record<string, Row>;
	pending?: { high: string | number; after: string };
};

export type StateStore = {
	get: (key: string) => Promise<StateRecord | undefined>;
	set: (key: string, value: StateRecord) => Promise<void>;
	clear?: () => void;
};

export const memoryState = (): StateStore => {
	const map = new Map<string, StateRecord>();
	return {
		get: async (key) => map.get(key),
		set: async (key, value) => {
			map.set(key, value);
		},
		clear: () => map.clear(),
	};
};

export const kvState: StateStore = {
	get: (key) => kvGet<StateRecord>("saas-state", key),
	set: async (key, value) => {
		await kvSet("saas-state", key, value);
	},
};

const asString = (value: unknown) =>
	typeof value === "string"
		? value
		: typeof value === "number" || typeof value === "boolean"
			? String(value)
			: "";

const asNumber = (value: unknown, fallback: number) => {
	if (value === null || value === undefined || value === "") return fallback;
	const n = Number(value);
	return Number.isFinite(n) ? n : fallback;
};

type PathPart = string | number | "*";

const parsePath = (path: string): PathPart[] => {
	const parts: PathPart[] = [];
	let rest = path.startsWith("$") ? path.slice(1) : path;
	if (rest.startsWith(".")) rest = rest.slice(1);
	const pattern = /\[(\*|\d+|'[^']*'|"[^"]*")\]|([^.[\]]+)/g;
	for (const match of rest.matchAll(pattern)) {
		const bracket = match[1];
		if (bracket === undefined) {
			parts.push(match[2] === "*" ? "*" : match[2]);
			continue;
		}
		if (bracket === "*") parts.push("*");
		else if (/^\d+$/.test(bracket)) parts.push(Number(bracket));
		else parts.push(bracket.slice(1, -1));
	}
	return parts;
};

const walk = (value: unknown, parts: PathPart[], at: number): unknown => {
	if (at === parts.length) return value;
	if (value === null || value === undefined) return undefined;
	const part = parts[at];
	if (part === "*") {
		const items = Array.isArray(value)
			? value
			: typeof value === "object"
				? Object.values(value as Record<string, unknown>)
				: [];
		const out: unknown[] = [];
		for (const item of items) {
			const found = walk(item, parts, at + 1);
			if (found === undefined) continue;
			if (Array.isArray(found) && at + 1 < parts.length) out.push(...found);
			else out.push(found);
		}
		return out;
	}
	if (Array.isArray(value))
		return walk(value[typeof part === "number" ? part : Number(part)], parts, at + 1);
	if (typeof value !== "object") return undefined;
	return walk((value as Record<string, unknown>)[String(part)], parts, at + 1);
};

export const getPath = (value: unknown, path: string | undefined): unknown => {
	if (!path || path === "$") return value;
	return walk(value, parsePath(path), 0);
};

export const setPath = (target: Record<string, unknown>, path: string, value: unknown) => {
	const parts = path.split(".");
	if (parts.some((part) => part === "__proto__" || part === "constructor" || part === "prototype"))
		throw new Error(`unsafe path ${path}`);
	let cur = target;
	for (const part of parts.slice(0, -1)) {
		const next = cur[part];
		if (typeof next !== "object" || next === null || Array.isArray(next))
			cur[part] = {};
		cur = cur[part] as Record<string, unknown>;
	}
	cur[parts[parts.length - 1]] = value;
};

export const formatSince = (since: string | number, format: SinceFormat = "raw") => {
	if (format === "raw") return String(since);
	const ms =
		typeof since === "number"
			? since < 1e11
				? since * 1000
				: since
			: Number.isNaN(Number(since))
				? Date.parse(since)
				: Number(since) < 1e11
					? Number(since) * 1000
					: Number(since);
	if (Number.isNaN(ms)) return String(since);
	const date = new Date(ms);
	const iso = date.toISOString();
	if (format === "iso" || format === "soql") return iso;
	if (format === "epoch") return String(Math.floor(ms / 1000));
	if (format === "epoch-ms") return String(ms);
	if (format === "date") return iso.slice(0, 10);
	return `${iso.slice(0, 10).replace(/-/g, "/")} ${iso.slice(11, 16)}`;
};

const hostPart = /^[A-Za-z0-9._-]+$/;

export const resolveBase = (spec: SourceSpec, config: Config) => {
	const override = asString(config.baseUrl).trim();
	if (override) {
		let parsed: URL;
		try {
			parsed = new URL(override);
		} catch {
			throw new Error("config.baseUrl must be a url");
		}
		if (parsed.protocol !== "https:" && parsed.protocol !== "http:")
			throw new Error("config.baseUrl must be an http or https url");
		return override.replace(/\/+$/, "");
	}
	const template = spec.baseUrl;
	const filled = template.replace(/\{(\w+)\}/g, (_, name: string) => {
		const value = asString(config[name]).trim();
		if (!value) throw new Error(`config.${name} is required`);
		if (name.endsWith("Url")) {
			let parsed: URL;
			try {
				parsed = new URL(value);
			} catch {
				throw new Error(`config.${name} must be a url`);
			}
			if (parsed.protocol !== "https:" && parsed.protocol !== "http:")
				throw new Error(`config.${name} must be an http or https url`);
			return value.replace(/\/+$/, "");
		}
		if (!hostPart.test(value))
			throw new Error(`config.${name} has invalid characters`);
		return value;
	});
	return filled.replace(/\/+$/, "");
};

export const fillTemplate = (template: string, vars: Record<string, unknown>) =>
	template.replace(/\{(\w+)\}/g, (_, name: string) => asString(vars[name]));

type AuthResult = { headers: Record<string, string>; query: Record<string, string> };

const tokenRequestOf = (spec: SourceSpec, config: Config, mode: AuthMode): TokenRequest => {
	const tokenUrl =
		asString(config.tokenUrl).trim() ||
		(spec.auth.tokenUrl ? fillTemplate(spec.auth.tokenUrl, { ...config, baseUrl: resolveBase(spec, config) }) : "");
	return {
		tokenUrl,
		clientId: asString(config.clientId),
		clientSecret: asString(config.clientSecret) || undefined,
		scope:
			asString(config.scope) ||
			(spec.auth.scope ? fillTemplate(spec.auth.scope, { ...config, baseUrl: resolveBase(spec, config) }) : undefined),
		grant: mode === "oauth2-refresh" ? "refresh_token" : "client_credentials",
		refreshToken: asString(config.refreshToken) || undefined,
		clientAuth: spec.auth.tokenAuth,
		extra:
			spec.auth.tokenExtra && mode === "oauth2-client-credentials"
				? Object.fromEntries(
						Object.entries(spec.auth.tokenExtra)
							.map(([k, v]) => [k, fillTemplate(v, config)])
							.filter(([, v]) => v),
					)
				: undefined,
		timeoutMs: asNumber(config.timeoutMs, 15000),
	};
};

const jwtRequestOf = (spec: SourceSpec, config: Config) => {
	let account: Record<string, unknown> = {};
	const raw = asString(config.serviceAccountJson).trim();
	if (raw) {
		try {
			account = JSON.parse(raw) as Record<string, unknown>;
		} catch {
			throw new Error("config.serviceAccountJson is not valid json");
		}
	}
	return {
		tokenUrl:
			asString(config.tokenUrl).trim() ||
			asString(account.token_uri) ||
			(spec.auth.tokenUrl
				? fillTemplate(spec.auth.tokenUrl, { ...config, baseUrl: resolveBase(spec, config) })
				: ""),
		issuer: asString(config.clientEmail) || asString(account.client_email),
		privateKey: (asString(config.privateKey) || asString(account.private_key)).replace(/\\n/g, "\n"),
		keyId: asString(account.private_key_id) || undefined,
		scope: asString(config.scope) || spec.auth.scope || spec.auth.authorizeScope,
		subject: asString(config.subject) || undefined,
		audience: asString(config.audience) || undefined,
		timeoutMs: asNumber(config.timeoutMs, 15000),
	};
};

export const authModeOf = (spec: SourceSpec, config: Config): AuthMode => {
	const mode = (asString(config.authType) || spec.auth.default) as AuthMode;
	if (!spec.auth.modes.includes(mode))
		throw new Error(
			`authType ${mode} is not supported by ${spec.id}, use one of ${spec.auth.modes.join(", ")}`,
		);
	return mode;
};

const authFor = async (
	spec: SourceSpec,
	config: Config,
	force: boolean,
): Promise<AuthResult> => {
	const mode = authModeOf(spec, config);
	const out: AuthResult = { headers: {}, query: {} };
	if (mode === "none") return out;
	if (mode === "bearer" || mode === "api-key") {
		const token = asString(config.token);
		if (!token) throw new Error("config.token is required");
		if (mode === "bearer") {
			out.headers.authorization = `${spec.auth.tokenPrefix ?? "Bearer "}${token}`;
			return out;
		}
		const where = asString(config.apiKeyIn) || (spec.auth.query && !spec.auth.header ? "query" : "header");
		if (where === "query")
			out.query[asString(config.apiKeyName) || spec.auth.query || "api_key"] = token;
		else
			out.headers[(asString(config.apiKeyName) || spec.auth.header || "authorization").toLowerCase()] =
				`${spec.auth.prefix ?? ""}${token}`;
		return out;
	}
	if (mode === "basic") {
		const user = fillTemplate(spec.auth.basicUser ?? "{username}", config);
		const password = spec.auth.basicPassword !== undefined
			? fillTemplate(spec.auth.basicPassword, config)
			: asString(config.password) || asString(config.token);
		if (!user) throw new Error("config.username is required for basic auth");
		out.headers.authorization = `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;
		return out;
	}
	if (mode === "aws-sigv4") {
		if (!asString(config.accessKeyId) || !asString(config.secretAccessKey))
			throw new Error("config.accessKeyId and config.secretAccessKey are required");
		return out;
	}
	if (mode === "jwt-bearer") {
		if (force) invalidateJwt();
		out.headers.authorization = `${spec.auth.tokenPrefix ?? "Bearer "}${await jwtAccessToken(jwtRequestOf(spec, config), force)}`;
		return out;
	}
	const req = tokenRequestOf(spec, config, mode);
	if (force) invalidateToken(req);
	out.headers.authorization = `${spec.auth.tokenPrefix ?? "Bearer "}${await accessToken(req, force)}`;
	return out;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const lastRequestAt = new Map<string, number>();

const throttle = async (origin: string, rps: number) => {
	if (!rps || rps <= 0) return;
	const interval = 1000 / rps;
	const last = lastRequestAt.get(origin) ?? 0;
	const wait = last + interval - Date.now();
	lastRequestAt.set(origin, Math.max(Date.now(), last + interval));
	if (wait > 0) await sleep(wait);
};

export class RateLimited extends Error {
	constructor(readonly retryAfterMs: number) {
		super(`rate limited, retry after ${Math.ceil(retryAfterMs / 1000)}s`);
	}
}

const waitFor = (res: Response | null, attempt: number, base: number) => {
	if (!res) return base * 2 ** attempt;
	const header = res.headers.get("retry-after");
	if (header) {
		const seconds = Number(header);
		if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
		const date = Date.parse(header);
		if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
	}
	const remaining = res.headers.get("x-ratelimit-remaining");
	const reset = res.headers.get("x-ratelimit-reset");
	if (reset && (remaining === "0" || res.status === 429)) {
		const value = Number(reset);
		if (Number.isFinite(value))
			return value > 1e9 ? Math.max(0, value * 1000 - Date.now()) : value * 1000;
	}
	return base * 2 ** attempt;
};

const isRateLimit = (res: Response) =>
	res.status === 429 ||
	(res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0");

export type Tls = { cert?: string; key?: string; ca?: string };

export type Job = {
	tls?: Tls;
	spec: SourceSpec;
	config: Config;
	headers: Record<string, string>;
	timeoutMs: number;
	maxRetries: number;
	backoffMs: number;
	maxWaitMs: number;
	rps: number;
};

const tlsOf = (config: Config): Tls | undefined => {
	const cert = asString(config.clientCert);
	const key = asString(config.clientKey);
	const ca = asString(config.caCert);
	if (!cert && !key && !ca) return undefined;
	if (Boolean(cert) !== Boolean(key))
		throw new Error("config.clientCert and config.clientKey must be set together");
	return { cert: cert || undefined, key: key || undefined, ca: ca || undefined };
};

export const makeJob = (
	spec: SourceSpec,
	config: Config,
	headers: Record<string, string> = {},
): Job => ({
	spec,
	config,
	tls: tlsOf(config),
	headers: Object.fromEntries(
		Object.entries({ ...(spec.headers ?? {}), ...headers }).map(([k, v]) => [k.toLowerCase(), v]),
	),
	timeoutMs: Math.max(1, asNumber(config.timeoutMs, 20000)),
	maxRetries: Math.min(Math.max(0, asNumber(config.maxRetries, 3)), 10),
	backoffMs: Math.max(0, asNumber(config.backoffMs, 250)),
	maxWaitMs: Math.max(0, asNumber(config.maxWaitMs, 60000)),
	rps: asNumber(config.requestsPerSecond, spec.requestsPerSecond ?? 0),
});

export const send = async (
	job: Job,
	method: string,
	url: URL,
	body: unknown,
	extraHeaders: Record<string, string>,
	bodyFormat: "json" | "form" | "multipart" = "json",
) => {
	let reauthed = false;
	let force = false;
	let last = "";
	for (let attempt = 0; attempt <= job.maxRetries; attempt++) {
		await assertPublicTarget(url.toString());
		await throttle(url.origin, job.rps);
		const auth = await authFor(job.spec, job.config, force);
		force = false;
		const target = new URL(url);
		for (const [k, v] of Object.entries(auth.query)) target.searchParams.set(k, v);
		const headers: Record<string, string> = {
			accept: "application/json",
			...job.headers,
			...extraHeaders,
			...auth.headers,
		};
		let payload: string | FormData | undefined;
		if (method !== "GET" && body !== undefined) {
			if (typeof body === "string") payload = body;
			else if (bodyFormat === "form") {
				payload = new URLSearchParams(
					Object.entries(body as Record<string, unknown>).map(([k, v]) => [k, String(v)]),
				).toString();
				headers["content-type"] ??= "application/x-www-form-urlencoded";
			} else if (bodyFormat === "multipart") {
				const form = new FormData();
				for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
					const file = v as { filename?: string; content?: string; type?: string } | null;
					if (file && typeof file === "object" && file.filename)
						form.append(k, new Blob([file.content ?? ""], { type: file.type ?? "application/octet-stream" }), file.filename);
					else form.append(k, typeof v === "string" ? v : JSON.stringify(v));
				}
				payload = form;
			} else {
				payload = JSON.stringify(body);
				headers["content-type"] ??= "application/json";
			}
		}
		if (authModeOf(job.spec, job.config) === "aws-sigv4") {
			if (payload instanceof FormData) throw new Error("sigv4 cannot sign multipart bodies");
			Object.assign(
				headers,
				signV4({
					method,
					url: target,
					headers,
					body: payload,
					region: asString(job.config.region) || "us-east-1",
					service: asString(job.config.awsService) || job.spec.auth.awsService || "execute-api",
					accessKeyId: asString(job.config.accessKeyId),
					secretAccessKey: asString(job.config.secretAccessKey),
					sessionToken: asString(job.config.sessionToken) || undefined,
				}),
			);
		}
		let res: Response | null = null;
		try {
			res = await fetch(target, {
				method,
				headers,
				body: payload,
				redirect: "manual",
				signal: AbortSignal.timeout(job.timeoutMs),
				...(job.tls ? { tls: job.tls } : {}),
			} as RequestInit);
		} catch (e) {
			last = (e as Error).message;
			if (attempt === job.maxRetries) break;
			await sleep(Math.min(job.backoffMs * 2 ** attempt, job.maxWaitMs));
			continue;
		}
		if (res.status === 401 && !reauthed && authModeOf(job.spec, job.config).startsWith("oauth2")) {
			reauthed = true;
			force = true;
			await res.arrayBuffer().catch(() => undefined);
			attempt--;
			continue;
		}
		if (isRateLimit(res) || res.status >= 500 || res.status === 408) {
			last = `status ${res.status}`;
			const delay = waitFor(res, attempt, job.backoffMs);
			await res.arrayBuffer().catch(() => undefined);
			if (isRateLimit(res) && delay > job.maxWaitMs) throw new RateLimited(delay);
			if (attempt === job.maxRetries) break;
			await sleep(Math.min(delay, job.maxWaitMs));
			continue;
		}
		if (res.status >= 300 && res.status < 400)
			throw new Error(`redirect (${res.status}) not followed`);
		if (!res.ok) {
			const text = (await res.text().catch(() => "")).slice(0, 300);
			throw new Error(`${job.spec.id} request failed: ${res.status}${text ? ` ${text}` : ""}`);
		}
		return res;
	}
	throw new Error(
		`${job.spec.id} request failed after ${job.maxRetries + 1} attempts: ${last}`,
	);
};

const sameOrigin = (next: URL, base: URL) => {
	if (next.origin !== base.origin)
		throw new Error(`refusing to follow pagination link to ${next.origin}`);
	return next;
};

const nextLink = (header: string | null, base: URL) => {
	if (!header) return null;
	for (const part of header.split(/,\s*(?=<)/)) {
		const m = part.match(/<([^>]+)>\s*;(.*)/);
		if (m && /rel\s*=\s*"?([^";]*\s)?next(\s[^";]*)?"?/i.test(m[2])) {
			if (/results\s*=\s*"false"/i.test(m[2])) return null;
			return sameOrigin(new URL(m[1], base), base);
		}
	}
	return null;
};

const paramsOf = (where: Where | undefined) => where ?? "query";

const cloneBody = (body: unknown) =>
	body === undefined || typeof body === "string"
		? body
		: (JSON.parse(JSON.stringify(body)) as unknown);

export type RunOptions = {
	pageLimit?: number;
	rowLimit?: number;
	mode?: "full" | "incremental";
	state?: StateStore;
};

export type RunResult = {
	rows: Row[];
	pages: number;
	truncated: boolean;
	cursor?: string | number;
};

const larger = (
	best: string | number | undefined,
	item: unknown,
	field: string,
) => {
	const v = getPath(item, field);
	if (typeof v !== "string" && typeof v !== "number") return best;
	return best === undefined || v > best ? v : best;
};

export const sourceStateKey = (spec: SourceSpec, config: Config, stream: string) => {
	const visible = Object.fromEntries(
		Object.entries(config)
			.filter(
				([k]) =>
					!spec.fields.some((f) => f.key === k && f.secret) &&
					!/secret|token|password|refresh|^(syncMode|maxPages|maxRows|timeoutMs|maxRetries|backoffMs|maxWaitMs|requestsPerSecond)$/i.test(k),
			)
			.sort(([a], [b]) => a.localeCompare(b)),
	);
	return createHash("sha256")
		.update(JSON.stringify([spec.id, stream, visible]))
		.digest("hex");
};

export const streamNameOf = (spec: SourceSpec, config: Config) =>
	asString(config.stream).trim() || spec.streams[0] || "default";

export const runSource = async (
	spec: SourceSpec,
	input: Config,
	options: RunOptions = {},
): Promise<RunResult> => {
	const config: Config = { ...(spec.defaults ?? {}) };
	for (const [k, v] of Object.entries(input))
		if (v !== undefined && v !== null && v !== "") config[k] = v;
	const stream = streamNameOf(spec, config);
	const state = options.state ?? kvState;
	const incrementalOn = options.mode === "incremental" || asString(config.syncMode) === "incremental";
	const key = sourceStateKey(spec, config, stream);
	const stored = incrementalOn ? await state.get(key) : undefined;
	const probe = spec.stream({ config, stream });
	const incr = probe.incremental;
	const since = incrementalOn && incr ? (stored?.cursor ?? incr.initial) : undefined;
	const streamSpec = since === undefined ? probe : spec.stream({ config, stream, since });
	const base = resolveBase(spec, config);

	const maxPages = Math.min(Math.max(1, asNumber(config.maxPages, 200)), options.pageLimit ?? 5000);
	const maxRows = Math.min(Math.max(1, asNumber(config.maxRows, 500_000)), options.rowLimit ?? Number.MAX_SAFE_INTEGER);
	const job = makeJob(spec, config, streamSpec.headers);

	const pg: PaginationSpec = streamSpec.pagination ?? { type: "none" };
	const method = streamSpec.method ?? "GET";
	const first = new URL(
		/^https?:\/\//.test(streamSpec.path)
			? streamSpec.path
			: `${base}${streamSpec.path === "" || streamSpec.path.startsWith("/") ? "" : "/"}${streamSpec.path}`,
	);
	for (const [k, v] of Object.entries(streamSpec.query ?? {}))
		if (v !== undefined && v !== null && v !== "") first.searchParams.set(k, String(v));
	if (since !== undefined && incr?.param)
		first.searchParams.set(incr.param, formatSince(since, incr.format));

	const body = cloneBody(streamSpec.body) as Record<string, unknown> | string | undefined;
	const setParam = (where: Where | undefined, url: URL, name: string, value: string | number) => {
		if (paramsOf(where) === "body" && typeof body === "object" && body !== null)
			setPath(body, name, value);
		else url.searchParams.set(name, String(value));
	};

	const limit = "limit" in pg && pg.limit ? Number(pg.limit) : 0;
	const limitParam = "limitParam" in pg ? pg.limitParam : undefined;
	const limitIn = "in" in pg ? pg.in : undefined;
	const applyLimit = (url: URL) => {
		if (limit && limitParam) setParam(limitIn, url, limitParam, limit);
	};

	let offset = 0;
	let page = pg.type === "page" ? (pg.start ?? 1) : 1;
	let url: URL | null = new URL(first);
	const descending = Boolean(incr?.descending) && incrementalOn && pg.type === "last-id";
	const resume = descending && options.rowLimit === undefined ? stored?.pending : undefined;
	if (resume && pg.type === "last-id") url.searchParams.set(pg.param, resume.after);
	let after: string | undefined = resume?.after;
	let reachedCursor = false;
	const setOffset = (target: URL, value: number) => {
		if (pg.type !== "offset") return;
		if (pg.template)
			target.searchParams.set(
				pg.template.param,
				pg.template.text
					.replaceAll("{offset}", String(value))
					.replaceAll("{position}", String(value + 1))
					.replaceAll("{limit}", String(limit)),
			);
		else setParam(pg.in, target, pg.offsetParam ?? "offset", value);
	};
	setOffset(url, offset);
	let curMethod = method;
	let curBody = body;
	if (pg.type === "page") setParam(pg.in, url, pg.pageParam ?? "page", page);
	applyLimit(url);

	const rows: Row[] = [];
	let best: string | number | undefined;
	let pages = 0;
	let truncated = false;

	while (url) {
		if (pages >= maxPages) {
			truncated = true;
			break;
		}
		const res = await send(job, curMethod, url, curBody, {}, streamSpec.bodyFormat);
		pages++;
		const text = await res.text();
		const contentType = res.headers.get("content-type") ?? "";
		const format = streamSpec.format ?? detectFormat(contentType);
		let data: unknown = null;
		try {
			data = parseBody(format, text, contentType, { delimiter: streamSpec.delimiter });
		} catch (e) {
			throw new Error(`${spec.id} response was not valid ${format}: ${(e as Error).message}`);
		}
		const failed = streamSpec.failIf
			? streamSpec.failIf.equals === undefined
				? getPath(data, streamSpec.failIf.path) != null
				: getPath(data, streamSpec.failIf.path) === streamSpec.failIf.equals
			: false;
		if (streamSpec.failIf && failed)
			throw new Error(
				`${spec.id} api error: ${asString(getPath(data, streamSpec.failIf.messagePath)) || "unknown"}`,
			);
		const found = streamSpec.records ? streamSpec.records(data) : getPath(data, streamSpec.recordPath);
		const batch = Array.isArray(found) ? found : found === undefined || found === null ? [] : [found];
		for (const item of batch) {
			if (rows.length >= maxRows) break;
			if (descending && incr?.field && since !== undefined) {
				const v = getPath(item, incr.field);
				if ((typeof v === "number" || typeof v === "string") && v < since) {
					reachedCursor = true;
					continue;
				}
			}
			if (incr?.field) best = larger(best, item, incr.field);
			const mapped = streamSpec.map ? streamSpec.map(item) : item;
			if (mapped === null || mapped === undefined) continue;
			let record = mapped;
			if (streamSpec.drop?.length && typeof record === "object" && !Array.isArray(record)) {
				record = { ...(record as Record<string, unknown>) };
				for (const name of streamSpec.drop) delete (record as Record<string, unknown>)[name];
			}
			rows.push(flatten(record, streamSpec.separator ?? "_"));
		}
		if (pg.type === "last-id" && batch.length) {
			const last = getPath(batch[batch.length - 1], pg.idField ?? "id");
			if (typeof last === "string" || typeof last === "number") after = String(last);
		}
		if (reachedCursor) break;
		if (rows.length >= maxRows) {
			truncated = true;
			break;
		}
		if (batch.length === 0 || pg.type === "none") break;
		if (streamSpec.stopWhen && getPath(data, streamSpec.stopWhen.path) === streamSpec.stopWhen.equals) break;
		const nextUrl = new URL(url);
		if (pg.type === "offset") {
			if (limit && batch.length < limit && pg.shortStops !== false) break;
			offset += batch.length;
			setOffset(nextUrl, offset);
		} else if (pg.type === "page") {
			if (limit && batch.length < limit && pg.shortStops !== false) break;
			page++;
			setParam(pg.in, nextUrl, pg.pageParam ?? "page", page);
		} else if (pg.type === "cursor") {
			const cursor = getPath(data, pg.cursorPath);
			if (cursor === undefined || cursor === null || cursor === "" || cursor === false) break;
			if (pg.hasMorePath && getPath(data, pg.hasMorePath) === false) break;
			setParam(pg.in, nextUrl, pg.cursorParam, String(cursor));
		} else if (pg.type === "last-id") {
			if (getPath(data, pg.hasMorePath) !== true) break;
			const lastId = getPath(batch[batch.length - 1], pg.idField ?? "id");
			if (lastId === undefined || lastId === null) break;
			nextUrl.searchParams.set(pg.param, String(lastId));
		} else if (pg.type === "next-url") {
			const value = getPath(data, pg.nextPath);
			if (typeof value !== "string" || !value) break;
			url = sameOrigin(new URL(value, url), first);
			continue;
		} else if (pg.type === "custom") {
			const next = pg.next(data, { page: pages, rows: rows.length, url });
			if (!next) break;
			url = sameOrigin(new URL(next.url, url), first);
			curMethod = next.method ?? "GET";
			curBody = next.body as typeof curBody;
			continue;
		} else if (pg.type === "link-header") {
			url = nextLink(res.headers.get("link"), first);
			continue;
		} else throw new Error(`unknown pagination type: ${(pg as { type: string }).type}`);
		url = nextUrl;
	}

	let outRows = rows;
	let cursor: string | number | undefined = best;

	if (incrementalOn && incr && options.rowLimit === undefined) {
		const keyField = streamSpec.key ?? "id";
		const merged: Record<string, Row> = { ...(stored?.rows ?? {}) };
		let anonymous = Object.keys(merged).filter((k) => k.startsWith("__")).length;
		for (const row of rows) {
			const id = row[keyField];
			merged[id === null || id === undefined ? `__${anonymous++}` : String(id)] = row;
		}
		const entries = Object.entries(merged);
		const kept = entries.length > maxRows ? entries.slice(entries.length - maxRows) : entries;
		outRows = kept.map(([, row]) => row);
		const high = resume && (best === undefined || resume.high > best) ? resume.high : best;
		if (descending && truncated && after !== undefined && high !== undefined) {
			cursor = stored?.cursor;
			await state.set(key, { cursor, rows: Object.fromEntries(kept), pending: { high, after } });
		} else {
			cursor = high !== undefined && (stored?.cursor === undefined || high > stored.cursor) ? high : stored?.cursor;
			await state.set(key, { cursor, rows: Object.fromEntries(kept) });
		}
	}

	return { rows: outRows, pages, truncated, cursor };
};

export const resetSourceState = async (spec: SourceSpec, config: Config, state: StateStore = kvState) => {
	await state.set(sourceStateKey(spec, config, streamNameOf(spec, config)), {});
};

const typeOf = (value: string | number | boolean) => {
	if (typeof value === "number") return Number.isInteger(value) ? "INTEGER" : "DOUBLE";
	if (typeof value === "boolean") return "BOOLEAN";
	return "STRING";
};

export const previewSource = async (spec: SourceSpec, config: Config, sample = 20) => {
	const { rows, pages } = await runSource(spec, config, {
		pageLimit: 1,
		rowLimit: sample,
		state: memoryState(),
	});
	const columns: Array<{ name: string; type: string | null }> = [];
	for (const row of rows)
		for (const [name, value] of Object.entries(row)) {
			let column = columns.find((c) => c.name === name);
			if (!column) {
				column = { name, type: null };
				columns.push(column);
			}
			if (value === null) continue;
			const t = typeOf(value);
			if (column.type === null || column.type === t) column.type = t;
			else if (["INTEGER", "DOUBLE"].includes(column.type) && ["INTEGER", "DOUBLE"].includes(t))
				column.type = "DOUBLE";
			else column.type = "STRING";
		}
	return { columns: columns.map((c) => ({ name: c.name, type: c.type ?? "STRING" })), rows, pages };
};

export const testSource = async (spec: SourceSpec, config: Config) => {
	const started = Date.now();
	try {
		const { rows } = await runSource(spec, config, {
			pageLimit: 1,
			rowLimit: 1,
			state: memoryState(),
		});
		return { ok: true, sampleRecords: rows.length, ms: Date.now() - started };
	} catch (e) {
		return { ok: false, error: (e as Error).message, ms: Date.now() - started };
	}
};

export const commonFields = (auth: AuthSpec): FieldSpec[] => {
	const fields: FieldSpec[] = [
		{ key: "baseUrl", label: "Base url override", required: false },
		{ key: "stream", label: "Stream to sync", required: false },
		{ key: "syncMode", label: "Sync mode (full or incremental)", required: false },
		{ key: "authType", label: `Auth (${auth.modes.join(", ")})`, required: false },
	];
	const has = (...modes: AuthMode[]) => modes.some((m) => auth.modes.includes(m));
	if (has("bearer", "api-key", "basic"))
		fields.push({ key: "token", label: "Token or api key", required: false, secret: true });
	if (has("basic")) {
		fields.push({ key: "username", label: "Username", required: false });
		fields.push({ key: "password", label: "Password", required: false, secret: true });
	}
	if (has("oauth2-client-credentials", "oauth2-refresh")) {
		fields.push({ key: "clientId", label: "Oauth client id", required: false });
		fields.push({ key: "clientSecret", label: "Oauth client secret", required: false, secret: true });
		fields.push({ key: "tokenUrl", label: "Oauth token url", required: false });
		fields.push({ key: "scope", label: "Oauth scope", required: false });
	}
	if (has("oauth2-refresh"))
		fields.push({ key: "refreshToken", label: "Oauth refresh token", required: false, secret: true });
	if (has("jwt-bearer")) {
		fields.push({ key: "serviceAccountJson", label: "Service account json", required: false, secret: true });
		fields.push({ key: "clientEmail", label: "Jwt issuer, the service account email", required: false });
		fields.push({ key: "privateKey", label: "Jwt private key", required: false, secret: true });
		fields.push({ key: "subject", label: "Jwt subject to impersonate", required: false });
		fields.push({ key: "tokenUrl", label: "Oauth token url", required: false });
		fields.push({ key: "scope", label: "Oauth scope", required: false });
	}
	if (has("aws-sigv4")) {
		fields.push({ key: "accessKeyId", label: "Aws access key id", required: false });
		fields.push({ key: "secretAccessKey", label: "Aws secret access key", required: false, secret: true });
		fields.push({ key: "sessionToken", label: "Aws session token", required: false, secret: true });
		fields.push({ key: "region", label: "Aws region", required: false });
	}
	fields.push(
		{ key: "clientCert", label: "Client certificate pem for mtls", required: false, secret: true },
		{ key: "clientKey", label: "Client private key pem for mtls", required: false, secret: true },
		{ key: "caCert", label: "Ca certificate pem", required: false, secret: true },
	);
	fields.push(
		{ key: "maxPages", label: "Max pages", required: false },
		{ key: "maxRows", label: "Max rows", required: false },
		{ key: "requestsPerSecond", label: "Max requests per second", required: false },
	);
	return fields.filter((f, i) => fields.findIndex((g) => g.key === f.key) === i);
};

export const kindOf = (spec: SourceSpec): ConnectorKind => ({
	id: spec.id as ConnectorKindId,
	name: spec.name,
	description: spec.description,
	configFields: [...spec.fields, ...commonFields(spec.auth)],
	pull: async (config) => (await runSource(spec, config)).rows,
});

export { OAuthError };
