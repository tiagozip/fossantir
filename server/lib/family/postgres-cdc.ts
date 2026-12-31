import type { Row } from "../connectors";
import {
	type Column,
	ConfigError,
	defineFamily,
	type Entry,
	type FamilyKind,
	flag,
	intOf,
	text,
	withTimeout,
} from "./core";
import { mapPgType } from "./pg";
import {
	type Change,
	formatLsn,
	parseLsn,
	PgReplication,
	type Relation,
	type Tuple,
} from "./pgrepl";

const lit = (value: string) => `'${value.replace(/'/g, "''")}'`;

const identOf = (value: string, what: string) => {
	if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value))
		throw new ConfigError(`${what} may only contain letters, digits and underscores`);
	return value;
};

const optionsOf = (config: Record<string, unknown>) => {
	const host = text(config, "host");
	const database = text(config, "database");
	if (!host || !database) throw new ConfigError("config.host and config.database are required");
	return {
		host,
		port: intOf(config, "port", 5432),
		user: text(config, "username") || "postgres",
		password: typeof config.password === "string" ? config.password : "",
		database,
		ssl: flag(config, "ssl"),
		verify: config.verifyCertificate !== false && config.verifyCertificate !== "false",
		timeoutMs: 15000,
	};
};

const withConn = <T>(config: Record<string, unknown>, run: (conn: PgReplication) => Promise<T>) =>
	withTimeout(
		(async () => {
			const conn = await PgReplication.open(optionsOf(config));
			try {
				return await run(conn);
			} finally {
				conn.close();
			}
		})(),
		intOf(config, "timeoutMs", 120000),
		"postgres cdc",
	);

const slotOf = (config: Record<string, unknown>) =>
	identOf(text(config, "slot") || "fossantir_slot", "config.slot");

const publicationOf = (config: Record<string, unknown>) => {
	const publication = text(config, "publication");
	if (!publication) throw new ConfigError("config.publication is required");
	return identOf(publication, "config.publication");
};

const cell = (raw: string | null | undefined, oid: number): string | number | boolean | null => {
	if (raw === null || raw === undefined) return null;
	if ([20, 21, 23, 26].includes(oid)) {
		const n = Number(raw);
		return Number.isSafeInteger(n) ? n : raw;
	}
	if ([700, 701, 1700].includes(oid)) {
		const n = Number(raw);
		return Number.isFinite(n) ? n : raw;
	}
	if (oid === 16) return raw === "t";
	return raw;
};

const columnsOf = (relation: Relation, tuple: Tuple) =>
	Object.fromEntries(
		relation.columns.map((c, i) => [c.name, cell(tuple[i], c.typeOid)]),
	);

const tableMatches = (relation: Relation, table: string) =>
	table === "" ||
	`${relation.schema}.${relation.name}` === (table.includes(".") ? table : `public.${table}`);

const rowOf = (
	change: Change,
	lsn: bigint,
	at: Date,
	xid: number,
	table: string,
): Row[] => {
	const meta = (op: string) => ({
		op,
		lsn: formatLsn(lsn),
		committed_at: at.toISOString().replace("T", " ").replace("Z", ""),
		xid,
	});
	const make = (op: string, relation: Relation, tuple: Tuple): Row =>
		(table
			? { ...meta(op), ...columnsOf(relation, tuple) }
			: {
					...meta(op),
					schema: relation.schema,
					table: relation.name,
					data: JSON.stringify(columnsOf(relation, tuple)),
				}) as Row;
	if (change.op === "insert")
		return tableMatches(change.relation, table) ? [make("insert", change.relation, change.row)] : [];
	if (change.op === "update")
		return tableMatches(change.relation, table) ? [make("update", change.relation, change.row)] : [];
	if (change.op === "delete")
		return tableMatches(change.relation, table) ? [make("delete", change.relation, change.old)] : [];
	if (change.op === "truncate")
		return change.relations
			.filter((r) => tableMatches(r, table))
			.map(
				(r) =>
					({
						...meta("truncate"),
						...(table ? {} : { schema: r.schema, table: r.name, data: null }),
					}) as Row,
			);
	return [];
};

type CdcState = { lsn: string | null; rows: Row[] };

const metaColumns: Column[] = [
	{ name: "op", nativeType: "text", type: "STRING", nullable: false },
	{ name: "lsn", nativeType: "pg_lsn", type: "STRING", nullable: false },
	{ name: "committed_at", nativeType: "timestamp", type: "TIMESTAMP", nullable: false },
	{ name: "xid", nativeType: "xid", type: "LONG", nullable: false },
];

