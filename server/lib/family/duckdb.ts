import { DuckDBInstance } from "@duckdb/node-api";
import type { Column, Entry } from "./core";
import { dataDir, resolveInside } from "./paths";
import { defineSql, type Session } from "./sql";
import { text } from "./core";

export const duckdbDir = () => dataDir("FOSSANTIR_DUCKDB_DIR", "duckdb");

export const mapDuckType = (native: string) => {
	const t = native.toUpperCase();
	if (t === "BIGINT" || t === "HUGEINT" || t === "UBIGINT") return "LONG";
	if (/^(INTEGER|SMALLINT|TINYINT|UINTEGER|USMALLINT|UTINYINT)$/.test(t))
		return "INTEGER";
	if (t === "FLOAT" || t === "REAL") return "FLOAT";
	if (t === "DOUBLE" || t.startsWith("DECIMAL")) return "DOUBLE";
	if (t === "BOOLEAN") return "BOOLEAN";
	if (t === "DATE") return "DATE";
	if (t.startsWith("TIMESTAMP")) return "TIMESTAMP";
	if (t === "BLOB") return "BINARY";
	return "STRING";
};

const numeric = /^(BIGINT|HUGEINT|UBIGINT|INTEGER|SMALLINT|TINYINT|UINTEGER|USMALLINT|UTINYINT|FLOAT|DOUBLE|REAL|DECIMAL)/;

const coerce = (value: unknown, kind: string) => {
	if (typeof value !== "string" || value === "" || !numeric.test(kind))
		return value;
	const n = Number(value);
	if (Number.isNaN(n)) return value;
	return Number.isSafeInteger(n) || /[.eE]/.test(value) ? n : value;
};

const open = async (config: Record<string, unknown>): Promise<Session> => {
	const file = resolveInside(duckdbDir(), text(config, "path"), "path");
	const instance = await DuckDBInstance.create(file, {
		access_mode: "READ_ONLY",
		enable_external_access: "false",
	});
	const connection = await instance.connect();
	return {
		query: async (statement) => {
			const reader = await connection.runAndReadAll(statement);
			const kinds = reader.columnTypes().map((t) => t.toString());
			const names = reader.columnNames();
			return reader.getRowObjectsJson().map((record) => {
				const out: Record<string, unknown> = {};
				names.forEach((name, i) => {
					const value = (record as Record<string, unknown>)[name];
					out[name] = coerce(value, kinds[i]);
				});
				return out;
			});
		},
		close: async () => {
			connection.closeSync();
			instance.closeSync();
		},
	};
};

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;
const lit = (value: string) => `'${value.replace(/'/g, "''")}'`;

const list = async (
	session: Session,
	_config: Record<string, unknown>,
	path: string,
): Promise<Entry[]> => {
	const filter = path
		? `and table_schema = ${lit(path)}`
		: "and table_schema not in ('information_schema', 'pg_catalog')";
	const rows = await session.query(
		`select table_schema, table_name, table_type from information_schema.tables where true ${filter} order by table_schema, table_name`,
	);
	return rows.map((r) => ({
		name: String(r.table_name),
		schema: String(r.table_schema),
		path: `${r.table_schema}.${r.table_name}`,
		kind: String(r.table_type).includes("VIEW") ? "view" : "table",
	}));
};

const columns = async (
	session: Session,
	_config: Record<string, unknown>,
	table: Entry,
): Promise<Column[]> => {
	const rows = await session.query(
		`select column_name, data_type, is_nullable from information_schema.columns where table_schema = ${lit(table.schema ?? "main")} and table_name = ${lit(table.name)} order by ordinal_position`,
	);
	return rows.map((r) => ({
		name: String(r.column_name),
		nativeType: String(r.data_type),
		type: mapDuckType(String(r.data_type)),
		nullable: String(r.is_nullable).toUpperCase() === "YES",
	}));
};

export const duckdbKind = defineSql({
	id: "duckdb",
	name: "DuckDB",
	description:
		"read a table or select query from a duckdb file in the configured data directory, optionally incrementally",
	category: "database",
	fields: [{ key: "path", label: "File path", required: true }],
	open,
	quote,
	list,
	columns,
});
