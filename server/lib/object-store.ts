import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { migrate, pg } from "../db";
import { duckdbStream, type ResultSet } from "../query/connections";
import { activeFiles, execute, registerEngine } from "../query/executor";
import { type Expr, type Plan, scan } from "../query/plan";
import { quoteString, textSearchVector } from "../query/sql";
import { datasourcePlan } from "./object-datasources";
import {
	type ObjectEdit,
	onObjectEdit,
	onObjectEditQueued,
} from "./object-changes";
import {
	type DataFile,
	dataDir,
	type Field,
	fileData,
	fileLocation,
	filesOf,
	flush,
	linkTypeDefs,
	objectTypeDefs,
	onTransactionCommit,
	schemaOf,
	sourceOf,
	txnsOf,
} from "./store";

export type StoreType = {
	id: string;
	datasetRid: string;
	primaryKey: string;
	titleProperty?: string;
	fields: Field[];
	branch?: string;
	baseId?: string;
};

type State = "SYNCING" | "READY" | "FAILED";

type Meta = {
	typeId: string;
	datasetRid: string;
	table: string;
	signature: string;
	lastTxn: string | null;
	state: State;
	rows: number;
	syncedAt: string | null;
	failure: string | null;
	mode: "full" | "incremental" | null;
	indexed: string[];
	fingerprint: string | null;
};

const engine = "objstore";
const schema = "objstore";
const batchRows = Number(process.env.FOSSANTIR_OBJSTORE_BATCH ?? "20000");
const autoIndexAfter = 3;

const pgTypes: Record<string, string> = {
	INTEGER: "integer",
	SHORT: "smallint",
	BYTE: "smallint",
	LONG: "bigint",
	FLOAT: "double precision",
	DOUBLE: "double precision",
	DECIMAL: "double precision",
	BOOLEAN: "boolean",
	DATE: "date",
	TIMESTAMP: "timestamptz",
};

const ident = (name: string) => `"${name.replaceAll('"', '""')}"`;
const qualified = (table: string) => `${schema}.${ident(table)}`;

const isInteger = (value: string) => /^[+-]?\d+$/.test(value.trim());
const isNumber = (value: string) =>
	value.trim() !== "" && Number.isFinite(Number(value));

const valid: Record<string, (value: string) => boolean> = {
	INTEGER: (v) => isInteger(v) && Math.abs(Number(v)) < 2 ** 31,
	SHORT: (v) => isInteger(v) && Math.abs(Number(v)) < 2 ** 15,
	BYTE: (v) => isInteger(v) && Math.abs(Number(v)) < 2 ** 7,
	LONG: (v) => isInteger(v) && Number.isSafeInteger(Number(v)),
	FLOAT: isNumber,
	DOUBLE: isNumber,
	DECIMAL: isNumber,
	BOOLEAN: (v) => /^(true|false)$/i.test(v.trim()),
	DATE: (v) =>
		/^\d{4}-\d\d-\d\d$/.test(v.trim()) && !Number.isNaN(Date.parse(v)),
	TIMESTAMP: (v) =>
		/^\d{4}-\d\d-\d\d([ T]\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d(:?\d\d)?)?)?$/.test(
			v.trim(),
		),
};

const cell = (field: Field, raw: unknown) => {
	if (raw === null || raw === undefined) return null;
	const text = String(raw);
	if (text === "") return null;
	const check = valid[field.type.toUpperCase()];
	if (check && !check(text)) return null;
	return check ? text.trim() : text;
};

const signatureOf = (t: StoreType) =>
	Bun.hash(
		JSON.stringify([
			t.datasetRid,
			t.primaryKey,
			t.fields.map((f) => [f.name, f.type.toUpperCase()]),
		]),
	).toString(36);

const metas = new Map<string, Meta>();
const queues = new Map<string, Promise<unknown>>();
const editGenerations = new Map<string, number>();
const filterUse = new Map<string, Map<string, number>>();
const known = new Map<string, StoreType>();
let loaded: Promise<void> | undefined;
let trigram = false;
const trigramLimit = 12;
let disabled = process.env.FOSSANTIR_OBJSTORE === "off";

