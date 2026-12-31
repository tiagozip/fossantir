import { type Column, ConfigError, type Entry, text } from "./core";
import { httpRequest, trimSlash } from "./http";
import { defineSql, type Session } from "./sql";

export const mapOracleType = (native: string, scale?: unknown) => {
	const t = native.toUpperCase();
	if (t === "NUMBER" || t === "INTEGER")
		return scale === 0 || scale === "0" ? "LONG" : "DOUBLE";
	if (t === "FLOAT" || t === "BINARY_FLOAT" || t === "BINARY_DOUBLE")
		return "DOUBLE";
	if (t === "BOOLEAN") return "BOOLEAN";
	if (t === "DATE" || t.startsWith("TIMESTAMP")) return "TIMESTAMP";
	if (t === "RAW" || t === "LONG RAW" || t === "BLOB") return "BINARY";
	return "STRING";
};

type Meta = { columnName: string; jsonColumnName?: string };
type Item = {
	errorCode?: number;
	errorMessage?: string;
	resultSet?: {
		metadata?: Meta[];
		items?: Array<Record<string, unknown>>;
		hasMore?: boolean;
	};
};

const pageSize = 5000;

const open = async (config: Record<string, unknown>): Promise<Session> => {
	const base = trimSlash(text(config, "url"));
	const username = text(config, "username");
	const password = typeof config.password === "string" ? config.password : "";
	if (!base || !username || !password)
		throw new ConfigError("config.url, config.username and config.password are required");
	if (!/^https?:\/\//.test(base))
		throw new ConfigError("config.url must be an http or https ords schema url");
	const headers = {
		authorization: `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`,
		"content-type": "application/json",
		accept: "application/json",
	};
	const page = async (statementText: string, offset: number) => {
		const response = await httpRequest(`${base}/_/sql`, {
			method: "POST",
			headers,
			body: JSON.stringify({ statementText, offset, limit: pageSize }),
			timeoutMs: 60000,
			guard: true,
		});
		const body = await response.text();
		if (!response.ok) throw new Error(`http ${response.status}: ${body.slice(0, 300)}`);
		const item = (JSON.parse(body) as { items?: Item[] }).items?.[0];
		if (!item) throw new Error("oracle returned no statement result");
		if (item.errorCode || item.errorMessage)
			throw new Error(item.errorMessage ?? `ORA-${item.errorCode}`);
		if (!item.resultSet) throw new Error("oracle statement returned no result set");
		return item.resultSet;
	};
	return {
		query: async (statement) => {
			const sql = statement.replace(/;\s*$/, "");
			const rows: Record<string, unknown>[] = [];
			let offset = 0;
			for (let guard = 0; guard < 10000; guard++) {
				const set = await page(sql, offset);
				const meta = set.metadata ?? [];
				const items = set.items ?? [];
				for (const item of items) {
					const record: Record<string, unknown> = {};
					for (const m of meta)
						record[m.columnName] = item[m.jsonColumnName ?? m.columnName.toLowerCase()] ?? null;
					rows.push(record);
				}
				if (!set.hasMore || items.length === 0) break;
				offset += items.length;
			}
			return rows;
		},
		close: async () => undefined,
	};
};

const lit = (value: string) => `'${value.replace(/'/g, "''")}'`;
const ident = (n: string) => `"${n.replace(/"/g, '""')}"`;

const list = async (
	session: Session,
	config: Record<string, unknown>,
	path: string,
): Promise<Entry[]> => {
	const schema = path || text(config, "schema");
	if (!schema) {
		const rows = await session.query(
			"select username from all_users where oracle_maintained = 'N' order by username",
		);
		return rows.map((r) => ({
			name: String(r.USERNAME),
			path: String(r.USERNAME),
			kind: "directory",
		}));
	}
	const rows = await session.query(
		`select owner, object_name, object_type from all_objects where owner = ${lit(schema)} and object_type in ('TABLE', 'VIEW') order by object_name`,
	);
	return rows.map((r) => ({
		name: String(r.OBJECT_NAME),
		schema: String(r.OWNER),
		path: `${r.OWNER}.${r.OBJECT_NAME}`,
		kind: r.OBJECT_TYPE === "VIEW" ? "view" : "table",
	}));
};

const columns = async (
	session: Session,
	config: Record<string, unknown>,
	table: Entry,
): Promise<Column[]> => {
	const rows = await session.query(
		`select column_name, data_type, data_scale, nullable from all_tab_columns where owner = ${lit(table.schema ?? text(config, "schema"))} and table_name = ${lit(table.name)} order by column_id`,
	);
	return rows.map((r) => ({
		name: String(r.COLUMN_NAME),
		nativeType: String(r.DATA_TYPE),
		type: mapOracleType(String(r.DATA_TYPE), r.DATA_SCALE),
		nullable: r.NULLABLE !== "N",
	}));
};

export const oracleKind = defineSql({
	id: "oracle",
	name: "Oracle Database",
	description:
		"read a table or select query from oracle database over ords rest enabled sql, optionally incrementally",
	category: "database",
	fields: [
		{
			key: "url",
			label: "ORDS schema url",
			required: true,
			help: "the rest enabled schema base, e.g. https://db.example.com/ords/hr",
		},
		{ key: "username", label: "Username", required: true },
		{ key: "password", label: "Password", required: true, secret: true },
		{ key: "schema", label: "Schema", required: false, help: "limit browsing to one schema, e.g. HR" },
	],
	open,
	quote: ident,
	fetchFirst: true,
	testSql: "select 1 as ok from dual",
	list,
	columns,
});
