import { randomInt } from "node:crypto";
import type { Row } from "../connectors";
import {
	type ColumnInfo,
	parseEvent,
	parseRows,
	parseTableMap,
	type RowEvent,
	type TableMap,
} from "./binlog";
import {
	type Column,
	ConfigError,
	defineFamily,
	type Entry,
	type FamilyKind,
	flag,
	intOf,
	plain,
	text,
	withTimeout,
} from "./core";
import { MysqlConnection } from "./mysql-wire";

const lit = (value: string) => `'${value.replace(/\\/g, "\\\\").replace(/'/g, "''")}'`;

const openConn = (config: Record<string, unknown>) => {
	const host = text(config, "host");
	if (!host) throw new ConfigError("config.host is required");
	return MysqlConnection.open({
		host,
		port: intOf(config, "port", 3306),
		user: text(config, "username") || "root",
		password: typeof config.password === "string" ? config.password : "",
		ssl: flag(config, "ssl"),
		verify: config.verifyCertificate !== false && config.verifyCertificate !== "false",
		timeoutMs: 15000,
	});
};

const withConn = <T>(config: Record<string, unknown>, run: (conn: MysqlConnection) => Promise<T>) =>
	withTimeout(
		(async () => {
			const conn = await openConn(config);
			try {
				return await run(conn);
			} finally {
				conn.close();
			}
		})(),
		intOf(config, "timeoutMs", 120000),
		"mysql cdc",
	);

type Position = { file: string; pos: number };

const currentPosition = async (conn: MysqlConnection): Promise<Position> => {
	const attempt = async (sql: string) => (await conn.records(sql))[0];
	const row = await attempt("SHOW MASTER STATUS").catch(() => attempt("SHOW BINARY LOG STATUS"));
	const file = row?.File;
	const pos = row?.Position;
	if (!file || !pos)
		throw new ConfigError("binary logging is off, start the server with log_bin and binlog_format=ROW");
	return { file, pos: Number(pos) };
};

const firstPosition = async (conn: MysqlConnection): Promise<Position> => {
	const logs = await conn.records("SHOW BINARY LOGS");
	const first = logs[0]?.Log_name;
	if (!first) throw new ConfigError("binary logging is off");
	return { file: first, pos: 4 };
};

const checkFormat = async (conn: MysqlConnection) => {
	const vars = await conn.records("SHOW VARIABLES WHERE Variable_name IN ('log_bin', 'binlog_format')");
	const byName = Object.fromEntries(vars.map((v) => [v.Variable_name, v.Value]));
	if (byName.log_bin !== "ON")
		throw new ConfigError("binary logging is off, start the server with log_bin");
	if (byName.binlog_format !== "ROW")
		throw new ConfigError(`binlog_format is ${byName.binlog_format}, change data capture needs ROW`);
};

const tableName = (config: Record<string, unknown>) => {
	const table = text(config, "table");
	if (!table) return null;
	const [schema, name] = table.includes(".") ? table.split(".") : [text(config, "database"), table];
	if (!schema || !name) throw new ConfigError("config.table must be schema.table, or set config.database");
	return { schema, name };
};

const columnsFor = async (conn: MysqlConnection, schema: string, table: string): Promise<ColumnInfo[]> => {
	const rows = await conn.records(
		`select column_name as name, data_type as dt, column_type as ct from information_schema.columns where table_schema = ${lit(schema)} and table_name = ${lit(table)} order by ordinal_position`,
	);
	return rows.map((r) => ({
		name: String(r.name),
		dataType: String(r.dt).toLowerCase(),
		unsigned: /unsigned/i.test(String(r.ct)),
	}));
};

const mapType = (dataType: string) => {
	if (dataType === "bigint") return "LONG";
	if (["int", "integer", "smallint", "tinyint", "mediumint", "year"].includes(dataType)) return "INTEGER";
	if (dataType === "float") return "FLOAT";
	if (["double", "decimal", "numeric"].includes(dataType)) return "DOUBLE";
	if (dataType === "date") return "DATE";
	if (["datetime", "timestamp"].includes(dataType)) return "TIMESTAMP";
	return "STRING";
};