const ready = () => {
	loaded ??= (async () => {
		await migrate();
		await pg.unsafe(`create schema if not exists ${schema}`);
		trigram = await pg
			.unsafe("create extension if not exists pg_trgm")
			.then(() => true)
			.catch(() => false);
		await pg.unsafe(`create table if not exists ${schema}.types (
			type_id text primary key,
			dataset_rid text not null,
			table_name text not null,
			signature text not null,
			last_txn text,
			state text not null,
			rows bigint not null default 0,
			synced_at timestamptz,
			failure text,
			mode text,
			indexed jsonb not null default '[]'
		)`);
		await pg.unsafe(
			`alter table ${schema}.types add column if not exists fingerprint text`,
		);
		await pg.unsafe(`create table if not exists ${schema}.edits (
			seq bigserial primary key,
			type_id text not null,
			primary_key text not null,
			kind text not null,
			action_rid text,
			before jsonb,
			after jsonb,
			applied_at timestamptz not null default now()
		)`);
		await pg.unsafe(
			`create index if not exists edits_type_seq on ${schema}.edits (type_id, seq)`,
		);
		const rows = (await pg.unsafe(
			`select * from ${schema}.types`,
		)) as Record<string, unknown>[];
		for (const row of rows) {
			const state = String(row.state) as State;
			metas.set(String(row.type_id), {
				typeId: String(row.type_id),
				datasetRid: String(row.dataset_rid),
				table: String(row.table_name),
				signature: String(row.signature),
				lastTxn: row.last_txn === null ? null : String(row.last_txn),
				state: state === "SYNCING" ? "FAILED" : state,
				rows: Number(row.rows),
				syncedAt: row.synced_at ? new Date(String(row.synced_at)).toISOString() : null,
				failure: row.failure === null ? null : String(row.failure),
				mode: (row.mode as Meta["mode"]) ?? null,
				indexed: (row.indexed as string[]) ?? [],
				fingerprint: row.fingerprint ? String(row.fingerprint) : null,
			});
		}
	})().catch((error) => {
		disabled = true;
		console.error("[object-store] disabled, setup failed", error);
	});
	return loaded;
};

const saveMeta = (meta: Meta) =>
	pg.unsafe(
		`insert into ${schema}.types (type_id, dataset_rid, table_name, signature, last_txn, state, rows, synced_at, failure, mode, indexed, fingerprint)
		values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::text::jsonb, $12)
		on conflict (type_id) do update set dataset_rid = excluded.dataset_rid, table_name = excluded.table_name,
		signature = excluded.signature, last_txn = excluded.last_txn, state = excluded.state, rows = excluded.rows,
		synced_at = excluded.synced_at, failure = excluded.failure, mode = excluded.mode, indexed = excluded.indexed, fingerprint = excluded.fingerprint`,
		[
			meta.typeId,
			meta.datasetRid,
			meta.table,
			meta.signature,
			meta.lastTxn,
			meta.state,
			meta.rows,
			meta.syncedAt,
			meta.failure,
			meta.mode,
			JSON.stringify(meta.indexed),
			meta.fingerprint,
		],
	);

const branchOf = (t: StoreType) => t.branch ?? "master";

const chainOf = (datasetRid: string, branch = "master") => {
	const committed = txnsOf(datasetRid).filter(
		(txn) => txn.branchId === branch && txn.status === "COMMITTED",
	);
	const snapshot = committed.findLastIndex((txn) => txn.type === "SNAPSHOT");
	return committed.slice(Math.max(0, snapshot));
};

const fingerprintOf = (datasetRid: string, branch = "master") =>
	Bun.hash(
		activeFiles(datasetRid, branch)
			.filter((f) => dataFile.test(f.path))
			.sort((a, b) => a.path.localeCompare(b.path))
			.map((f) => `${f.path}:${Bun.hash(fileData(f)).toString(36)}`)
			.join("|"),
	).toString(36);

const verified = new Set<string>();

const tailOf = (datasetRid: string, branch = "master") =>
	chainOf(datasetRid, branch).at(-1)?.rid ?? null;

const onDisk = (file: DataFile) => {
	const rel = file.location || fileLocation(file);
	const target = join(dataDir, rel);
	if (existsSync(target)) return target;
	const data = fileData(file);
	if (!data.length) return undefined;
	mkdirSync(dirname(target), { recursive: true });
	writeFileSync(target, data);
	return target;
};

const linkKeysOf = (t: StoreType) =>
	linkTypeDefs.flatMap((link) => [
		...(link.fromObjectType === t.id ? [link.fromKey] : []),
		...(link.toObjectType === t.id ? [link.toKey] : []),
	]);

