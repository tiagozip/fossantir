import { createHash } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { SQL } from "bun";
import { assertPublicHost } from "./egress";
import { kvGet, kvSet } from "../db";
import { isSecretRef, resolveSecret } from "../query/connections";
import type { ConnectorKind, ConnectorKindId, Row } from "./connectors";

export type SqlDialect = "sqlite" | "mysql";

export type SqlColumn = {
	name: string;
	nativeType: string;
	type: string;
	nullable: boolean;
};

export type SqlTable = { name: string; columns: SqlColumn[] };

type Cursor = { cursor: string | number | null; rows: Row[] };

const defaultRowLimit = 100000;
const hardRowLimit = 1000000;
const namespace = "connector-sql";

export const sqliteDir = () =>
	resolve(
		process.env.FOSSANTIR_SQLITE_DIR ??
			join(import.meta.dir, "..", "..", "data", "sqlite"),
	);

export const mapSqlType = (dialect: SqlDialect, nativeType: string) => {
	const t = nativeType.trim().toLowerCase();
	if (dialect === "mysql") {
		if (/^tinyint\(1\)/.test(t) || /^bool/.test(t)) return "BOOLEAN";
		if (/^(tinyint|smallint|mediumint|int|integer|year)\b/.test(t))
			return "INTEGER";
		if (/^bigint/.test(t)) return "LONG";
		if (/^(float|real)\b/.test(t)) return "FLOAT";
		if (/^(double|decimal|numeric|dec|fixed)\b/.test(t)) return "DOUBLE";
		if (/^(datetime|timestamp)\b/.test(t)) return "TIMESTAMP";
		if (/^date\b/.test(t)) return "DATE";
		if (/(blob|binary)/.test(t)) return "BINARY";
		return "STRING";
	}
	if (t.includes("bool")) return "BOOLEAN";
	if (t.includes("int")) return "LONG";
	if (/(char|clob|text)/.test(t)) return "STRING";
	if (t.includes("blob")) return "BINARY";
	if (/(real|floa|doub)/.test(t)) return "DOUBLE";
	if (/^(datetime|timestamp)/.test(t)) return "TIMESTAMP";
	if (t === "date") return "DATE";
	if (t === "") return "STRING";
	return "DOUBLE";
};

const text = (config: Record<string, unknown>, key: string) =>
	typeof config[key] === "string" ? (config[key] as string).trim() : "";

const rowLimitOf = (config: Record<string, unknown>) => {
	const value = Number(config.rowLimit ?? defaultRowLimit);
	if (!Number.isInteger(value) || value < 1)
		throw new Error("config.rowLimit must be a positive integer");
	return Math.min(value, hardRowLimit);
};

const plain = (value: unknown): Row[string] => {
	if (value === null || value === undefined) return null;
	if (value instanceof Date)
		return value
			.toISOString()
			.replace("T", " ")
			.replace(/\.000Z$|Z$/, "");
	if (typeof value === "bigint")
		return Number.isSafeInteger(Number(value)) ? Number(value) : String(value);
	if (value instanceof Uint8Array) return Buffer.from(value).toString("hex");
	if (typeof value === "object") return JSON.stringify(value);
	if (
		typeof value === "string" ||
		typeof value === "number" ||
		typeof value === "boolean"
	)
		return value;
	return String(value);
};

const toRows = (records: Record<string, unknown>[]): Row[] =>
	records.map(
		(record) =>
			Object.fromEntries(
				Object.entries(record).map(([key, value]) => [key, plain(value)]),
			) as Row,
	);

const quote = (dialect: SqlDialect, name: string) =>
	dialect === "mysql"
		? `\`${name.replace(/`/g, "``")}\``
		: `"${name.replace(/"/g, '""')}"`;

export const resolveSqlitePath = (config: Record<string, unknown>) => {
	const requested = text(config, "path");
	if (!requested) throw new Error("config.path is required");
	if (requested.includes("\0")) throw new Error("config.path is invalid");
	const base = sqliteDir();
	if (!existsSync(base))
		throw new Error("the sqlite data directory does not exist");
	const baseReal = realpathSync(base);
	const inside = (path: string) => {
		const rel = relative(baseReal, path);
		return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
	};
	const target = resolve(baseReal, requested);
	if (!inside(target))
		throw new Error("config.path must stay inside the sqlite data directory");
	if (!existsSync(target)) throw new Error("sqlite file not found");
	const real = realpathSync(target);
	if (!inside(real))
		throw new Error("config.path must stay inside the sqlite data directory");
	return real;
};

