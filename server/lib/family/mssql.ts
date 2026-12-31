import { type Column, ConfigError, type Entry, intOf, text } from "./core";
import { defineSql, type Session } from "./sql";
import { TdsConnection } from "./tds";

export const mapMssqlType = (native: string) => {
	const t = native.toLowerCase();
	if (t === "bigint") return "LONG";
	if (["int", "smallint", "tinyint"].includes(t)) return "INTEGER";
	if (t === "real") return "FLOAT";
	if (["float", "decimal", "numeric", "money", "smallmoney"].includes(t))
		return "DOUBLE";
	if (t === "bit") return "BOOLEAN";
	if (t === "date") return "DATE";
	if (t.startsWith("datetime") || t === "smalldatetime") return "TIMESTAMP";
	if (["binary", "varbinary", "image"].includes(t)) return "BINARY";
	return "STRING";
};

const open = async (config: Record<string, unknown>): Promise<Session> => {
	const host = text(config, "host");
	if (!host) throw new ConfigError("config.host is required");
	const password = typeof config.password === "string" ? config.password : "";
	const connection = await TdsConnection.open({
		host,
		port: intOf(config, "port", 1433),
		user: text(config, "username") || "sa",
		password,
		database: text(config, "database"),
	});
	return {
		query: async (statement) => (await connection.query(statement)).rows,
		close: async () => connection.close(),
	};
};

const lit = (value: string) => `N'${value.replace(/'/g, "''")}'`;

const list = async (
	session: Session,
	_config: Record<string, unknown>,
	path: string,
): Promise<Entry[]> => {
	const filter = path ? `and table_schema = ${lit(path)}` : "";
	const rows = await session.query(
		`select table_schema, table_name, table_type from information_schema.tables where table_type in ('BASE TABLE', 'VIEW') ${filter} order by table_schema, table_name`,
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
	_config: Record<string, unknown>,
	table: Entry,
): Promise<Column[]> => {
	const rows = await session.query(
		`select column_name, data_type, is_nullable from information_schema.columns where table_schema = ${lit(table.schema ?? "dbo")} and table_name = ${lit(table.name)} order by ordinal_position`,
	);
	return rows.map((r) => ({
		name: String(r.column_name),
		nativeType: String(r.data_type),
		type: mapMssqlType(String(r.data_type)),
		nullable: String(r.is_nullable).toUpperCase() === "YES",
	}));
};

export const mssqlKind = defineSql({
	id: "mssql",
	name: "SQL Server",
	description:
		"read a table or select query from a microsoft sql server database over the tds protocol, optionally incrementally",
	category: "database",
	top: true,
	fields: [
		{ key: "host", label: "Host", required: true },
		{
			key: "port",
			label: "Port",
			required: false,
			type: "number",
			default: 1433,
		},
		{ key: "database", label: "Database", required: false },
		{ key: "username", label: "Username", required: false, default: "sa" },
		{ key: "password", label: "Password", required: false, secret: true },
	],
	open,
	quote: (name) => `[${name.replace(/]/g, "]]")}]`,
	list,
	columns,
});