const indexName = (table: string, column: string) =>
	`${table}_${Bun.hash(column).toString(36)}`.slice(0, 63);

const createIndex = async (table: string, column: string) => {
	await pg.unsafe(
		`create index if not exists ${ident(indexName(table, column))} on ${qualified(table)} (${ident(column)})`,
	);
};

export const textFieldsOf = (t: { fields: Field[] }) =>
	t.fields.filter((f) => (pgTypes[f.type.toUpperCase()] ?? "text") === "text");

const createSearchIndexes = async (table: string, t: StoreType) => {
	const text = textFieldsOf(t);
	if (!text.length) return;
	if (trigram)
		for (const field of text.slice(0, trigramLimit))
			await pg.unsafe(
				`create index if not exists ${ident(indexName(table, `trgm:${field.name}`))} on ${qualified(table)} using gin (lower(CAST(${ident(field.name)} AS TEXT)) gin_trgm_ops)`,
			);
	await pg.unsafe(
		`create index if not exists ${ident(indexName(table, "tsv"))} on ${qualified(table)} using gin (${textSearchVector(text.map((f) => ident(f.name)))})`,
	);
};

const columnsSql = (t: StoreType) =>
	[
		...t.fields.map(
			(f) => `${ident(f.name)} ${pgTypes[f.type.toUpperCase()] ?? "text"}`,
		),
		`"_src" text`,
	].join(", ");

type Runner = Pick<typeof pg, "unsafe">;

const insertRows = async (
	table: string,
	t: StoreType,
	rows: Record<string, unknown>[],
	runner: Runner = pg,
) => {
	if (!rows.length) return;
	const names = [...t.fields.map((f) => f.name), "_src"]
		.map(ident)
		.join(", ");
	await runner.unsafe(
		`insert into ${qualified(table)} (${names}) select ${names} from json_populate_recordset(null::${qualified(table)}, $1::text::json)`,
		[JSON.stringify(rows)],
	);
};

const loadFile = async (
	table: string,
	t: StoreType,
	file: DataFile,
	path: string,
) => {
	const source = quoteString("duckdb", path);
	const reader = /\.parquet$/i.test(file.path)
		? `(SELECT COLUMNS(*)::VARCHAR FROM read_parquet([${source}]))`
		: `read_csv([${source}], header = true, all_varchar = true, auto_detect = true)`;
	let total = 0;
	await duckdbStream(`SELECT * FROM ${reader}`, batchRows, async (columns, batch) => {
		const index = new Map(columns.map((name, i) => [name, i]));
		const rows = batch.map((values) => {
			const row: Record<string, unknown> = { _src: file.path };
			for (const field of t.fields) {
				const at = index.get(field.name);
				row[field.name] = at === undefined ? null : cell(field, values[at]);
			}
			return row;
		});
		await insertRows(table, t, rows);
		total += rows.length;
	});
	return total;
};

const dataFile = /\.(csv|parquet)$/i;

const csvFilesOf = (datasetRid: string, txnRids: Set<string>) =>
	filesOf(datasetRid).filter(
		(f) => dataFile.test(f.path) && txnRids.has(f.transactionRid),
	);

const fullSync = async (t: StoreType, meta: Meta | undefined) => {
	const signature = signatureOf(t);
	const table = `o_${Bun.hash(t.id).toString(36)}_${Date.now().toString(36)}`;
	await pg.unsafe(`drop table if exists ${qualified(table)}`);
	await pg.unsafe(`create unlogged table ${qualified(table)} (${columnsSql(t)})`);
	let rows = 0;
	for (const file of activeFiles(t.datasetRid, branchOf(t)).filter((f) =>
		dataFile.test(f.path),
	)) {
		const path = onDisk(file);
		if (path) rows += await loadFile(table, t, file, path);
	}
	const wanted = new Set([
		t.primaryKey,
		...linkKeysOf(t),
		...(t.titleProperty ? [t.titleProperty] : []),
		...(meta?.signature === signature ? meta.indexed : []),
	]);
	const indexed = [...wanted].filter((name) =>
		t.fields.some((f) => f.name === name),
	);
	await createIndex(table, "_src");
	for (const column of indexed) await createIndex(table, column);
	await createSearchIndexes(table, t);
	await pg.unsafe(`analyze ${qualified(table)}`);
	return { table, rows, indexed, signature };
};

