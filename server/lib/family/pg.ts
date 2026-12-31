import { SQL } from "bun";
import { assertPublicUrl } from "../egress";
import {
	type Column,
	ConfigError,
	type Entry,
	flag,
	intOf,
	text,
} from "./core";
import { defineSql, type Session } from "./sql";

export const mapPgType = (native: string) => {
	const t = native.toLowerCase();
	if (t === "bigint" || t === "bigserial") return "LONG";
	if (t === "integer" || t === "smallint" || t === "serial") return "INTEGER";
	if (t === "real") return "FLOAT";
	if (/^(numeric|decimal|double)/.test(t)) return "DOUBLE";
	if (t === "boolean") return "BOOLEAN";
	if (t === "date") return "DATE";
	if (t.startsWith("timestamp")) return "TIMESTAMP";
	if (t === "bytea") return "BINARY";
	return "STRING";
};

const urlOf = (config: Record<string, unknown>, defaultPort: number) => {
	const connectionString = text(config, "connectionString");
	if (connectionString) return connectionString;
	const host = text(config, "host");
	const database = text(config, "database");
	if (!host || !database)
		throw new ConfigError(
			"set config.connectionString, or config.host and config.database",
		);
	const url = new URL("postgres://placeholder");
	url.hostname = host;
	url.port = String(intOf(config, "port", defaultPort));
	url.username = text(config, "username") || "postgres";
	const password = text(config, "password");
	if (password) url.password = password;
	url.pathname = `/${database}`;
	return url.toString();
};

const openPg =
	(defaultPort: number, defaultSsl: boolean) =>
	async (config: Record<string, unknown>): Promise<Session> => {
		const ssl =
			config.ssl === undefined || config.ssl === ""
				? defaultSsl
				: flag(config, "ssl");
		const target = urlOf(config, defaultPort);
		await assertPublicUrl(target, ["postgres:", "postgresql:"]);
		const sql = new SQL(target, {
			max: 1,
			connectionTimeout: 10,
			...(ssl ? { tls: true } : {}),
		});
		return {
			query: (statement) =>
				sql.begin("read only", (tx) => tx.unsafe(statement)) as Promise<
					Record<string, unknown>[]
				>,
			close: () => sql.close(),
		};
	};

const quoteIdent = (name: string) => `"${name.replace(/"/g, '""')}"`;
const lit = (value: string) => `'${value.replace(/'/g, "''")}'`;

const listPg = async (
	session: Session,
	_config: Record<string, unknown>,
	path: string,
): Promise<Entry[]> => {
	const filter = path
		? `and table_schema = ${lit(path)}`
		: "and table_schema not in ('pg_catalog', 'information_schema', 'pg_toast')";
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

const columnsPg = async (
	session: Session,
	_config: Record<string, unknown>,
	table: Entry,
): Promise<Column[]> => {
	const rows = await session.query(
		`select column_name, data_type, is_nullable from information_schema.columns where table_schema = ${lit(table.schema ?? "public")} and table_name = ${lit(table.name)} order by ordinal_position`,
	);
	return rows.map((r) => ({
		name: String(r.column_name),
		nativeType: String(r.data_type),
		type: mapPgType(String(r.data_type)),
		nullable: String(r.is_nullable).toUpperCase() === "YES",
	}));
};

const pgFields = (port: number) => [
	{
		key: "connectionString",
		label: "Connection string",
		required: false,
		secret: true,
		help: "Alternative to the host fields, e.g. postgres://user:password@host:5432/db",
	},
	{ key: "host", label: "Host", required: false },
	{
		key: "port",
		label: "Port",
		required: false,
		type: "number" as const,
		default: port,
	},
	{ key: "database", label: "Database", required: false },
	{ key: "username", label: "Username", required: false },
	{ key: "password", label: "Password", required: false, secret: true },
	{
		key: "ssl",
		label: "Require TLS",
		required: false,
		type: "boolean" as const,
	},
];

export const postgresKind = defineSql({
	id: "postgres",
	name: "PostgreSQL",
	description:
		"read a table or select query from a postgres database and materialize the result set, optionally incrementally",
	category: "database",
	fields: pgFields(5432),
	open: openPg(5432, false),
	quote: quoteIdent,
	list: listPg,
	columns: columnsPg,
});

export const redshiftKind = defineSql({
	id: "redshift",
	name: "Amazon Redshift",
	description:
		"read a table or select query from a redshift cluster over the postgres wire protocol, optionally incrementally",
	category: "warehouse",
	fields: pgFields(5439),
	open: openPg(5439, true),
	quote: quoteIdent,
	list: listPg,
	columns: columnsPg,
});

const pgAlias = (
	id: string,
	name: string,
	label: string,
	port: number,
	category: "database" | "warehouse",
	ssl = false,
) =>
	defineSql({
		id,
		name,
		description: `read a table or select query from ${label} over the postgres wire protocol, optionally incrementally`,
		category,
		fields: pgFields(port),
		open: openPg(port, ssl),
		quote: quoteIdent,
		list: listPg,
		columns: columnsPg,
	});

export const cockroachKind = pgAlias("cockroachdb", "CockroachDB", "a cockroachdb cluster", 26257, "database");
export const timescaleKind = pgAlias("timescaledb", "TimescaleDB", "a timescaledb database", 5432, "database");
export const yugabyteKind = pgAlias("yugabytedb", "YugabyteDB", "a yugabytedb cluster", 5433, "database");
