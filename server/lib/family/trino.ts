import { type Column, ConfigError, type Entry, text } from "./core";
import { httpRequest, trimSlash } from "./http";
import { defineSql, type Session } from "./sql";

export const mapTrinoType = (native: string) => {
	const t = native.toLowerCase();
	if (t === "bigint") return "LONG";
	if (["integer", "smallint", "tinyint"].includes(t)) return "INTEGER";
	if (t === "real") return "FLOAT";
	if (t === "double" || t.startsWith("decimal")) return "DOUBLE";
	if (t === "boolean") return "BOOLEAN";
	if (t === "date") return "DATE";
	if (t.startsWith("timestamp")) return "TIMESTAMP";
	if (t === "varbinary") return "BINARY";
	return "STRING";
};

type StatementPage = {
	nextUri?: string;
	columns?: Array<{ name: string; type: string }>;
	data?: unknown[][];
	error?: { message: string; errorName?: string };
};

const open =
	(prefix: "Trino" | "Presto") =>
	async (config: Record<string, unknown>): Promise<Session> => {
		const base = trimSlash(text(config, "url"));
		if (!/^https?:\/\//.test(base))
			throw new ConfigError("config.url must be an http or https url");
		const headers: Record<string, string> = {
			[`X-${prefix}-User`]: text(config, "username") || "fossantir",
			[`X-${prefix}-Source`]: "fossantir",
			"content-type": "text/plain",
		};
		const catalog = text(config, "catalog");
		const schema = text(config, "schema");
		if (catalog) headers[`X-${prefix}-Catalog`] = catalog;
		if (schema) headers[`X-${prefix}-Schema`] = schema;
		const token = typeof config.token === "string" ? config.token : "";
		const password = typeof config.password === "string" ? config.password : "";
		if (token) headers.authorization = `Bearer ${token}`;
		else if (password)
			headers.authorization = `Basic ${Buffer.from(`${text(config, "username") || "fossantir"}:${password}`).toString("base64")}`;
		const origin = new URL(base).origin;
		return {
			query: async (statement) => {
				const rows: Record<string, unknown>[] = [];
				let names: string[] = [];
				let response = await httpRequest(`${base}/v1/statement`, {
					method: "POST",
					headers,
					body: statement.replace(/;\s*$/, ""),
					timeoutMs: 60000,
				});
				for (let polls = 0; polls < 100000; polls++) {
					const body = await response.text();
					if (!response.ok)
						throw new Error(`http ${response.status}: ${body.slice(0, 300)}`);
					const page = JSON.parse(body) as StatementPage;
					if (page.error) throw new Error(page.error.message);
					if (page.columns && names.length === 0)
						names = page.columns.map((c) => c.name);
					for (const row of page.data ?? []) {
						const record: Record<string, unknown> = {};
						names.forEach((n, i) => {
							record[n] = row[i];
						});
						rows.push(record);
					}
					if (!page.nextUri) return rows;
					const next = new URL(page.nextUri);
					if (next.origin !== origin)
						throw new Error("trino returned a next uri on another host");
					response = await httpRequest(page.nextUri, {
						headers,
						timeoutMs: 60000,
					});
				}
				throw new Error("trino query did not finish");
			},
			close: async () => undefined,
		};
	};

const lit = (value: string) => `'${value.replace(/'/g, "''")}'`;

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
			`select schema_name from "${catalog.replace(/"/g, '""')}".information_schema.schemata order by schema_name`,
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
		`select table_schema, table_name, table_type from "${catalog.replace(/"/g, '""')}".information_schema.tables where table_schema = ${lit(schema)} order by table_name`,
	);
	return rows.map((r) => ({
		name: String(r.table_name),
		schema: String(r.table_schema),
		path: `${r.table_schema}.${r.table_name}`,
		kind: String(r.table_type) === "VIEW" ? "view" : "table",
	}));
};

const columns = async (
	session: Session,
	config: Record<string, unknown>,
	table: Entry,
): Promise<Column[]> => {
	const catalog = text(config, "catalog");
	const rows = await session.query(
		`select column_name, data_type, is_nullable from "${catalog.replace(/"/g, '""')}".information_schema.columns where table_schema = ${lit(table.schema ?? text(config, "schema"))} and table_name = ${lit(table.name)} order by ordinal_position`,
	);
	return rows.map((r) => ({
		name: String(r.column_name),
		nativeType: String(r.data_type),
		type: mapTrinoType(String(r.data_type)),
		nullable: String(r.is_nullable).toUpperCase() === "YES",
	}));
};

const define = (id: "trino" | "presto", name: string, prefix: "Trino" | "Presto") =>
	defineSql({
		id,
		name,
		description: `read a table or select query from a ${id} cluster over its http statement api, optionally incrementally`,
		category: "warehouse",
		fields: [
			{ key: "url", label: "Url", required: true, help: "e.g. https://host:8443" },
			{ key: "catalog", label: "Catalog", required: true },
			{ key: "schema", label: "Schema", required: false },
			{ key: "username", label: "Username", required: false, default: "fossantir" },
			{ key: "password", label: "Password", required: false, secret: true },
			{
				key: "token",
				label: "Bearer token",
				required: false,
				secret: true,
				help: "Used instead of the password when set.",
			},
		],
		open: open(prefix),
		quote: (n) => `"${n.replace(/"/g, '""')}"`,
		list,
		columns,
	});

export const trinoKind = define("trino", "Trino", "Trino");
export const prestoKind = define("presto", "Presto", "Presto");