const incrementalSync = async (
	t: StoreType,
	meta: Meta,
	fresh: { rid: string; type: string }[],
) => {
	let changed = 0;
	for (const txn of fresh) {
		for (const file of csvFilesOf(t.datasetRid, new Set([txn.rid]))) {
			await pg.unsafe(`delete from ${qualified(meta.table)} where "_src" = $1`, [
				file.path,
			]);
			const path = onDisk(file);
			if (path) changed += await loadFile(meta.table, t, file, path);
		}
	}
	const [{ n }] = (await pg.unsafe(
		`select count(*)::int as n from ${qualified(meta.table)}`,
	)) as { n: number }[];
	if (changed) await pg.unsafe(`analyze ${qualified(meta.table)}`);
	return Number(n);
};

const runSync = async (t: StoreType, force: boolean) => {
	await ready();
	if (disabled) return undefined;
	await flush();
	const chain = chainOf(t.datasetRid, branchOf(t));
	const tail = chain.at(-1)?.rid ?? null;
	const previous = metas.get(t.id);
	const signature = signatureOf(t);
	const fingerprint = fingerprintOf(t.datasetRid, branchOf(t));
	const current =
		previous?.state === "READY" &&
		previous.signature === signature &&
		previous.lastTxn === tail;
	if (!force && current && verified.has(t.id)) return previous;
	if (!force && current && previous.fingerprint === fingerprint) {
		verified.add(t.id);
		return previous;
	}
	if (current) force = true;
	const generation = editGenerations.get(t.id) ?? 0;
	const at = previous?.lastTxn
		? chain.findIndex((txn) => txn.rid === previous.lastTxn)
		: -1;
	const fresh = at >= 0 ? chain.slice(at + 1) : [];
	const incremental =
		!force &&
		previous?.state === "READY" &&
		previous.signature === signature &&
		at >= 0 &&
		fresh.every((txn) => txn.type === "APPEND" || txn.type === "UPDATE");
	const working: Meta = {
		typeId: t.id,
		datasetRid: t.datasetRid,
		table: previous?.table ?? "",
		signature,
		lastTxn: previous?.lastTxn ?? null,
		state: "SYNCING",
		rows: previous?.rows ?? 0,
		syncedAt: previous?.syncedAt ?? null,
		failure: null,
		mode: incremental ? "incremental" : "full",
		indexed: previous?.indexed ?? [],
		fingerprint: null,
	};
	metas.set(t.id, working);
	try {
		if (incremental && previous) {
			working.rows = await incrementalSync(t, previous, fresh);
		} else {
			const built = await fullSync(t, previous);
			const old = previous?.table;
			Object.assign(working, {
				table: built.table,
				rows: built.rows,
				indexed: built.indexed,
			});
			if (old && old !== built.table)
				await pg.unsafe(`drop table if exists ${qualified(old)}`);
		}
		const raced =
			(editGenerations.get(t.id) ?? 0) !== generation ||
			tailOf(t.datasetRid, branchOf(t)) !== tail;
		working.lastTxn = raced ? null : tail;
		working.state = raced ? "FAILED" : "READY";
		working.failure = raced ? "changed during sync" : null;
		working.syncedAt = new Date().toISOString();
		working.fingerprint = raced ? null : fingerprint;
		if (!raced) verified.add(t.id);
		await saveMeta(working);
		if (raced) schedule(t, true);
		return working;
	} catch (error) {
		working.state = "FAILED";
		working.failure = error instanceof Error ? error.message : String(error);
		await saveMeta(working).catch(() => undefined);
		console.error(`[object-store] sync of ${t.id} failed`, error);
		return working;
	}
};

const attempts = new Map<string, number>();
const retryMs = 60_000;

const schedule = (t: StoreType, force = false) => {
	attempts.set(t.id, Date.now());
	const queued = (queues.get(t.id) ?? Promise.resolve())
		.catch(() => undefined)
		.then(() => runSync(t, force));
	queues.set(t.id, queued);
	queued.finally(() => {
		if (queues.get(t.id) === queued) queues.delete(t.id);
	});
	return queued;
};

const syncing = (typeId: string) => queues.has(typeId);

export const syncObjectType = (t: StoreType, force = false) => {
	known.set(t.id, t);
	return schedule(t, force);
};

const warmLimitBytes = 16 * 1024 * 1024;

