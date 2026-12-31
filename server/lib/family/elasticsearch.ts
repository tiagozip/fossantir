import type { Row } from "../connectors";
import {
	type Column,
	ConfigError,
	defineFamily,
	type Entry,
	type FamilyKind,
	type FieldSpec,
	flatten,
	plain,
	text,
	withTimeout,
} from "./core";
import { httpRequest, trimSlash } from "./http";

export const mapEsType = (native: string) => {
	if (native === "long" || native === "unsigned_long") return "LONG";
	if (["integer", "short", "byte"].includes(native)) return "INTEGER";
	if (["float", "half_float"].includes(native)) return "FLOAT";
	if (["double", "scaled_float"].includes(native)) return "DOUBLE";
	if (native === "boolean") return "BOOLEAN";
	if (native === "date" || native === "date_nanos") return "TIMESTAMP";
	return "STRING";
};

const forbidden = new Set([
	"script",
	"script_score",
	"script_fields",
	"runtime_mappings",
	"stored_fields",
]);

const checkQuery = (value: unknown) => {
	if (value === null || typeof value !== "object") return;
	if (Array.isArray(value)) {
		for (const v of value) checkQuery(v);
		return;
	}
	for (const [k, v] of Object.entries(value)) {
		if (forbidden.has(k)) throw new ConfigError(`${k} is not allowed in a query`);
		checkQuery(v);
	}
};

const queryOf = (config: Record<string, unknown>) => {
	const raw = config.query;
	if (raw === undefined || raw === null || raw === "") return { match_all: {} };
	const parsed =
		typeof raw === "string"
			? (() => {
					try {
						return JSON.parse(raw);
					} catch {
						throw new ConfigError("config.query must be valid json");
					}
				})()
			: raw;
	if (typeof parsed !== "object" || Array.isArray(parsed) || parsed === null)
		throw new ConfigError("config.query must be a json object");
	checkQuery(parsed);
	return parsed as Record<string, unknown>;
};

const indexOf = (value: string) => {
	if (!value) throw new ConfigError("config.index is required");
	if (!/^[a-z0-9*][a-z0-9._*-]*$/.test(value))
		throw new ConfigError("config.index contains characters that are not allowed");
	return value;
};

type Call = (path: string, init?: { method?: string; body?: unknown }) => Promise<unknown>;

