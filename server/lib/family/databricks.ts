import { type Column, ConfigError, type Entry, intOf, text } from "./core";
import { httpRequest, trimSlash } from "./http";
import { defineSql, type Session } from "./sql";

export const mapDatabricksType = (native: string) => {
	const t = native.toLowerCase();
	if (t === "bigint" || t === "long") return "LONG";
	if (["int", "integer", "smallint", "short", "tinyint", "byte"].includes(t))
		return "INTEGER";
	if (t === "float") return "FLOAT";
	if (t === "double" || t.startsWith("decimal")) return "DOUBLE";
	if (t === "boolean") return "BOOLEAN";
	if (t === "date") return "DATE";
	if (t.startsWith("timestamp")) return "TIMESTAMP";
	if (t === "binary") return "BINARY";
	return "STRING";
};

type Statement = {
	statement_id?: string;
	status?: { state: string; error?: { message?: string } };
	manifest?: {
		schema?: { columns?: Array<{ name: string; type_name: string }> };
	};
	result?: {
		data_array?: Array<Array<string | null>>;
		next_chunk_internal_link?: string;
	};
};

const convert = (value: string | null, type: string) => {
	if (value === null) return null;
	const t = type.toLowerCase();
	if (["bigint", "long", "int", "integer", "smallint", "short", "tinyint", "byte"].includes(t)) {
		const n = Number(value);
		return Number.isSafeInteger(n) ? n : value;
	}
	if (t === "float" || t === "double" || t.startsWith("decimal")) {
		const n = Number(value);
		return Number.isFinite(n) ? n : value;
	}
	if (t === "boolean") return value === "true";
	return value;
};

const open = async (config: Record<string, unknown>): Promise<Session> => {
	const base = trimSlash(text(config, "host"));
	const full = /^https?:\/\//.test(base) ? base : `https://${base}`;
	const warehouse = text(config, "warehouseId");
	const token = typeof config.token === "string" ? config.token : "";
	if (!base || !warehouse || !token)
		throw new ConfigError("config.host, config.warehouseId and config.token are required");
	const headers = {
		authorization: `Bearer ${token}`,
		"content-type": "application/json",
	};
	const catalog = text(config, "catalog");
	const schema = text(config, "schema");
	const origin = new URL(full).origin;
	const call = async (url: string, init: RequestInit = {}) => {
		if (new URL(url).origin !== origin)
			throw new Error("databricks returned a link on another host");
		const response = await httpRequest(url, { headers, ...init, timeoutMs: 60000 });
		const body = await response.text();
		if (!response.ok) throw new Error(`http ${response.status}: ${body.slice(0, 300)}`);
		return JSON.parse(body) as Statement;
	};
	return {
		query: async (statement) => {
			let result = await call(`${full}/api/2.0/sql/statements`, {
				method: "POST",
				body: JSON.stringify({
					statement: statement.replace(/;\s*$/, ""),
					warehouse_id: warehouse,
					wait_timeout: "30s",
					on_wait_timeout: "CONTINUE",
					disposition: "INLINE",
					format: "JSON_ARRAY",
					...(catalog ? { catalog } : {}),
					...(schema ? { schema } : {}),
				}),
			});
			const id = result.statement_id;
			const attempts = intOf(config, "maxPolls", 120);
			for (let i = 0; i < attempts; i++) {
				const state = result.status?.state;
				if (state === "SUCCEEDED") break;
				if (state === "FAILED" || state === "CANCELED" || state === "CLOSED")
					throw new Error(result.status?.error?.message ?? `statement ${state.toLowerCase()}`);
				await new Promise((r) => setTimeout(r, 500));
				result = await call(`${full}/api/2.0/sql/statements/${encodeURIComponent(id ?? "")}`);
			}
			if (result.status?.state !== "SUCCEEDED") throw new Error("databricks statement did not finish");
			const columns = result.manifest?.schema?.columns ?? [];
			const rows: Record<string, unknown>[] = [];
			let chunk: Statement["result"] = result.result;
			for (let guard = 0; guard < 10000 && chunk; guard++) {
				for (const row of chunk.data_array ?? []) {
					const record: Record<string, unknown> = {};
					columns.forEach((c, i) => {
						record[c.name] = convert(row[i], c.type_name);
					});
					rows.push(record);
				}
				const link = chunk.next_chunk_internal_link;
				if (!link) break;
				chunk = (await call(`${origin}${link}`)) as unknown as Statement["result"];
			}
			return rows;
		},
		close: async () => undefined,
	};
};

const lit = (value: string) => `'${value.replace(/'/g, "''")}'`;
const ident = (n: string) => `\`${n.replace(/`/g, "``")}\``;

const list = async (
	session: Session,
	config: Record<string, unknown>,
	path: string,
): Promise<Entry[]> => {
	const catalog = text(config, "catalog");
	if (!catalog) throw new ConfigError("config.catalog is required");
	const schema = path || text(config, "schema");
	if (!schema) {
		const rows = await session.query(
			`select schema_name from ${ident(catalog)}.information_schema.schemata order by schema_name`,
		);
		return rows
			.filter((r) => r.schema_name !== "information_schema")
			.map((r) => ({
				name: String(r.schema_name),
				path: String(r.schema_name),
				kind: "directory",
			}));
	}
	const rows = await session.query(
		`select table_schema, table_name, table_type from ${ident(catalog)}.information_schema.tables where table_schema = ${lit(schema)} order by table_name`,
	);
	return rows.map((r) => ({
		name: String(r.table_name),
		schema: String(r.table_schema),
		path: `${r.table_schema}.${r.table_name}`,
		kind: /VIEW/.test(String(r.table_type)) ? "view" : "table",
	}));
};

const columns = async (
	session: Session,
	config: Record<string, unknown>,
	table: Entry,
): Promise<Column[]> => {
	const catalog = text(config, "catalog");
	const rows = await session.query(
		`select column_name, data_type, is_nullable from ${ident(catalog)}.information_schema.columns where table_schema = ${lit(table.schema ?? text(config, "schema"))} and table_name = ${lit(table.name)} order by ordinal_position`,
	);
	return rows.map((r) => ({
		name: String(r.column_name),
		nativeType: String(r.data_type),
		type: mapDatabricksType(String(r.data_type)),
		nullable: String(r.is_nullable).toUpperCase() === "YES",
	}));
};

export const databricksKind = defineSql({
	id: "databricks",
	name: "Databricks SQL",
	description:
		"read a table or select query from a databricks sql warehouse over the statement execution api, optionally incrementally",
	category: "warehouse",
	backslashEscapes: true,
	fields: [
		{ key: "host", label: "Workspace host", required: true, help: "e.g. dbc-1234.cloud.databricks.com" },
		{ key: "warehouseId", label: "SQL warehouse id", required: true },
		{ key: "token", label: "Access token", required: true, secret: true },
		{ key: "catalog", label: "Catalog", required: true },
		{ key: "schema", label: "Schema", required: false },
	],
	open,
	quote: ident,
	list,
	columns,
});