export const warmObjectStore = async (types: StoreType[]) => {
	await ready();
	const used = new Set([
		...metas.keys(),
		...objectTypeDefs.map((def) => def.id),
		...linkTypeDefs.flatMap((link) => [link.fromObjectType, link.toObjectType]),
	]);
	for (const t of types.filter((type) => used.has(type.id))) {
		if (!eligible(t) || !tailOf(t.datasetRid, branchOf(t))) continue;
		const bytes = activeFiles(t.datasetRid, branchOf(t)).reduce(
			(sum, file) => sum + file.sizeBytes,
			0,
		);
		if (bytes <= warmLimitBytes) await syncObjectType(t);
	}
};

export const settleObjectStore = () =>
	Promise.all([...queues.values()].map((q) => q.catch(() => undefined)));

const eligible = (t: StoreType) =>
	!disabled &&
	!sourceOf(t.datasetRid) &&
	(process.env.FOSSANTIR_OBJSTORE !== "registered" ||
		objectTypeDefs.some(
			(def) =>
				def.id === (t.baseId ?? t.id) && def.datasetRid === t.datasetRid,
		));

const isFresh = (t: StoreType) => {
	const meta = metas.get(t.id);
	return (
		meta?.state === "READY" &&
		verified.has(t.id) &&
		!pendingEdits.has(t.id) &&
		!syncing(t.id) &&
		meta.signature === signatureOf(t) &&
		meta.datasetRid === t.datasetRid &&
		meta.lastTxn === tailOf(t.datasetRid, branchOf(t))
	);
};

const onBranch = (t: StoreType, branch: string): StoreType => ({
	...t,
	id: `${t.id}@${branch}`,
	baseId: t.id,
	branch,
	fields: schemaOf(t.datasetRid, branch)?.fields ?? t.fields,
});

export const objectScan = (base: StoreType, branch?: string): Plan => {
	const joined = datasourcePlan(base.id, base.primaryKey, branch);
	if (joined) return joined;
	const onMaster = !branch || branch === "master";
	const t = onMaster ? base : onBranch(base, branch);
	const fallback = scan(t.datasetRid, undefined, onMaster ? undefined : branch);
	if (!eligible(t) || !txnsOf(t.datasetRid).some((txn) => txn.branchId === branchOf(t)))
		return fallback;
	known.set(t.id, t);
	if (isFresh(t))
		return {
			kind: "scan",
			dataset: t.datasetRid,
			...(onMaster ? {} : { branch }),
			engine: `${engine}:${t.id}`,
		} as Plan;
	const retryAt = (attempts.get(t.id) ?? 0) + retryMs;
	if (!syncing(t.id) && (metas.get(t.id)?.state !== "FAILED" || Date.now() > retryAt))
		schedule(t);
	return fallback;
};

export const objectStoreStatus = () =>
	[...metas.values()].map((meta) => ({
		...meta,
		fresh: known.has(meta.typeId)
			? isFresh(known.get(meta.typeId) as StoreType)
			: false,
		syncing: syncing(meta.typeId),
	}));

export const noteFilteredColumns = (t: StoreType, expr: Expr) => {
	const meta = metas.get(t.id);
	if (meta?.state !== "READY") return;
	const used = filterUse.get(t.id) ?? new Map<string, number>();
	filterUse.set(t.id, used);
	const visit = (e: Expr) => {
		if (e.op === "and" || e.op === "or") return e.args.forEach(visit);
		if (e.op === "not") return visit(e.arg);
		const target =
			e.op === "eq" || e.op === "lt" || e.op === "lte" || e.op === "gt" || e.op === "gte" || e.op === "ne"
				? e.left
				: e.op === "in" || e.op === "inPlan" || e.op === "startsWith"
					? e.arg
					: undefined;
		if (target?.op !== "col") return;
		const name = target.name;
		if (meta.indexed.includes(name) || !t.fields.some((f) => f.name === name))
			return;
		const count = (used.get(name) ?? 0) + 1;
		used.set(name, count);
		if (count !== autoIndexAfter) return;
		const table = meta.table;
		createIndex(table, name)
			.then(() => {
				if (metas.get(t.id)?.table !== table) return;
				meta.indexed = [...meta.indexed, name];
				return saveMeta(meta);
			})
			.catch((error) =>
				console.error(`[object-store] index on ${t.id}.${name} failed`, error),
			);
	};
	visit(expr);
};

