import { type Column, ConfigError, type Entry, flag, intOf, text } from "./core";
import { CqlConnection, decodeValue } from "./cql";
import { defineSql, type Session } from "./sql";

export const mapCqlType = (native: string) => {
	const t = native.toLowerCase();
	if (["bigint", "counter", "varint"].includes(t)) return "LONG";
	if (["int", "smallint", "tinyint"].includes(t)) return "INTEGER";
	if (t === "float") return "FLOAT";
	if (["double", "decimal"].includes(t)) return "DOUBLE";
	if (t === "boolean") return "BOOLEAN";
	if (t === "date") return "DATE";
	if (t === "timestamp") return "TIMESTAMP";
	if (t === "blob") return "BINARY";
	return "STRING";
};

const open = async (config: Record<string, unknown>): Promise<Session> => {
	const host = text(config, "host");
	if (!host) throw new ConfigError("config.host is required");
	const conn = await CqlConnection.open({
		host,
		port: intOf(config, "port", 9042),
		username: text(config, "username"),
		password: typeof config.password === "string" ? config.password : "",
		tls: flag(config, "tls"),
		verify: config.verifyCertificate !== false && config.verifyCertificate !== "false",
		timeoutMs: 15000,
	});
	return {
		query: async (statement) => {
			const limitMatch = statement.match(/\blimit\s+(\d+)\s*$/i);
			const wanted = limitMatch ? Number(limitMatch[1]) : Number.POSITIVE_INFINITY;
			const out: Record<string, unknown>[] = [];
			let state: Buffer | null = null;
			do {
				const page = await conn.query(statement, Math.min(1000, wanted), state);
				for (const row of page.rows) {
					const record: Record<string, unknown> = {};
					page.columns.forEach((c, i) => {
						record[c.name] = decodeValue(c.type, row[i]);
					});
					out.push(record);
				}
				state = page.next;
			} while (state && out.length < wanted);
			return out.slice(0, wanted);
		},
		close: async () => conn.close(),
	};
};

const lit = (value: string) => `'${value.replace(/'/g, "''")}'`;

const list = async (
	session: Session,
	config: Record<string, unknown>,
	path: string,
): Promise<Entry[]> => {
	const keyspace = path || text(config, "keyspace");
	if (!keyspace) {
		const rows = await session.query(
			"select keyspace_name from system_schema.keyspaces",
		);
		return rows
			.map((r) => String(r.keyspace_name))
			.filter((k) => !k.startsWith("system"))
			.sort()
			.map((name) => ({ name, path: name, kind: "directory" }));
	}
	const tables = await session.query(
		`select table_name from system_schema.tables where keyspace_name = ${lit(keyspace)}`,
	);
	const views = await session.query(
		`select view_name from system_schema.views where keyspace_name = ${lit(keyspace)}`,
	);
	return [
		...tables.map((r) => ({ name: String(r.table_name), kind: "table" as const })),
		...views.map((r) => ({ name: String(r.view_name), kind: "view" as const })),
	]
		.sort((a, b) => a.name.localeCompare(b.name))
		.map((t) => ({
			name: t.name,
			schema: keyspace,
			path: `${keyspace}.${t.name}`,
			kind: t.kind,
		}));
};

const kindRank: Record<string, number> = { partition_key: 0, clustering: 1, regular: 2, static: 3 };

const columns = async (
	session: Session,
	config: Record<string, unknown>,
	table: Entry,
): Promise<Column[]> => {
	const keyspace = table.schema ?? text(config, "keyspace");
	const rows = await session.query(
		`select column_name, type, kind, position from system_schema.columns where keyspace_name = ${lit(keyspace)} and table_name = ${lit(table.name)}`,
	);
	return rows
		.sort(
			(a, b) =>
				(kindRank[String(a.kind)] ?? 9) - (kindRank[String(b.kind)] ?? 9) ||
				Number(a.position) - Number(b.position) ||
				String(a.column_name).localeCompare(String(b.column_name)),
		)
		.map((r) => ({
			name: String(r.column_name),
			nativeType: String(r.type),
			type: mapCqlType(String(r.type)),
			nullable: String(r.kind) !== "partition_key",
		}));
};

export const cassandraKind = defineSql(
	{
		id: "cassandra",
		name: "Apache Cassandra",
		description:
			"read a table from cassandra or scylla over the cql native protocol with password authentication, full reads only",
		category: "database",
		fields: [
			{ key: "host", label: "Host", required: true },
			{ key: "port", label: "Port", required: false, type: "number", default: 9042 },
			{ key: "keyspace", label: "Keyspace", required: false },
			{ key: "username", label: "Username", required: false },
			{ key: "password", label: "Password", required: false, secret: true },
			{ key: "tls", label: "Use TLS", required: false, type: "boolean" },
			{ key: "verifyCertificate", label: "Verify certificate", required: false, type: "boolean", default: true },
		],
		open,
		quote: (n) => `"${n.replace(/"/g, '""')}"`,
		testSql: "select release_version from system.local",
		list,
		columns,
	},
	{ incremental: () => false },
);

const unsupported = new Set(["incrementalColumn", "query"]);
for (let i = cassandraKind.configFields.length - 1; i >= 0; i--)
	if (unsupported.has(cassandraKind.configFields[i].key))
		cassandraKind.configFields.splice(i, 1);