const openSql = (dialect: SqlDialect, config: Record<string, unknown>) => {
	if (dialect === "sqlite")
		return new SQL({
			adapter: "sqlite",
			filename: resolveSqlitePath(config),
			readonly: true,
		});
	const hostname = text(config, "host");
	const database = text(config, "database");
	if (!hostname || !database)
		throw new Error("config.host and config.database are required");
	const password = config.password;
	return new SQL({
		adapter: "mysql",
		hostname,
		port: Number(config.port ?? 3306),
		database,
		username: text(config, "username") || "root",
		password: typeof password === "string" ? password : "",
		max: 1,
		connectionTimeout: 10,
		...(config.ssl === true || config.ssl === "true" ? { tls: true } : {}),
		...(config.allowPublicKeyRetrieval === true ||
		config.allowPublicKeyRetrieval === "true"
			? { allowPublicKeyRetrieval: true }
			: {}),
	} as ConstructorParameters<typeof SQL>[0]);
};

const withSql = async <T>(
	dialect: SqlDialect,
	config: Record<string, unknown>,
	run: (sql: SQL) => Promise<T>,
) => {
	if (dialect !== "sqlite") await assertPublicHost(text(config, "host"));
	const sql = openSql(dialect, config);
	try {
		return await run(sql);
	} catch (error) {
		const password = typeof config.password === "string" ? config.password : "";
		const message = (error as Error).message;
		throw new Error(
			password ? message.split(password).join("[redacted]") : message,
		);
	} finally {
		await sql.close();
	}
};

export const testConnection = (
	dialect: SqlDialect,
	config: Record<string, unknown>,
) =>
	withSql(dialect, config, async (sql) => {
		await sql.unsafe("select 1 as ok", []);
		return { ok: true };
	});

const sqliteTables = async (sql: SQL): Promise<SqlTable[]> => {
	const names = (await sql.unsafe(
		"select name from sqlite_master where type in ('table', 'view') and name not like 'sqlite_%' order by name",
		[],
	)) as Array<{ name: string }>;
	const tables: SqlTable[] = [];
	for (const { name } of names) {
		const info = (await sql.unsafe(
			`pragma table_info(${quote("sqlite", name)})`,
			[],
		)) as Array<{ name: string; type: string; notnull: number; pk: number }>;
		tables.push({
			name,
			columns: info.map((c) => ({
				name: c.name,
				nativeType: c.type,
				type: mapSqlType("sqlite", c.type),
				nullable: !c.notnull && !c.pk,
			})),
		});
	}
	return tables;
};

const mysqlTables = async (sql: SQL): Promise<SqlTable[]> => {
	const records = (await sql.unsafe(
		"select table_name as t, column_name as c, column_type as ty, is_nullable as nl from information_schema.columns where table_schema = database() order by table_name, ordinal_position",
		[],
	)) as Array<Record<string, unknown>>;
	const byName = new Map<string, SqlTable>();
	for (const r of records) {
		const name = String(r.t ?? r.T);
		const table = byName.get(name) ?? { name, columns: [] };
		const nativeType = String(r.ty ?? r.TY);
		table.columns.push({
			name: String(r.c ?? r.C),
			nativeType,
			type: mapSqlType("mysql", nativeType),
			nullable: String(r.nl ?? r.NL).toUpperCase() === "YES",
		});
		byName.set(name, table);
	}
	return [...byName.values()];
};

export const introspect = (
	dialect: SqlDialect,
	config: Record<string, unknown>,
) =>
	withSql(dialect, config, (sql) =>
		dialect === "sqlite" ? sqliteTables(sql) : mysqlTables(sql),
	);

const stateFields = [
	"path",
	"host",
	"port",
	"database",
	"username",
	"table",
	"query",
	"incrementalColumn",
];

const cursorKey = (dialect: SqlDialect, config: Record<string, unknown>) =>
	createHash("sha256")
		.update(
			JSON.stringify([dialect, ...stateFields.map((f) => config[f] ?? null)]),
		)
		.digest("hex");

export const resetCursor = (
	dialect: SqlDialect,
	config: Record<string, unknown>,
) => kvSet(namespace, cursorKey(dialect, config), { cursor: null, rows: [] });