const normalize = (value: unknown, type: number) => {
	if (value instanceof Date) {
		const iso = value.toISOString();
		if (type === 1082) return iso.slice(0, 10);
		return iso.replace("T", " ").replace(/\.000Z$|Z$/, "");
	}
	if (type === 20 && typeof value === "string") {
		const n = Number(value);
		return Number.isSafeInteger(n) ? n : value;
	}
	if (typeof value === "bigint")
		return Number.isSafeInteger(Number(value)) ? Number(value) : String(value);
	return value;
};

registerEngine(engine, {
	dialect: "postgres",
	source: (node) => {
		const typeId = node.engine?.slice(engine.length + 1) ?? "";
		const meta = metas.get(typeId);
		if (!meta) throw new Error(`object type ${typeId} is not indexed`);
		return `${qualified(meta.table)} AS "src"`;
	},
	run: async (sql, params): Promise<ResultSet> => {
		const records = (await pg.unsafe(sql, params)) as Record<string, unknown>[] & {
			columns?: { name: string; type: number }[];
		};
		const columns =
			records.columns ??
			Object.keys(records[0] ?? {}).map((name) => ({ name, type: 0 }));
		return {
			columns: columns.map((c) => ({ name: c.name, type: "" })),
			rows: records.map((record) =>
				columns.map((c) => normalize(record[c.name], c.type)),
			),
		};
	},
});

const applyEdit = async (
	t: StoreType,
	meta: Meta,
	edit: ObjectEdit,
	pk: string,
	fallbackSrc: string | null,
) => {
	const pkField = t.fields.find((f) => f.name === t.primaryKey);
	if (!pkField) return;
	await pg.begin(async (tx) => {
		const removed = (await tx.unsafe(
			`delete from ${qualified(meta.table)} where ${ident(t.primaryKey)} = $1 returning "_src"`,
			[cell(pkField, pk)],
		)) as { _src: string | null }[];
		if (edit.after) {
			const row: Record<string, unknown> = {
				_src: removed[0]?._src ?? fallbackSrc,
			};
			for (const field of t.fields)
				row[field.name] = cell(field, edit.after[field.name]);
			await insertRows(meta.table, t, [row], tx);
		}
		await tx.unsafe(
			`insert into ${schema}.edits (type_id, primary_key, kind, action_rid, before, after) values ($1, $2, $3, $4, $5::text::jsonb, $6::text::jsonb)`,
			[
				t.id,
				edit.primaryKey,
				edit.kind,
				edit.actionRid ?? null,
				JSON.stringify(edit.before),
				JSON.stringify(edit.after),
			],
		);
	});
};

export const objectStoreEdits = async (typeId: string, limit = 100) => {
	await ready();
	return (await pg.unsafe(
		`select seq, type_id, primary_key, kind, action_rid, before, after, applied_at from ${schema}.edits where type_id = $1 order by seq desc limit $2`,
		[typeId, limit],
	)) as {
		seq: string;
		primary_key: string;
		kind: string;
		action_rid: string | null;
		applied_at: Date;
		before: Record<string, string> | null;
		after: Record<string, string> | null;
	}[];
};

const fingerprintTimers = new Map<string, ReturnType<typeof setTimeout>>();

const refreshFingerprint = (t: StoreType, meta: Meta) => {
	clearTimeout(fingerprintTimers.get(t.id));
	fingerprintTimers.set(
		t.id,
		setTimeout(async () => {
			fingerprintTimers.delete(t.id);
			if (metas.get(t.id) !== meta || syncing(t.id)) return;
			await flush();
			meta.fingerprint = fingerprintOf(t.datasetRid);
			await saveMeta(meta).catch(() => undefined);
		}, 2_000),
	);
};

const pendingEdits = new Map<string, number>();

onObjectEditQueued((edit) => {
	pendingEdits.set(edit.typeId, (pendingEdits.get(edit.typeId) ?? 0) + 1);
});

const settleEdit = (typeId: string) => {
	const left = (pendingEdits.get(typeId) ?? 1) - 1;
	if (left > 0) pendingEdits.set(typeId, left);
	else pendingEdits.delete(typeId);
};

onObjectEdit(async (edit) => {
	try {
		await storeEdit(edit);
	} finally {
		settleEdit(edit.typeId);
	}
});

