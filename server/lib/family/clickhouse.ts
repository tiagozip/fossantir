import { type Column, ConfigError, type Entry, text } from "./core";
import { httpText, trimSlash } from "./http";
import { defineSql, type Session } from "./sql";

export const mapClickhouseType = (native: string) => {
	const t = native
		.replace(/^LowCardinality\((.*)\)$/, "$1")
		.replace(/^Nullable\((.*)\)$/, "$1");
	if (/^(U?Int(64|128|256))$/.test(t)) return "LONG";
	if (/^U?Int(8|16|32)$/.test(t)) return "INTEGER";
	if (t === "Float32") return "FLOAT";
	if (t === "Float64" || t.startsWith("Decimal")) return "DOUBLE";
	if (t === "Bool") return "BOOLEAN";
	if (t.startsWith("DateTime")) return "TIMESTAMP";
	if (t.startsWith("Date")) return "DATE";
	return "STRING";
};

const numericType = (native: string) =>
	/^(U?Int|Float|Decimal)/.test(
		native.replace(/^LowCardinality\((.*)\)$/, "$1").replace(/^Nullable\((.*)\)$/, "$1"),
	);

const open = async (config: Record<string, unknown>): Promise<Session> => {
	const base = trimSlash(text(config, "url"));
	if (!/^https?:\/\//.test(base))
		throw new ConfigError("config.url must be an http or https url");
	const params = new URLSearchParams({ readonly: "1" });
	const database = text(config, "database");
	if (database) params.set("database", database);
	const headers: Record<string, string> = {
		"x-clickhouse-user": text(config, "username") || "default",
		"x-clickhouse-key": typeof config.password === "string" ? config.password : "",
	};
	return {
		query: async (statement) => {
			const body = await httpText(`${base}/?${params}`, {
				method: "POST",
				headers,
				body: `${statement.replace(/;\s*$/, "")}\nFORMAT JSONCompact`,
				timeoutMs: 60000,
			});
			const parsed = JSON.parse(body) as {
				meta: Array<{ name: string; type: string }>;
				data: unknown[][];
			};
			return parsed.data.map((row) => {
				const out: Record<string, unknown> = {};
				parsed.meta.forEach((m, i) => {
					const value = row[i];
					out[m.name] =
						typeof value === "string" && numericType(m.type) && value !== ""
							? Number.isSafeInteger(Number(value)) || /[.eE]/.test(value)
								? Number(value)
								: value
							: value;
				});
				return out;
			});
		},
		close: async () => undefined,
	};
};

const lit = (value: string) =>
	`'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

const list = async (
	session: Session,
	config: Record<string, unknown>,
	path: string,
): Promise<Entry[]> => {
	const configured = text(config, "database");
	if (!path && !configured) {
		const rows = await session.query(
			"select name from system.databases where name not in ('system', 'INFORMATION_SCHEMA', 'information_schema') order by name",
		);
		return rows.map((r) => ({
			name: String(r.name),
			path: String(r.name),
			kind: "directory",
		}));
	}
	const db = path || configured;
	const rows = await session.query(
		`select database, name, engine from system.tables where database = ${lit(db)} order by name`,
	);
	return rows.map((r) => ({
		name: String(r.name),
		schema: String(r.database),
		path: `${r.database}.${r.name}`,
		kind: /View/.test(String(r.engine)) ? "view" : "table",
	}));
};

const columns = async (
	session: Session,
	config: Record<string, unknown>,
	table: Entry,
): Promise<Column[]> => {
	const db = table.schema ?? text(config, "database");
	const rows = await session.query(
		`select name, type from system.columns where database = ${lit(db)} and table = ${lit(table.name)} order by position`,
	);
	return rows.map((r) => ({
		name: String(r.name),
		nativeType: String(r.type),
		type: mapClickhouseType(String(r.type)),
		nullable: String(r.type).startsWith("Nullable("),
	}));
};

export const clickhouseKind = defineSql({
	id: "clickhouse",
	name: "ClickHouse",
	description:
		"read a table or select query from clickhouse over its http interface, optionally incrementally",
	category: "warehouse",
	backslashEscapes: true,
	fields: [
		{ key: "url", label: "Url", required: true, help: "e.g. http://host:8123" },
		{ key: "username", label: "Username", required: false, default: "default" },
		{ key: "password", label: "Password", required: false, secret: true },
		{ key: "database", label: "Database", required: false },
	],
	open,
	quote: (name) => `\`${name.replace(/\\/g, "\\\\").replace(/`/g, "\\`")}\``,
	list,
	columns,
});
