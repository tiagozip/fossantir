import { assertPublicUrl } from "./egress";
import type { ConnectorKind, ConnectorKindId, Row } from "./connectors";

type Pagination = {
	type?: "none" | "offset" | "page" | "cursor" | "link-header";
	limit?: number;
	limitParam?: string;
	offsetParam?: string;
	pageParam?: string;
	startPage?: number;
	cursorParam?: string;
	cursorPath?: string;
};

type Incremental = {
	param?: string;
	field?: string;
	initial?: string | number;
};

type RestConfig = {
	url: string;
	method: string;
	headers: Record<string, string>;
	query: Record<string, string>;
	body: unknown;
	authType: string;
	authSecret: string;
	authUser: string;
	apiKeyName: string;
	apiKeyIn: string;
	recordPath: string;
	pagination: Pagination;
	incremental: Incremental | null;
	maxPages: number;
	maxRows: number;
	timeoutMs: number;
	maxRetries: number;
	backoffMs: number;
	separator: string;
};

export const restKindId = "rest-api" as ConnectorKindId;

const hardMaxPages = 1000;
const incrementalState = new Map<string, string | number>();

const asRecord = (value: unknown): Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};

const asStringMap = (value: unknown) =>
	Object.fromEntries(
		Object.entries(asRecord(value)).map(([k, v]) => [k, String(v)]),
	);

const asNumber = (value: unknown, fallback: number) => {
	if (value === null || value === undefined || value === "") return fallback;
	const n = Number(value);
	return Number.isFinite(n) ? n : fallback;
};

const asString = (value: unknown) => (typeof value === "string" ? value : "");

export const parseConfig = (config: Record<string, unknown>): RestConfig => {
	const url = asString(config.url).trim();
	if (!url) throw new Error("config.url is required");
	const method = (asString(config.method) || "GET").toUpperCase();
	if (!["GET", "POST"].includes(method))
		throw new Error("config.method must be GET or POST");
	const incremental = asRecord(config.incremental);
	return {
		url,
		method,
		headers: asStringMap(config.headers),
		query: asStringMap(config.query),
		body: config.body,
		authType: asString(config.authType) || "none",
		authSecret: asString(config.authSecret),
		authUser: asString(config.authUser),
		apiKeyName: asString(config.apiKeyName) || "x-api-key",
		apiKeyIn: asString(config.apiKeyIn) || "header",
		recordPath: asString(config.recordPath),
		pagination: asRecord(config.pagination) as Pagination,
		incremental: incremental.param ? (incremental as Incremental) : null,
		maxPages: Math.min(
			Math.max(1, asNumber(config.maxPages, 100)),
			hardMaxPages,
		),
		maxRows: Math.max(1, asNumber(config.maxRows, 1_000_000)),
		timeoutMs: Math.max(1, asNumber(config.timeoutMs, 15000)),
		maxRetries: Math.min(Math.max(0, asNumber(config.maxRetries, 3)), 10),
		backoffMs: Math.max(0, asNumber(config.backoffMs, 250)),
		separator: asString(config.separator) || "_",
	};
};

export { isPrivateAddress } from "./egress";

export const assertPublicTarget = (target: string) => assertPublicUrl(target);

const pathGet = (value: unknown, path: string): unknown => {
	if (!path) return value;
	let cur = value;
	for (const part of path.split(".")) {
		if (cur === null || cur === undefined) return undefined;
		cur = Array.isArray(cur)
			? cur[Number(part)]
			: (cur as Record<string, unknown>)[part];
	}
	return cur;
};

const scalar = (value: unknown): string | number | boolean | null => {
	if (value === null || value === undefined) return null;
	if (
		typeof value === "string" ||
		typeof value === "number" ||
		typeof value === "boolean"
	)
		return value;
	return JSON.stringify(value);
};