const storeEdit = async (edit: ObjectEdit) => {
	const t = known.get(edit.typeId);
	if (!t) return;
	editGenerations.set(t.id, (editGenerations.get(t.id) ?? 0) + 1);
	const meta = metas.get(t.id);
	if (meta?.state !== "READY" || syncing(t.id)) return;
	const before = edit.before?.[t.primaryKey] ?? edit.primaryKey;
	const csv = filesOf(t.datasetRid).filter((f) => dataFile.test(f.path));
	try {
		await applyEdit(t, meta, edit, before, csv.at(-1)?.path ?? null);
		editGenerations.set(t.id, (editGenerations.get(t.id) ?? 0) - 1);
		meta.fingerprint = null;
		refreshFingerprint(t, meta);
	} catch (error) {
		meta.state = "FAILED";
		meta.failure = error instanceof Error ? error.message : String(error);
		schedule(t, true);
	}
};

export const invalidateDataset = (datasetRid: string) => {
	for (const t of known.values()) {
		const meta = metas.get(t.id);
		if (t.datasetRid !== datasetRid || !meta) continue;
		meta.state = "FAILED";
		meta.failure = "invalidated";
		schedule(t, true);
	}
};

onTransactionCommit((datasetRid) => {
	for (const t of known.values())
		if (t.datasetRid === datasetRid && metas.has(t.id)) schedule(t);
});

export const dropObjectStore = async () => {
	await ready();
	await settleObjectStore();
	for (const meta of metas.values())
		await pg.unsafe(`drop table if exists ${qualified(meta.table)}`);
	await pg.unsafe(`delete from ${schema}.types`);
	metas.clear();
};

void ready();

const textOf = (value: unknown, field?: Field) => {
	if (value === null || value === undefined) return "";
	const text = String(value);
	if (
		field?.type.toUpperCase() === "TIMESTAMP" &&
		/^\d{4}-\d\d-\d\d \d\d:\d\d/.test(text)
	)
		return `${text.replace(" ", "T")}Z`;
	return text;
};

const indexedPlan = (t: StoreType) => {
	const plan = objectScan(t);
	return plan.kind !== "scan" || plan.engine ? plan : undefined;
};

const textFilter = (t: StoreType, text?: string): Expr =>
	text
		? {
				op: "or",
				args: t.fields.map(
					(f): Expr => ({
						op: "contains",
						arg: { op: "col", name: f.name },
						value: text,
					}),
				),
			}
		: { op: "true" };

const recordsOfResult = (t: StoreType, result: ResultSet) => {
	const byName = new Map(t.fields.map((f) => [f.name, f]));
	return result.rows.map((values) =>
		Object.fromEntries(
			result.columns.map((c, i) => [
				c.name,
				textOf(values[i], byName.get(c.name)),
			]),
		),
	);
};

export const storeCount = async (t: StoreType, text?: string) => {
	const plan = indexedPlan(t);
	if (!plan) return undefined;
	const result = await execute({
		kind: "aggregate",
		input: { kind: "filter", input: plan, where: textFilter(t, text) },
		groupBy: [],
		metrics: [{ name: "n", fn: "count" }],
	});
	return Number(result.rows[0]?.[0] ?? 0);
};

export const storePage = async (
	t: StoreType,
	options: { offset: number; size: number; text?: string },
) => {
	const plan = indexedPlan(t);
	if (!plan) return undefined;
	const result = await execute(
		{
			kind: "limit",
			input: {
				kind: "sort",
				input: {
					kind: "filter",
					input: plan,
					where: textFilter(t, options.text),
				},
				keys: [{ expr: { op: "col", name: t.primaryKey } }],
			},
			limit: options.size,
			offset: options.offset,
		},
		{ maxRows: 0 },
	);
	return recordsOfResult(t, result);
};

export const storeFind = async (t: StoreType, pk: string) => {
	const plan = indexedPlan(t);
	const field = t.fields.find((f) => f.name === t.primaryKey);
	if (!plan || !field) return undefined;
	const value = cell(field, pk);
	if (value === null) return undefined;
	const result = await execute({
		kind: "limit",
		input: {
			kind: "filter",
			input: plan,
			where: {
				op: "eq",
				left: { op: "col", name: t.primaryKey },
				right: { op: "lit", value },
			},
		},
		limit: 1,
	});
	return { row: recordsOfResult(t, result)[0] };
};