export const postgresCdcKind: FamilyKind = {
	id: "postgres-cdc",
	name: "PostgreSQL change data capture",
	description:
		"read committed inserts, updates and deletes from a postgres logical replication slot using pgoutput, as an append only change log",
	category: "database",
	configFields: [
		{ key: "host", label: "Host", required: true },
		{ key: "port", label: "Port", required: false, type: "number", default: 5432 },
		{ key: "database", label: "Database", required: true },
		{ key: "username", label: "Username", required: false },
		{ key: "password", label: "Password", required: false, secret: true },
		{ key: "ssl", label: "Require TLS", required: false, type: "boolean" },
		{ key: "verifyCertificate", label: "Verify certificate", required: false, type: "boolean", default: true },
		{ key: "publication", label: "Publication", required: true, help: "Must exist already: create publication p for table t." },
		{ key: "slot", label: "Replication slot", required: false, default: "fossantir_slot", help: "Created on first use if it is missing." },
		{ key: "table", label: "Table", required: false, help: "schema.table to keep, with one column per field. Empty keeps every table with a json data column." },
		{ key: "idleMs", label: "Idle wait in ms", required: false, type: "number", default: 1500 },
		{ key: "rowLimit", label: "Row limit", required: false, type: "number", default: 100000 },
	],
	incremental: () => true,
	test: (config) =>
		withConn(config, async (conn) => {
			const publication = publicationOf(config);
			const level = (await conn.simple("show wal_level"))[0]?.wal_level;
			if (level !== "logical")
				throw new ConfigError(`wal_level is ${level}, logical replication needs wal_level=logical`);
			const found = await conn.simple(
				`select 1 as ok from pg_publication where pubname = ${lit(publication)}`,
			);
			if (found.length === 0) throw new ConfigError(`publication ${publication} does not exist`);
			await conn.simple("IDENTIFY_SYSTEM");
			return "connected";
		}),
	explore: (config) =>
		withConn(config, async (conn) => {
			const rows = await conn.simple(
				`select schemaname, tablename from pg_publication_tables where pubname = ${lit(publicationOf(config))} order by schemaname, tablename`,
			);
			return rows.map(
				(r): Entry => ({
					name: String(r.tablename),
					schema: String(r.schemaname),
					path: `${r.schemaname}.${r.tablename}`,
					kind: "table",
				}),
			);
		}),
	infer: (config, target) =>
		withConn(config, async (conn) => {
			const name = target.table ?? text(config, "table");
			if (!name) return [...metaColumns, { name: "data", nativeType: "json", type: "STRING", nullable: true }];
			const [schema, table] = name.includes(".") ? name.split(".") : ["public", name];
			const rows = await conn.simple(
				`select column_name, data_type from information_schema.columns where table_schema = ${lit(schema)} and table_name = ${lit(table)} order by ordinal_position`,
			);
			if (rows.length === 0) throw new ConfigError(`table not found: ${name}`);
			return [
				...metaColumns,
				...rows.map((r) => ({
					name: String(r.column_name),
					nativeType: String(r.data_type),
					type: mapPgType(String(r.data_type)),
					nullable: true,
				})),
			];
		}),
	read: (config, input) =>
		withConn(config, async (conn) => {
			const slot = slotOf(config);
			const publication = publicationOf(config);
			const table = text(config, "table");
			const idle = intOf(config, "idleMs", 1500);
			const state: CdcState = input.incremental
				? ((input.cursor as CdcState | null) ?? { lsn: null, rows: [] })
				: { lsn: null, rows: [] };
			const level = (await conn.simple("show wal_level"))[0]?.wal_level;
			if (level !== "logical")
				throw new ConfigError(`wal_level is ${level}, logical replication needs wal_level=logical`);
			const existing = await conn.simple(
				`select 1 as ok from pg_replication_slots where slot_name = ${lit(slot)}`,
			);
			if (existing.length === 0) {
				if (config.createSlot === false || config.createSlot === "false")
					throw new ConfigError(`replication slot ${slot} does not exist`);
				await conn.simple(`CREATE_REPLICATION_SLOT "${slot}" LOGICAL pgoutput NOEXPORT_SNAPSHOT`);
			}
			const target = parseLsn((await conn.simple("select pg_current_wal_lsn() as l"))[0].l ?? "0/0");
			const from = state.lsn ? parseLsn(state.lsn) : 0n;
			await conn.startStream(slot, publication, from);
			if (input.incremental && state.lsn) conn.status(from);
			const fresh: Row[] = [];
			let pending: Row[] = [];
			let txn: { lsn: bigint; ts: Date; xid: number } | null = null;
			let last = from;
			const room = input.limit - state.rows.length;
			for (;;) {
				const change = await conn.next(idle);
				if (change === "idle" || change === "end") break;
				if (change.op === "begin") {
					txn = { lsn: change.lsn, ts: change.ts, xid: change.xid };
					pending = [];
					continue;
				}
				if (change.op === "commit") {
					fresh.push(...pending);
					pending = [];
					last = change.end;
					txn = null;
					if (fresh.length >= room || change.end >= target) break;
					continue;
				}
				if (txn) pending.push(...rowOf(change, txn.lsn, txn.ts, txn.xid, table));
			}
			const rows = fresh;
			if (!input.incremental) return { rows, cursor: null };
			const all = [...state.rows, ...rows];
			return {
				rows: all,
				cursor: { lsn: last > from ? formatLsn(last) : state.lsn, rows: all } satisfies CdcState,
			};
		}),
};

defineFamily(postgresCdcKind);