const stamp = (seconds: number) =>
	new Date(seconds * 1000).toISOString().replace("T", " ").replace(/\.000Z$|Z$/, "");

type Collected = { rows: Row[]; position: Position };

const collect = async (
	conn: MysqlConnection,
	config: Record<string, unknown>,
	from: Position,
	limit: number,
	idleMs: number,
): Promise<Collected> => {
	await checkFormat(conn);
	await conn.query("SET @master_binlog_checksum = 'NONE'");
	if (conn.isMaria) await conn.query("SET @mariadb_slave_capability = 4");
	const wanted = tableName(config);
	const infoCache = new Map<string, ColumnInfo[]>();
	const maps = new Map<number, TableMap>();
	const keyOf = (m: TableMap) => `${m.schema}.${m.table}`;
	const meta = await openConn(config);
	const infoOf = (m: TableMap) => infoCache.get(keyOf(m)) ?? [];
	conn.startDump(from.file, from.pos, intOf(config, "serverId", 5000 + randomInt(1_000_000)));
	let file = from.file;
	let position = from.pos;
	let committedFile = file;
	let committedPos = position;
	const out: Row[] = [];
	let pending: Row[] = [];
	let checksum = false;
	try {
	for (;;) {
		let packet: Buffer;
		try {
			packet = await conn.packet(idleMs + 5000);
		} catch {
			break;
		}
		if (packet[0] === 0xff) {
			const message = packet.subarray(9).toString("utf8");
			throw new Error(`mysql binlog: ${message}`);
		}
		if (packet[0] === 0xfe && packet.length < 9) break;
		if (packet[0] !== 0x00) continue;
		const event = parseEvent(packet);
		if (event.type === 15) {
			checksum = event.body[event.body.length - 5] === 1;
			continue;
		}
		if (checksum) event.body = event.body.subarray(0, event.body.length - 4);
		if (event.type === 4) {
			file = event.body.subarray(8).toString("utf8");
			position = event.body.readUInt32LE(0);
			committedFile = file;
			committedPos = position;
			continue;
		}
		if (event.next > 0) position = event.next;
		if (event.type === 19) {
			const map = parseTableMap(event.body);
			maps.set(map.id, map);
			const key = keyOf(map);
			const interesting = !wanted || (map.schema === wanted.schema && map.table === wanted.name);
			if (interesting && !infoCache.has(key)) infoCache.set(key, await columnsFor(meta, map.schema, map.table));
			continue;
		}
		const rowKind = [23, 30].includes(event.type)
			? "insert"
			: [24, 31].includes(event.type)
				? "update"
				: [25, 32].includes(event.type)
					? "delete"
					: null;
		if (rowKind) {
			const version = event.type >= 30 ? 2 : 1;
			const body = event.body;
			const tableId = body.readUIntLE(0, 6);
			const map = maps.get(tableId);
			if (!map) continue;
			if (wanted && !(map.schema === wanted.schema && map.table === wanted.name)) continue;
			const parsed: RowEvent = parseRows(rowKind, version, body, maps, infoOf);
			const infos = infoOf(map);
			for (const values of parsed.rows) {
				const base = {
					op: parsed.op,
					log_file: file,
					log_pos: position,
					committed_at: stamp(event.timestamp),
				};
				if (wanted)
					pending.push({
						...base,
						...Object.fromEntries(values.map((v, i) => [infos[i]?.name ?? `col${i + 1}`, plain(v)])),
					} as Row);
				else
					pending.push({
						...base,
						schema: map.schema,
						table: map.table,
						data: JSON.stringify(
							Object.fromEntries(
								values.map((v, i) => [infos[i]?.name ?? `col${i + 1}`, typeof v === "bigint" ? v.toString() : plain(v)]),
							),
						),
					} as Row);
			}
			continue;
		}
		if (event.type === 16) {
			out.push(...pending);
			pending = [];
			committedFile = file;
			committedPos = position;
			if (out.length >= limit) break;
			continue;
		}
		if (event.type === 2 && pending.length === 0) {
			committedFile = file;
			committedPos = position;
		}
	}
	} finally {
		meta.close();
	}
	return { rows: out, position: { file: committedFile, pos: committedPos } };
};

