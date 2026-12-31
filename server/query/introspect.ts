import { readdirSync } from "node:fs";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import type { Connection, Field } from "../lib/store";
import { duckdb, runOn } from "./connections";
import { quoteString } from "./sql";

export type TableInfo = { schema: string; name: string; kind: string };

const FILE_EXTENSIONS = [
	".parquet",
	".csv",
	".tsv",
	".json",
	".jsonl",
	".ndjson",
];
const FILE_LIMIT = 2000;
const FILE_DEPTH = 8;
const globChars = /[*?[{]/;

export const clickhouseFieldType = (raw: string): Field => {
	let type = raw.trim();
	let nullable = false;
	for (;;) {
		const wrapper = /^(Nullable|LowCardinality)\((.*)\)$/.exec(type);
		if (!wrapper) break;
		if (wrapper[1] === "Nullable") nullable = true;
		type = wrapper[2];
	}
	const base = type.replace(/\(.*$/, "");
	const mapped =
		{
			Int8: "SHORT",
			Int16: "SHORT",
			UInt8: "SHORT",
			Int32: "INTEGER",
			UInt16: "INTEGER",
			Int64: "LONG",
			UInt32: "LONG",
			UInt64: "LONG",
			Int128: "DECIMAL",
			UInt128: "DECIMAL",
			Int256: "DECIMAL",
			UInt256: "DECIMAL",
			Float32: "FLOAT",
			Float64: "DOUBLE",
			Decimal: "DECIMAL",
			Decimal32: "DECIMAL",
			Decimal64: "DECIMAL",
			Decimal128: "DECIMAL",
			Bool: "BOOLEAN",
			Date: "DATE",
			Date32: "DATE",
			DateTime: "TIMESTAMP",
			DateTime64: "TIMESTAMP",
		}[base] ?? "STRING";
	return { name: "", type: mapped, nullable };
};

export const sqlFieldType = (raw: string) => {
	const type = raw.trim().toLowerCase();
	if (/^(timestamp|datetime)/.test(type)) return "TIMESTAMP";
	if (type === "date") return "DATE";
	if (type === "bool" || type === "boolean") return "BOOLEAN";
	if (type === "tinyint" || type === "int1") return "BYTE";
	if (["smallint", "int2", "utinyint"].includes(type)) return "SHORT";
	if (
		[
			"integer",
			"int",
			"int4",
			"int32",
			"usmallint",
			"serial",
			"serial4",
		].includes(type)
	)
		return "INTEGER";
	if (
		[
			"bigint",
			"int8",
			"int64",
			"hugeint",
			"uinteger",
			"ubigint",
			"uhugeint",
			"bigserial",
			"serial8",
		].includes(type)
	)
		return "LONG";
	if (["real", "float4", "float"].includes(type)) return "FLOAT";
	if (["double", "double precision", "float8"].includes(type)) return "DOUBLE";
	if (/^(numeric|decimal)/.test(type)) return "DECIMAL";
	return "STRING";
};

export const sqliteFieldType = (raw: string) => {
	const type = raw.trim().toUpperCase();
	if (!type) return "STRING";
	if (type.includes("INT")) return "LONG";
	if (/CHAR|CLOB|TEXT/.test(type)) return "STRING";
	if (/REAL|FLOA|DOUB/.test(type)) return "DOUBLE";
	if (type.includes("BOOL")) return "BOOLEAN";
	if (/^DATETIME|^TIMESTAMP/.test(type)) return "TIMESTAMP";
	if (type === "DATE") return "DATE";
	if (/NUMERIC|DECIMAL/.test(type)) return "DECIMAL";
	return "STRING";
};

const text = (value: unknown) => String(value ?? "");

export const filesRoot = (connection: Connection) => {
	const root = String(connection.config.root ?? "");
	if (!root.startsWith("/"))
		throw new Error("files connection needs an absolute root");
	return resolve(root);
};

export const filesPattern = (connection: Connection, pattern: string) => {
	const root = filesRoot(connection);
	if (!pattern || pattern.includes("\0"))
		throw new Error("file pattern is empty");
	const absolute = resolve(root, pattern);
	if (!absolute.startsWith(`${root}${sep}`))
		throw new Error("file pattern leaves the connection root");
	return absolute;
};

const regexEscape = (value: string) =>
	value.replace(/[.+^${}()|[\]\\]/g, "\\$&");

const globRegex = (pattern: string) => {
	let out = "^";
	for (let i = 0; i < pattern.length; i++) {
		const char = pattern[i];
		if (char === "*") {
			if (pattern[i + 1] === "*") {
				out += ".*";
				i++;
			} else out += `[^${sep === "\\" ? "\\\\" : sep}]*`;
			continue;
		}
		if (char === "?") {
			out += `[^${sep === "\\" ? "\\\\" : sep}]`;
			continue;
		}
		out += regexEscape(char);
	}
	return new RegExp(`${out}$`);
};

const staticBase = (pattern: string) => {
	const index = pattern.search(globChars);
	if (index < 0) return dirname(pattern);
	const prefix = pattern.slice(0, index);
	return prefix.endsWith(sep) ? prefix.slice(0, -1) : dirname(prefix);
};

const walkAbsolute = (dir: string, depth: number, found: string[]) => {
	if (depth > FILE_DEPTH || found.length >= FILE_LIMIT) return;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (found.length >= FILE_LIMIT) return;
		if (entry.name.startsWith(".")) continue;
		const full = join(dir, entry.name);
		if (entry.isDirectory()) walkAbsolute(full, depth + 1, found);
		else if (FILE_EXTENSIONS.includes(extname(entry.name).toLowerCase()))
			found.push(full);
	}
};

const filesOfPattern = (absolute: string) => {
	if (!globChars.test(absolute)) return [absolute];
	const base = staticBase(absolute);
	const found: string[] = [];
	walkAbsolute(base, 0, found);
	const matches = found.filter((file) => globRegex(absolute).test(file));
	if (!matches.length)
		throw new Error(`file pattern matched no supported files`);
	return matches.sort();
};

const readerFor = (paths: string[], ext: string) => {
	const literals = paths.map((path) => quoteString("duckdb", path));
	const input =
		literals.length === 1 ? literals[0] : `[${literals.join(", ")}]`;
	if (ext === ".parquet") return `read_parquet(${input}, union_by_name = true)`;
	if (ext === ".csv")
		return `read_csv(${input}, header = true, auto_detect = true, union_by_name = true)`;
	if (ext === ".tsv")
		return `read_csv(${input}, header = true, auto_detect = true, delim = '\t', union_by_name = true)`;
	if ([".json", ".jsonl", ".ndjson"].includes(ext))
		return `read_json_auto(${input}, union_by_name = true)`;
	throw new Error(
		`unsupported file type ${ext || "(none)"}, use parquet, csv, tsv, json, jsonl or ndjson`,
	);
};

export const filesReader = (absolute: string) => {
	const groups = new Map<string, string[]>();
	for (const file of filesOfPattern(absolute)) {
		const ext = extname(file).toLowerCase();
		if (!FILE_EXTENSIONS.includes(ext))
			throw new Error(
				`unsupported file type ${ext || "(none)"}, use parquet, csv, tsv, json, jsonl or ndjson`,
			);
		groups.set(ext, [...(groups.get(ext) ?? []), file]);
	}
	const readers = [...groups.entries()].map(
		([ext, paths]) => `SELECT * FROM ${readerFor(paths, ext)}`,
	);
	if (readers.length === 1) return readers[0].replace(/^SELECT \* FROM /, "");
	return `(${readers.join(" UNION ALL BY NAME ")})`;
};

const walk = (root: string, dir: string, depth: number, found: string[]) => {
	if (depth > FILE_DEPTH || found.length >= FILE_LIMIT) return;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (found.length >= FILE_LIMIT) return;
		if (entry.name.startsWith(".")) continue;
		const full = join(dir, entry.name);
		if (entry.isDirectory()) walk(root, full, depth + 1, found);
		else if (FILE_EXTENSIONS.includes(extname(entry.name).toLowerCase()))
			found.push(relative(root, full));
	}
};

export const testConnection = async (connection: Connection) => {
	const started = performance.now();
	try {
		const version = await (async () => {
			if (connection.type === "clickhouse")
				return text(
					(await runOn(connection, "SELECT version()", {})).rows[0]?.[0],
				);
			if (connection.type === "postgres")
				return text(
					(await runOn(connection, "SELECT version()", [])).rows[0]?.[0],
				);
			if (connection.type === "sqlite")
				return `sqlite ${text((await runOn(connection, "SELECT sqlite_version()", [])).rows[0]?.[0])}`;
			if (connection.type === "duckdb")
				return `duckdb ${text((await runOn(connection, "SELECT version()", [])).rows[0]?.[0])}`;
			const root = filesRoot(connection);
			const found: string[] = [];
			walk(root, root, 0, found);
			return `${found.length} file${found.length === 1 ? "" : "s"} under ${root}`;
		})();
		return { ok: true, version, ms: Math.round(performance.now() - started) };
	} catch (error) {
		return {
			ok: false,
			error: (error as Error).message.slice(0, 500),
			ms: Math.round(performance.now() - started),
		};
	}
};

export const listSchemas = async (
	connection: Connection,
): Promise<string[]> => {
	if (connection.type === "clickhouse") {
		const result = await runOn(
			connection,
			"SELECT name FROM system.databases WHERE name NOT IN ('INFORMATION_SCHEMA', 'information_schema') ORDER BY name LIMIT 1000",
			{},
		);
		return result.rows.map((row) => text(row[0]));
	}
	if (connection.type === "postgres") {
		const result = await runOn(
			connection,
			"SELECT schema_name FROM information_schema.schemata WHERE schema_name <> 'information_schema' AND schema_name NOT LIKE 'pg\\_%' ORDER BY schema_name",
			[],
		);
		return result.rows.map((row) => text(row[0]));
	}
	if (connection.type === "duckdb") {
		const result = await runOn(
			connection,
			"SELECT schema_name FROM information_schema.schemata WHERE catalog_name = current_database() AND schema_name NOT IN ('information_schema', 'pg_catalog') ORDER BY schema_name",
			[],
		);
		return result.rows.map((row) => text(row[0]));
	}
	return [connection.type === "sqlite" ? "main" : "files"];
};

export const listTables = async (
	connection: Connection,
	schema?: string,
): Promise<TableInfo[]> => {
	if (connection.type === "files") {
		const root = filesRoot(connection);
		const found: string[] = [];
		walk(root, root, 0, found);
		return found
			.sort()
			.map((name) => ({ schema: "files", name, kind: "file" }));
	}
	if (connection.type === "sqlite") {
		const result = await runOn(
			connection,
			"SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name",
			[],
		);
		return result.rows.map((row) => ({
			schema: "main",
			name: text(row[0]),
			kind: text(row[1]),
		}));
	}
	const fallback =
		connection.type === "postgres"
			? "public"
			: connection.type === "duckdb"
				? "main"
				: String(connection.config.database ?? "default");
	const target = schema || fallback;
	if (connection.type === "clickhouse") {
		const result = await runOn(
			connection,
			"SELECT name, engine FROM system.tables WHERE database = {db:String} AND NOT startsWith(name, '.inner') ORDER BY name LIMIT 5000",
			{ db: target },
		);
		return result.rows.map((row) => ({
			schema: target,
			name: text(row[0]),
			kind: /View/.test(text(row[1])) ? "view" : "table",
		}));
	}
	const catalog =
		connection.type === "duckdb"
			? " AND table_catalog = current_database()"
			: "";
	const result = await runOn(
		connection,
		`SELECT table_name, table_type FROM information_schema.tables WHERE table_schema = $1${catalog} ORDER BY table_name LIMIT 5000`,
		[target],
	);
	return result.rows.map((row) => ({
		schema: target,
		name: text(row[0]),
		kind: /VIEW/.test(text(row[1])) ? "view" : "table",
	}));
};

const splitRef = (table: string) => {
	const dot = table.indexOf(".");
	return dot < 0
		? { schema: "", name: table }
		: { schema: table.slice(0, dot), name: table.slice(dot + 1) };
};

export const describeQuery = async (
	connection: Connection,
	query: string,
): Promise<Field[]> => {
	if (!query.trim()) throw new Error("query is empty");
	const sql = `SELECT * FROM (${query}) AS src LIMIT 1`;
	const result =
		connection.type === "duckdb"
			? await duckdb(
					sql,
					[],
					[],
					connection.config.path ? String(connection.config.path) : undefined,
				)
			: await runOn(connection, sql, []);
	if (!result.columns.length) throw new Error("query returned no columns");
	return result.columns.map((column) => ({
		name: column.name,
		type: sqlFieldType(column.type || "string"),
		nullable: true,
	}));
};

export const describeTable = async (
	connection: Connection,
	table: string,
): Promise<Field[]> => {
	if (connection.type === "files") {
		const absolute = filesPattern(connection, table);
		const result = await duckdb(
			`DESCRIBE SELECT * FROM ${filesReader(absolute)}`,
			[],
			[],
			undefined,
			filesRoot(connection),
		);
		const fields = result.rows.map((row) => ({
			name: text(row[0]),
			type: sqlFieldType(text(row[1]).replace(/\(.*\)$/, "")),
			nullable: text(row[2]) !== "NO",
		}));
		if (!fields.length) throw new Error(`no columns found for ${table}`);
		return fields;
	}
	if (connection.type === "sqlite") {
		const result = await runOn(
			connection,
			'SELECT name, type, "notnull" FROM pragma_table_info(?1) ORDER BY cid',
			[table.replace(/^main\./, "")],
		);
		if (!result.rows.length) throw new Error(`no columns found for ${table}`);
		return result.rows.map((row) => ({
			name: text(row[0]),
			type: sqliteFieldType(text(row[1])),
			nullable: Number(row[2]) === 0,
		}));
	}
	const { schema, name } = splitRef(table);
	if (connection.type === "clickhouse") {
		const result = await runOn(
			connection,
			"SELECT name, type FROM system.columns WHERE database = {db:String} AND table = {tbl:String} ORDER BY position LIMIT 2000",
			{
				db: schema || String(connection.config.database ?? "default"),
				tbl: name,
			},
		);
		if (!result.rows.length) throw new Error(`no columns found for ${table}`);
		return result.rows.map((row) => ({
			...clickhouseFieldType(text(row[1])),
			name: text(row[0]),
		}));
	}
	const catalog =
		connection.type === "duckdb"
			? " AND table_catalog = current_database()"
			: "";
	const result = await runOn(
		connection,
		`SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2${catalog} ORDER BY ordinal_position`,
		[schema || (connection.type === "postgres" ? "public" : "main"), name],
	);
	if (!result.rows.length) throw new Error(`no columns found for ${table}`);
	return result.rows.map((row) => ({
		name: text(row[0]),
		type: sqlFieldType(text(row[1])),
		nullable: text(row[2]) !== "NO",
	}));
};