const connect = (config: Record<string, unknown>): Call => {
	const base = trimSlash(text(config, "url"));
	if (!/^https?:\/\//.test(base))
		throw new ConfigError("config.url must be an http or https url");
	const headers: Record<string, string> = { accept: "application/json" };
	const apiKey = typeof config.apiKey === "string" ? config.apiKey : "";
	const token = typeof config.token === "string" ? config.token : "";
	const password = typeof config.password === "string" ? config.password : "";
	if (apiKey) headers.authorization = `ApiKey ${apiKey}`;
	else if (token) headers.authorization = `Bearer ${token}`;
	else if (password)
		headers.authorization = `Basic ${Buffer.from(`${text(config, "username") || "elastic"}:${password}`).toString("base64")}`;
	const verify = config.verifyCertificate !== false && config.verifyCertificate !== "false";
	return async (path, init = {}) => {
		const response = await httpRequest(`${base}${path}`, {
			method: init.method ?? "GET",
			headers: init.body ? { ...headers, "content-type": "application/json" } : headers,
			body: init.body ? JSON.stringify(init.body) : undefined,
			timeoutMs: 60000,
			...(verify ? {} : { tls: { rejectUnauthorized: false } }),
		} as RequestInit & { timeoutMs: number });
		const body = await response.text();
		if (!response.ok) {
			let reason = body.slice(0, 300);
			try {
				const parsed = JSON.parse(body) as { error?: { reason?: string } | string };
				reason =
					typeof parsed.error === "string"
						? parsed.error
						: (parsed.error?.reason ?? reason);
			} catch {}
			throw new Error(`http ${response.status}: ${reason}`);
		}
		return body ? JSON.parse(body) : {};
	};
};

type Hit = { _id: string; _source?: Record<string, unknown> };
type Search = { _scroll_id?: string; hits?: { hits?: Hit[] } };

const rowOf = (hit: Hit): Row => {
	const flat = flatten(hit._source ?? {});
	return {
		_id: hit._id,
		...Object.fromEntries(Object.entries(flat).map(([k, v]) => [k, plain(v)])),
	} as Row;
};

const search = async (
	call: Call,
	index: string,
	query: Record<string, unknown>,
	sort: unknown[] | undefined,
	limit: number,
) => {
	const hits: Hit[] = [];
	const size = Math.min(limit, 1000);
	let page = (await call(`/${index}/_search?scroll=1m`, {
		method: "POST",
		body: { size, query, ...(sort ? { sort } : {}) },
	})) as Search;
	const scrollId = page._scroll_id;
	try {
		for (let i = 0; i < 100000; i++) {
			const batch = page.hits?.hits ?? [];
			if (batch.length === 0) break;
			hits.push(...batch);
			if (hits.length >= limit || !page._scroll_id) break;
			page = (await call("/_search/scroll", {
				method: "POST",
				body: { scroll: "1m", scroll_id: page._scroll_id },
			})) as Search;
		}
	} finally {
		if (scrollId)
			await call("/_search/scroll", {
				method: "DELETE",
				body: { scroll_id: scrollId },
			}).catch(() => undefined);
	}
	return hits.slice(0, limit);
};

type Mapping = Record<string, { mappings?: { properties?: Record<string, MapNode> } }>;
type MapNode = { type?: string; properties?: Record<string, MapNode> };

const walkMapping = (props: Record<string, MapNode>, prefix: string, out: Column[]) => {
	for (const [name, node] of Object.entries(props)) {
		const path = prefix ? `${prefix}_${name}` : name;
		if (node.properties) walkMapping(node.properties, path, out);
		else
			out.push({
				name: path,
				nativeType: node.type ?? "object",
				type: mapEsType(node.type ?? ""),
				nullable: true,
			});
	}
};

type EsState = { value: string | number | null; rows: Row[] };

const fields = (id: string): FieldSpec[] => [
	{ key: "url", label: "Url", required: true, help: "e.g. https://host:9200" },
	{ key: "username", label: "Username", required: false },
	{ key: "password", label: "Password", required: false, secret: true },
	{ key: "apiKey", label: "Api key", required: false, secret: true, help: "Base64 id:key, used instead of a password." },
	{ key: "token", label: "Bearer token", required: false, secret: true },
	{ key: "verifyCertificate", label: "Verify certificate", required: false, type: "boolean", default: true },
	{ key: "index", label: id === "opensearch" ? "Index" : "Index", required: false, help: "An index name or a pattern such as logs-*" },
	{ key: "query", label: "Query", required: false, type: "json", help: "A query dsl object. Scripts are not allowed." },
	{ key: "incrementalColumn", label: "Incremental field", required: false, help: "A strictly increasing field such as a timestamp or sequence number." },
	{ key: "rowLimit", label: "Row limit", required: false, type: "number", default: 100000 },
];

const define = (id: "elasticsearch" | "opensearch", name: string) => {
	const kind: FamilyKind = {
		id,
		name,
		description: `read documents from ${name.toLowerCase()} with the scroll api, optionally only documents past an increasing field`,
		category: "document",
		configFields: fields(id),
		incremental: (config) => text(config, "incrementalColumn") !== "",
		test: async (config) => {
			await withTimeout(connect(config)("/"), 30000, id);
			return "connected";
		},
		explore: async (config) => {
			const rows = (await connect(config)("/_cat/indices?format=json&h=index,status")) as Array<{
				index: string;
			}>;
			return rows
				.filter((r) => !r.index.startsWith("."))
				.map((r): Entry => ({ name: r.index, path: r.index, kind: "collection" }))
				.sort((a, b) => a.name.localeCompare(b.name));
		},
		infer: async (config, target) => {
			const index = indexOf(target.collection ?? target.table ?? text(config, "index"));
			const mapping = (await connect(config)(`/${index}/_mapping`)) as Mapping;
			const out: Column[] = [{ name: "_id", nativeType: "_id", type: "STRING", nullable: false }];
			const seen = new Set<string>(["_id"]);
			for (const entry of Object.values(mapping)) {
				const found: Column[] = [];
				walkMapping(entry.mappings?.properties ?? {}, "", found);
				for (const c of found)
					if (!seen.has(c.name)) {
						seen.add(c.name);
						out.push(c);
					}
			}
			return out;
		},
		read: async (config, input) => {
			const call = connect(config);
			const index = indexOf(text(config, "index"));
			const query = queryOf(config);
			const field = text(config, "incrementalColumn");
			if (!field || !input.incremental) {
				const hits = await search(call, index, query, undefined, input.limit);
				return { rows: hits.map(rowOf), cursor: null };
			}
			const state = (input.cursor as EsState | null) ?? { value: null, rows: [] };
			const room = input.limit - state.rows.length;
			if (room <= 0) return { rows: state.rows, cursor: state };
			const past =
				state.value === null
					? query
					: { bool: { must: [query], filter: [{ range: { [field]: { gt: state.value } } }] } };
			const hits = await search(call, index, past, [{ [field]: "asc" }], room);
			if (hits.length === 0) return { rows: state.rows, cursor: state };
			const lastSource = flatten(hits[hits.length - 1]._source ?? {});
			const last = lastSource[field];
			if (typeof last !== "string" && typeof last !== "number")
				throw new ConfigError(`incremental field ${field} is not in the documents`);
			const rows = [...state.rows, ...hits.map(rowOf)];
			return { rows, cursor: { value: last, rows } satisfies EsState };
		},
	};
	return defineFamily(kind);
};

export const elasticsearchKind = define("elasticsearch", "Elasticsearch");
export const opensearchKind = define("opensearch", "OpenSearch");