export const readCursor = async (
	dialect: SqlDialect,
	config: Record<string, unknown>,
) =>
	(await kvGet<Cursor>(namespace, cursorKey(dialect, config))) ?? {
		cursor: null,
		rows: [],
	};

const selectBody = (
	dialect: SqlDialect,
	config: Record<string, unknown>,
	tables: SqlTable[],
) => {
	const table = text(config, "table");
	const custom = text(config, "query").replace(/;\s*$/, "");
	if (table && custom)
		throw new Error("set either config.table or config.query, not both");
	if (!table && !custom)
		throw new Error("config.table or config.query is required");
	if (custom) {
		if (!/^\s*(select|with)\b/i.test(custom))
			throw new Error("config.query must be a select statement");
		if (custom.includes(";"))
			throw new Error("config.query must be a single statement");
		return { body: `(${custom}) as q`, columns: null };
	}
	const found = tables.find((t) => t.name === table);
	if (!found) throw new Error(`table not found: ${table}`);
	return { body: quote(dialect, found.name), columns: found.columns };
};

export const readRows = (
	dialect: SqlDialect,
	config: Record<string, unknown>,
): Promise<Row[]> => {
	const limit = rowLimitOf(config);
	const incrementalColumn = text(config, "incrementalColumn");
	const custom = text(config, "query");
	return withSql(dialect, config, async (sql) => {
		const tables = custom
			? []
			: dialect === "sqlite"
				? await sqliteTables(sql)
				: await mysqlTables(sql);
		const { body, columns } = selectBody(dialect, config, tables);
		if (!incrementalColumn) {
			const records = (await sql.unsafe(
				`select * from ${body} limit ${limit}`,
				[],
			)) as Record<string, unknown>[];
			return toRows(records);
		}
		if (columns && !columns.some((c) => c.name === incrementalColumn))
			throw new Error(`incremental column not found: ${incrementalColumn}`);
		const column = quote(dialect, incrementalColumn);
		const state = await readCursor(dialect, config);
		const room = limit - state.rows.length;
		if (room <= 0) return state.rows;
		const where = state.cursor === null ? "" : ` where ${column} > ?`;
		const params = state.cursor === null ? [] : [state.cursor];
		const records = (await sql.unsafe(
			`select * from ${body}${where} order by ${column} asc limit ${room}`,
			params,
		)) as Record<string, unknown>[];
		const fresh = toRows(records);
		if (fresh.length === 0) return state.rows;
		const last = fresh[fresh.length - 1][incrementalColumn];
		if (last === undefined || last === null)
			throw new Error(
				`incremental column ${incrementalColumn} is not in the result`,
			);
		const rows = [...state.rows, ...fresh];
		await kvSet(namespace, cursorKey(dialect, config), {
			cursor: last,
			rows,
		});
		return rows;
	});
};

const commonFields = [
	{ key: "table", label: "Table", required: false },
	{ key: "query", label: "SQL query", required: false },
	{ key: "incrementalColumn", label: "Incremental column", required: false },
	{ key: "rowLimit", label: "Row limit", required: false },
];

export const sqliteKind: ConnectorKind = {
	id: "sqlite" as ConnectorKindId,
	name: "SQLite",
	description:
		"read a table or select query from a sqlite file in the configured data directory, optionally incrementally",
	configFields: [
		{ key: "path", label: "File path", required: true },
		...commonFields,
	],
	pull: (config) => readRows("sqlite", config),
};

export const mysqlKind: ConnectorKind = {
	id: "mysql" as ConnectorKindId,
	name: "MySQL",
	description:
		"read a table or select query from a mysql database, optionally incrementally",
	configFields: [
		{ key: "host", label: "Host", required: true },
		{ key: "port", label: "Port", required: false },
		{ key: "database", label: "Database", required: true },
		{ key: "username", label: "Username", required: false },
		{ key: "password", label: "Password", required: false, secret: true },
		{ key: "ssl", label: "Require TLS", required: false, type: "boolean" },
		{
			key: "allowPublicKeyRetrieval",
			label: "Allow public key retrieval",
			required: false,
			type: "boolean",
			help: "needed for caching_sha2_password logins over a connection without TLS",
		},
		...commonFields,
	],
	pull: (config) => readRows("mysql", config),
};

export const resolveSqlConfig = (config: Record<string, unknown>) => {
	const password = config.password;
	if (typeof password !== "string" || !password) return config;
	if (!isSecretRef(password))
		throw new Error("password must be a secret reference");
	return { ...config, password: resolveSecret(password) };
};