type CdcState = { file: string | null; pos: number; rows: Row[] };

const metaColumns: Column[] = [
	{ name: "op", nativeType: "text", type: "STRING", nullable: false },
	{ name: "log_file", nativeType: "text", type: "STRING", nullable: false },
	{ name: "log_pos", nativeType: "long", type: "LONG", nullable: false },
	{ name: "committed_at", nativeType: "timestamp", type: "TIMESTAMP", nullable: false },
];

export const mysqlCdcKind: FamilyKind = {
	id: "mysql-cdc",
	name: "MySQL and MariaDB change data capture",
	description:
		"read committed inserts, updates and deletes from the mysql or mariadb binary log as an append only change log",
	category: "database",
	configFields: [
		{ key: "host", label: "Host", required: true },
		{ key: "port", label: "Port", required: false, type: "number", default: 3306 },
		{ key: "username", label: "Username", required: false, default: "root", help: "Needs REPLICATION SLAVE and REPLICATION CLIENT." },
		{ key: "password", label: "Password", required: false, secret: true },
		{ key: "ssl", label: "Require TLS", required: false, type: "boolean" },
		{ key: "verifyCertificate", label: "Verify certificate", required: false, type: "boolean", default: true },
		{ key: "database", label: "Database", required: false },
		{ key: "table", label: "Table", required: false, help: "schema.table to keep, with one column per field. Empty keeps every table with a json data column." },
		{ key: "idleMs", label: "Idle wait in ms", required: false, type: "number", default: 1500 },
		{ key: "rowLimit", label: "Row limit", required: false, type: "number", default: 100000 },
	],
	incremental: () => true,
	test: (config) =>
		withConn(config, async (conn) => {
			await checkFormat(conn);
			await currentPosition(conn);
			return "connected";
		}),
	explore: (config) =>
		withConn(config, async (conn) => {
			const rows = await conn.records(
				"select table_schema as s, table_name as t from information_schema.tables where table_schema not in ('mysql','information_schema','performance_schema','sys') and table_type = 'BASE TABLE' order by 1, 2",
			);
			return rows.map(
				(r): Entry => ({ name: String(r.t), schema: String(r.s), path: `${r.s}.${r.t}`, kind: "table" }),
			);
		}),
	infer: (config, target) =>
		withConn(config, async (conn) => {
			const name = target.table ?? text(config, "table");
			if (!name) return [...metaColumns, { name: "data", nativeType: "json", type: "STRING", nullable: true }];
			const wanted = tableName({ ...config, table: name });
			if (!wanted) throw new ConfigError("table is required");
			const infos = await columnsFor(conn, wanted.schema, wanted.name);
			if (infos.length === 0) throw new ConfigError(`table not found: ${name}`);
			return [
				...metaColumns,
				...infos.map((c) => ({ name: c.name, nativeType: c.dataType, type: mapType(c.dataType), nullable: true })),
			];
		}),
	read: (config, input) =>
		withConn(config, async (conn) => {
			const idle = intOf(config, "idleMs", 1500);
			if (!input.incremental) {
				const out = await collect(conn, config, await firstPosition(conn), input.limit, idle);
				return { rows: out.rows, cursor: null };
			}
			const state = (input.cursor as CdcState | null) ?? null;
			if (!state?.file) {
				await checkFormat(conn);
				const now = await currentPosition(conn);
				return { rows: [], cursor: { file: now.file, pos: now.pos, rows: [] } satisfies CdcState };
			}
			const room = input.limit - state.rows.length;
			const out = await collect(conn, config, { file: state.file, pos: state.pos }, Math.max(room, 1), idle);
			const all = [...state.rows, ...out.rows];
			return {
				rows: all,
				cursor: { file: out.position.file, pos: out.position.pos, rows: all } satisfies CdcState,
			};
		}),
};

defineFamily(mysqlCdcKind);