export const flatten = (
	value: unknown,
	separator = "_",
	prefix = "",
	out: Row = {},
): Row => {
	if (!prefix && (value === null || typeof value !== "object" || Array.isArray(value))) {
		out.value = scalar(value);
		return out;
	}
	for (const [key, v] of Object.entries(asRecord(value))) {
		const name = prefix ? `${prefix}${separator}${key}` : key;
		if (v !== null && typeof v === "object" && !Array.isArray(v)) {
			if (Object.keys(v).length === 0) out[name] = null;
			else flatten(v, separator, name, out);
			continue;
		}
		out[name] = scalar(v);
	}
	return out;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const retryDelay = (res: Response | null, attempt: number, base: number) => {
	const header = res?.headers.get("retry-after");
	const seconds = Number(header);
	if (header && Number.isFinite(seconds) && seconds >= 0)
		return Math.min(seconds * 1000, 30000);
	return Math.min(base * 2 ** attempt, 30000);
};

const authed = (cfg: RestConfig, url: URL, headers: Record<string, string>) => {
	if (cfg.authType === "none") return;
	if (!cfg.authSecret) throw new Error("config.authSecret is required");
	if (cfg.authType === "bearer") headers.authorization = `Bearer ${cfg.authSecret}`;
	else if (cfg.authType === "basic")
		headers.authorization = `Basic ${Buffer.from(`${cfg.authUser}:${cfg.authSecret}`).toString("base64")}`;
	else if (cfg.authType === "api-key") {
		if (cfg.apiKeyIn === "query")
			url.searchParams.set(cfg.apiKeyName, cfg.authSecret);
		else headers[cfg.apiKeyName.toLowerCase()] = cfg.authSecret;
	} else throw new Error(`unknown authType: ${cfg.authType}`);
};

const request = async (cfg: RestConfig, url: URL) => {
	await assertPublicTarget(url.toString());
	const headers: Record<string, string> = {
		accept: "application/json",
		...Object.fromEntries(
			Object.entries(cfg.headers).map(([k, v]) => [k.toLowerCase(), v]),
		),
	};
	authed(cfg, url, headers);
	let payload: string | undefined;
	if (cfg.method === "POST" && cfg.body !== undefined) {
		payload = typeof cfg.body === "string" ? cfg.body : JSON.stringify(cfg.body);
		headers["content-type"] ??= "application/json";
	}
	let last = "";
	for (let attempt = 0; attempt <= cfg.maxRetries; attempt++) {
		let res: Response | null = null;
		try {
			res = await fetch(url, {
				method: cfg.method,
				headers,
				body: payload,
				redirect: "manual",
				signal: AbortSignal.timeout(cfg.timeoutMs),
			});
		} catch (e) {
			last = (e as Error).message;
			if (attempt === cfg.maxRetries) break;
			await sleep(retryDelay(null, attempt, cfg.backoffMs));
			continue;
		}
		if (res.status === 429 || res.status >= 500) {
			last = `status ${res.status}`;
			if (attempt === cfg.maxRetries) break;
			const delay = retryDelay(res, attempt, cfg.backoffMs);
			await res.arrayBuffer().catch(() => undefined);
			await sleep(delay);
			continue;
		}
		if (res.status >= 300 && res.status < 400)
			throw new Error(`redirect (${res.status}) not followed`);
		if (!res.ok) throw new Error(`rest request failed: ${res.status}`);
		return res;
	}
	throw new Error(
		`rest request failed after ${cfg.maxRetries + 1} attempts: ${last}`,
	);
};

const nextLink = (header: string | null, base: URL) => {
	if (!header) return null;
	for (const part of header.split(/,\s*(?=<)/)) {
		const m = part.match(/<([^>]+)>\s*;(.*)/);
		if (m && /rel\s*=\s*"?([^";]*\s)?next(\s[^";]*)?"?/i.test(m[2]))
			return new URL(m[1], base);
	}
	return null;
};

const incrementalKey = (cfg: RestConfig) =>
	JSON.stringify([cfg.url, cfg.method, cfg.query, cfg.incremental?.param]);

export const forgetIncremental = () => incrementalState.clear();

const fetchRows = async (
	config: Record<string, unknown>,
	options: {
		pageLimit?: number;
		rowLimit?: number;
		since?: string | number;
	} = {},
) => {
	const cfg = parseConfig(config);
	const pg = cfg.pagination;
	const type = pg.type ?? "none";
	const limit = pg.limit ? Number(pg.limit) : 0;
	const rows: Row[] = [];
	const raw: unknown[] = [];
	const maxPages = Math.min(cfg.maxPages, options.pageLimit ?? cfg.maxPages);
	const cap = Math.min(cfg.maxRows, options.rowLimit ?? cfg.maxRows);
	const key = incrementalKey(cfg);
	const since = cfg.incremental
		? (options.since ??
			incrementalState.get(key) ??
			cfg.incremental.initial)
		: undefined;

	const build = (offset: number, page: number, cursor: string | null) => {
		const url = new URL(cfg.url);
		for (const [k, v] of Object.entries(cfg.query)) url.searchParams.set(k, v);
		if (cfg.incremental?.param && since !== undefined)
			url.searchParams.set(cfg.incremental.param, String(since));
		if (limit && pg.limitParam)
			url.searchParams.set(pg.limitParam, String(limit));
		if (type === "offset")
			url.searchParams.set(pg.offsetParam ?? "offset", String(offset));
		if (type === "page")
			url.searchParams.set(pg.pageParam ?? "page", String(page));
		if (type === "cursor" && cursor)
			url.searchParams.set(pg.cursorParam ?? "cursor", cursor);
		return url;
	};

	let offset = 0;
	let page = pg.startPage ?? 1;
	let cursor: string | null = null;
	let next: URL | null = build(offset, page, cursor);
	let pages = 0;
	let truncated = false;

	while (next) {
		if (pages >= maxPages) {
			truncated = true;
			break;
		}
		const res = await request(cfg, next);
		pages++;
		const data = await res.json();
		const found = pathGet(data, cfg.recordPath);
		const batch = Array.isArray(found)
			? found
			: found === undefined || found === null
				? []
				: [found];
		for (const item of batch) {
			if (rows.length >= cap) break;
			raw.push(item);
			rows.push(flatten(item, cfg.separator));
		}
		if (rows.length >= cap) {
			truncated = true;
			break;
		}
		if (batch.length === 0 || type === "none") break;
		if (type === "offset") {
			if (limit && batch.length < limit) break;
			offset += batch.length;
			next = build(offset, page, cursor);
		} else if (type === "page") {
			if (limit && batch.length < limit) break;
			page++;
			next = build(offset, page, cursor);
		} else if (type === "cursor") {
			const value = pathGet(data, pg.cursorPath ?? "next_cursor");
			if (value === undefined || value === null || value === "") break;
			cursor = String(value);
			next = build(offset, page, cursor);
		} else if (type === "link-header") {
			next = nextLink(res.headers.get("link"), next);
		} else throw new Error(`unknown pagination type: ${type}`);
	}

	return { rows, raw, pages, truncated, cfg, key };
};

const maxOf = (items: unknown[], field: string) => {
	let best: string | number | undefined;
	for (const item of items) {
		const v = pathGet(item, field);
		if (typeof v !== "string" && typeof v !== "number") continue;
		if (best === undefined || v > best) best = v;
	}
	return best;
};

export const pullRest = async (config: Record<string, unknown>) => {
	const { rows, raw, cfg, key } = await fetchRows(config);
	const field = cfg.incremental?.field;
	if (field) {
		const best = maxOf(raw, field);
		if (best !== undefined) incrementalState.set(key, best);
	}
	return rows;
};

export const pullRestIncremental = async (
	config: Record<string, unknown>,
	state: Record<string, unknown>,
) => {
	const previous =
		typeof state.since === "string" || typeof state.since === "number"
			? state.since
			: undefined;
	const { rows, raw, cfg, key } = await fetchRows(config, { since: previous });
	const field = cfg.incremental?.field;
	if (!cfg.incremental || !field) return { rows, state, append: false };
	const best = maxOf(raw, field);
	const since = best ?? previous;
	if (since !== undefined) incrementalState.set(key, since);
	return { rows, state: { since }, append: previous !== undefined };
};

export const lastIncrementalValue = (config: Record<string, unknown>) =>
	incrementalState.get(incrementalKey(parseConfig(config)));

const typeOf = (value: string | number | boolean) => {
	if (typeof value === "number")
		return Number.isInteger(value) ? "INTEGER" : "DOUBLE";
	if (typeof value === "boolean") return "BOOLEAN";
	return "STRING";
};

const numeric = ["INTEGER", "DOUBLE"];

export const schemaPreview = async (
	config: Record<string, unknown>,
	sample = 20,
) => {
	const { rows, pages } = await fetchRows(config, {
		pageLimit: 1,
		rowLimit: sample,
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
			else if (numeric.includes(column.type) && numeric.includes(t))
				column.type = "DOUBLE";
			else column.type = "STRING";
		}
	return {
		columns: columns.map((c) => ({ name: c.name, type: c.type ?? "STRING" })),
		rows,
		pages,
	};
};

export const testConnection = async (config: Record<string, unknown>) => {
	const started = Date.now();
	try {
		const { rows } = await fetchRows(config, { pageLimit: 1, rowLimit: 1 });
		return { ok: true, sampleRecords: rows.length, ms: Date.now() - started };
	} catch (e) {
		return { ok: false, error: (e as Error).message, ms: Date.now() - started };
	}
};

export const restKind: ConnectorKind = {
	id: restKindId,
	name: "REST API",
	description:
		"pull json records from an http api with auth, pagination, retries and incremental sync",
	configFields: [
		{ key: "url", label: "Url", required: true },
		{ key: "method", label: "Method (GET or POST)", required: false },
		{ key: "headers", label: "Headers (object)", required: false },
		{ key: "query", label: "Query params (object)", required: false },
		{ key: "body", label: "Request body", required: false },
		{
			key: "authType",
			label: "Auth (none, bearer, basic, api-key)",
			required: false,
		},
		{ key: "authUser", label: "Basic auth username", required: false },
		{
			key: "authSecret",
			label: "Token, password or api key",
			required: false,
			secret: true,
		},
		{ key: "apiKeyName", label: "Api key name", required: false },
		{
			key: "apiKeyIn",
			label: "Api key location (header or query)",
			required: false,
		},
		{ key: "recordPath", label: "Record path (dot path)", required: false },
		{ key: "pagination", label: "Pagination (object)", required: false },
		{ key: "incremental", label: "Incremental (object)", required: false },
		{ key: "maxPages", label: "Max pages", required: false },
		{ key: "timeoutMs", label: "Request timeout ms", required: false },
		{ key: "maxRetries", label: "Max retries", required: false },
	],
	pull: pullRest,
	pullIncremental: pullRestIncremental,
};
