import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import { SQL } from "bun";
import { getCredential } from "../lib/credentials";
import { consumeRateLimit } from "../lib/rate-limit";
import { type Connection, dataDir } from "../lib/store";
import { quoteString } from "./sql";

export type Column = { name: string; type: string };
export type ResultSet = { columns: Column[]; rows: unknown[][] };

const secretsDir =
	process.env.FOSSANTIR_SECRETS_DIR ??
	join(import.meta.dir, "..", "..", "secrets");

const secretCache = new Map<string, string>();

export const secretRefPattern =
	/^(env:[A-Za-z_][A-Za-z0-9_]*|file:[^\0]+|pass:\/\/[^\0]+|cred:[A-Za-z0-9_.:/-]+)$/;

export const isSecretRef = (value: unknown): value is string =>
	typeof value === "string" && secretRefPattern.test(value);

export const resolveSecret = (ref: string | null | undefined) => {
	if (!ref) return "";
	if (ref.startsWith("cred:")) {
		const spec = ref.slice(5);
		const slash = spec.indexOf("/");
		const scope = slash >= 0 ? spec.slice(0, slash) : "connection";
		const id = slash >= 0 ? spec.slice(slash + 1) : spec;
		const stored = getCredential<string | { secret?: string; value?: string }>(
			scope,
			id,
		);
		if (stored === undefined)
			throw new Error(`credential not found for ${ref}`);
		const raw =
			typeof stored === "string"
				? stored
				: String(stored.secret ?? stored.value ?? "");
		return raw.replace(/\r?\n$/, "");
	}
	const cached = secretCache.get(ref);
	if (cached !== undefined) return cached;
	const value = (() => {
		if (ref.startsWith("file:")) {
			const name = ref.slice(5);
			if (name.includes("..") || name.startsWith("/"))
				throw new Error(`invalid secret file ref ${ref}`);
			return readFileSync(join(secretsDir, name), "utf8");
		}
		if (ref.startsWith("env:")) return process.env[ref.slice(4)] ?? "";
		if (ref.startsWith("pass://")) {
			const run = Bun.spawnSync(["pass-cli", "item", "view", ref], {
				stderr: "pipe",
			});
			if (run.exitCode !== 0)
				throw new Error(`pass-cli could not resolve ${ref}`);
			return run.stdout.toString();
		}
		throw new Error(`unknown secret ref scheme in ${ref}`);
	})().replace(/\r?\n$/, "");
	secretCache.set(ref, value);
	return value;
};

const clickhouse = async (
	connection: Connection,
	sql: string,
	params: Record<string, unknown>,
): Promise<ResultSet> => {
	const url = new URL(String(connection.config.url ?? "http://127.0.0.1:8123"));
	if (connection.config.database)
		url.searchParams.set("database", String(connection.config.database));
	url.searchParams.set("readonly", "1");
	for (const [name, value] of Object.entries(params))
		url.searchParams.set(
			`param_${name}`,
			typeof value === "string"
				? value
						.replaceAll("\\", "\\\\")
						.replaceAll("\t", "\\t")
						.replaceAll("\n", "\\n")
						.replaceAll("\r", "\\r")
				: String(value),
		);
	const response = await fetch(url, {
		method: "POST",
		headers: {
			"X-ClickHouse-User": String(connection.config.user ?? "default"),
			"X-ClickHouse-Key": resolveSecret(connection.secretRef),
		},
		body: `${sql}\nFORMAT JSONCompact`,
		signal: AbortSignal.timeout(Number(connection.config.timeoutMs ?? 65_000)),
	});
	const text = await response.text();
	if (!response.ok) throw new Error(text.trim().slice(0, 2000));
	const body = JSON.parse(text) as {
		meta: Column[];
		data: unknown[][];
	};
	return { columns: body.meta, rows: body.data };
};

const plain = (value: unknown): unknown => {
	if (value instanceof Date)
		return value
			.toISOString()
			.replace("T", " ")
			.replace(/\.000Z$|Z$/, "");
	if (typeof value === "bigint")
		return Number.isSafeInteger(Number(value)) ? Number(value) : String(value);
	if (value instanceof Uint8Array) return Buffer.from(value).toString("hex");
	if (Array.isArray(value)) return value.map(plain);
	if (value && typeof value === "object") return JSON.stringify(value);
	return value;
};

const duckInstances = new Map<string, Promise<DuckDBInstance>>();

const duckInstance = (path: string | undefined, root: string) => {
	const key = `${path ?? ":memory:"}\n${root}`;
	const existing = duckInstances.get(key);
	if (existing) return existing;
	const created = (async () => {
		const instance = await DuckDBInstance.create(
			path ?? ":memory:",
			path ? { access_mode: "READ_ONLY" } : {},
		);
		const setup = await instance.connect();
		try {
			for (const statement of [
				`SET allowed_directories = [${quoteString("duckdb", `${resolve(root)}${sep}`)}]`,
				"SET enable_external_access = false",
				"SET autoinstall_known_extensions = false",
				"SET autoload_known_extensions = false",
				`SET memory_limit = ${quoteString("duckdb", process.env.FOSSANTIR_DUCKDB_MEMORY ?? "2GB")}`,
				"SET GLOBAL TimeZone = 'UTC'",
				"SET lock_configuration = true",
			])
				await setup.run(statement);
		} finally {
			setup.closeSync();
		}
		return instance;
	})();
	duckInstances.set(key, created);
	created.catch(() => duckInstances.delete(key));
	return created;
};

export const duckdbStream = async (
	sql: string,
	batchRows: number,
	onBatch: (columns: string[], rows: unknown[][]) => Promise<void>,
	root = dataDir,
) => {
	const connection = await (await duckInstance(undefined, root)).connect();
	try {
		const result = await connection.stream(sql);
		const columns = result.columnNames();
		let pending: unknown[][] = [];
		for (;;) {
			const chunk = await result.fetchChunk();
			if (!chunk || chunk.rowCount === 0) break;
			pending.push(...(chunk.getRows() as unknown[][]));
			if (pending.length < batchRows) continue;
			await onBatch(columns, pending);
			pending = [];
		}
		if (pending.length) await onBatch(columns, pending);
	} finally {
		connection.closeSync();
	}
};

export const duckdb = async (
	sql: string,
	params: unknown[] = [],
	setup: string[] = [],
	path?: string,
	root = dataDir,
): Promise<ResultSet> => {
	const connection = await (await duckInstance(path, root)).connect();
	try {
		for (const statement of setup) await connection.run(statement);
		if ((await connection.extractStatements(sql)).count !== 1)
			throw new Error("send exactly one sql statement per query");
		const reader = await connection.runAndReadAll(sql, params as never);
		return {
			columns: reader.columnNames().map((name, index) => ({
				name,
				type: String(reader.columnTypes()[index]),
			})),
			rows: (reader.getRowsJson() as unknown[][]).map((row) => row.map(plain)),
		};
	} finally {
		connection.closeSync();
	}
};

const postgresPools = new Map<string, SQL>();

export const closeConnection = async (rid: string) => {
	const pool = postgresPools.get(rid);
	postgresPools.delete(rid);
	await pool?.close();
};

const postgres = async (
	connection: Connection,
	sql: string,
	params: unknown[],
): Promise<ResultSet> => {
	const url = new URL(String(connection.config.url ?? "postgres:///postgres"));
	const password = resolveSecret(connection.secretRef);
	if (password) url.password = password;
	const key = `${connection.rid}\n${url.toString()}`;
	const cached = postgresPools.get(connection.rid);
	const pool = cached && poolKeys.get(cached) === key ? cached : undefined;
	if (cached && !pool) await closeConnection(connection.rid);
	const active =
		pool ?? new SQL(url.toString(), { max: 4, connectionTimeout: 10 });
	poolKeys.set(active, key);
	postgresPools.set(connection.rid, active);
	const records = (await active.begin("read only", (tx) =>
		tx.unsafe(sql, params.length ? params : [0]),
	)) as Record<string, unknown>[];
	const names = Object.keys(records[0] ?? {});
	return {
		columns: names.map((name) => ({ name, type: "" })),
		rows: records.map((record) => names.map((name) => plain(record[name]))),
	};
};

const poolKeys = new WeakMap<SQL, string>();

const sqliteTime = (value: unknown, zone: unknown) => {
	if (value === null || value === undefined) return undefined;
	const date = new Date(String(value).replace(" ", "T"));
	if (Number.isNaN(date.getTime())) return undefined;
	const timeZone = typeof zone === "string" && zone ? zone : "UTC";
	try {
		const parts = new Intl.DateTimeFormat("en-US", {
			timeZone,
			hour12: false,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			hour: "2-digit",
			minute: "2-digit",
			second: "2-digit",
		}).formatToParts(date);
		const at = (type: string) => Number(parts.find((p) => p.type === type)?.value);
		return {
			date,
			year: at("year"),
			month: at("month"),
			day: at("day"),
			hour: at("hour") % 24,
			minute: at("minute"),
			second: at("second"),
			timeZone,
		};
	} catch {
		throw new Error(`invalid time zone ${timeZone}`);
	}
};

const offsetMs = (instant: Date, timeZone: string) => {
	const local = sqliteTime(instant.toISOString(), timeZone);
	if (!local) return 0;
	const asUtc = Date.UTC(
		local.year,
		local.month - 1,
		local.day,
		local.hour,
		local.minute,
		local.second,
	);
	return asUtc - instant.getTime();
};

const zonedUtc = (
	timeZone: string,
	year: number,
	month: number,
	day: number,
	hour = 0,
	minute = 0,
	second = 0,
) => {
	let utc = Date.UTC(year, month - 1, day, hour, minute, second);
	utc -= offsetMs(new Date(utc), timeZone);
	const refined = Date.UTC(year, month - 1, day, hour, minute, second);
	return refined - offsetMs(new Date(utc), timeZone);
};

const sqliteTimeBucket = (value: unknown, unit: unknown, zone: unknown) => {
	const local = sqliteTime(value, zone);
	if (!local || typeof unit !== "string") return null;
	const start = (() => {
		if (unit === "second")
			return zonedUtc(
				local.timeZone,
				local.year,
				local.month,
				local.day,
				local.hour,
				local.minute,
				local.second,
			);
		if (unit === "minute")
			return zonedUtc(local.timeZone, local.year, local.month, local.day, local.hour, local.minute);
		if (unit === "hour")
			return zonedUtc(local.timeZone, local.year, local.month, local.day, local.hour);
		if (unit === "day")
			return zonedUtc(local.timeZone, local.year, local.month, local.day);
		if (unit === "month") return zonedUtc(local.timeZone, local.year, local.month, 1);
		if (unit === "year") return zonedUtc(local.timeZone, local.year, 1, 1);
		if (unit === "week" || unit === "weekMonday") {
			const base = Date.UTC(local.year, local.month - 1, local.day);
			const day = new Date(base).getUTCDay();
			const back = unit === "week" ? day : (day + 6) % 7;
			const startDate = new Date(base - back * 86_400_000);
			return zonedUtc(
				local.timeZone,
				startDate.getUTCFullYear(),
				startDate.getUTCMonth() + 1,
				startDate.getUTCDate(),
			);
		}
		return Number.NaN;
	})();
	return Number.isFinite(start) ? start : null;
};

const sqliteTimePart = (value: unknown, part: unknown, zone: unknown) => {
	const local = sqliteTime(value, zone);
	if (!local || typeof part !== "string") return null;
	if (part === "hourOfDay") return local.hour;
	if (part === "dayOfMonth") return local.day;
	if (part === "monthOfYear") return local.month;
	const utcDay = new Date(Date.UTC(local.year, local.month - 1, local.day));
	if (part === "dayOfWeek") return ((utcDay.getUTCDay() + 6) % 7) + 1;
	if (part === "dayOfYear") {
		const start = Date.UTC(local.year, 0, 1);
		return Math.floor((utcDay.getTime() - start) / 86_400_000) + 1;
	}
	if (part === "weekOfYear") {
		const thursday = new Date(utcDay);
		thursday.setUTCDate(utcDay.getUTCDate() + 4 - (utcDay.getUTCDay() || 7));
		const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1);
		return Math.ceil(((thursday.getTime() - yearStart) / 86_400_000 + 1) / 7);
	}
	return null;
};

const sqlite = (
	connection: Connection,
	sql: string,
	params: unknown[],
): ResultSet => {
	const db = new Database(String(connection.config.path), { readonly: true });
	try {
		db.function("fossantir_regexp_like", (value, pattern, flags) => {
			if (value === null || value === undefined) return 0;
			return new RegExp(String(pattern), String(flags)).test(String(value)) ? 1 : 0;
		});
		db.function("fossantir_time_bucket", sqliteTimeBucket);
		db.function("fossantir_time_part", sqliteTimePart);
		const statement = db.query(sql);
		const rows = statement.values(...(params as never[])) as unknown[][];
		return {
			columns: statement.columnNames.map((name) => ({ name, type: "" })),
			rows: rows.map((row) => row.map(plain)),
		};
	} finally {
		db.close();
	}
};

export const runOn = async (
	connection: Connection,
	sql: string,
	params: unknown[] | Record<string, unknown>,
): Promise<ResultSet> => {
	if (connection.type === "clickhouse" || connection.type === "postgres") {
		const decision = consumeRateLimit("external");
		if (!decision.allowed)
			throw new Error(
				`rate limit exceeded for external connection ${connection.name} (retry after ${decision.retryAfterSeconds}s)`,
			);
	}
	if (connection.type === "clickhouse")
		return clickhouse(connection, sql, params as Record<string, unknown>);
	if (connection.type === "postgres")
		return postgres(connection, sql, params as unknown[]);
	if (connection.type === "sqlite")
		return sqlite(connection, sql, params as unknown[]);
	if (connection.type === "duckdb")
		return duckdb(
			sql,
			params as unknown[],
			[],
			connection.config.path ? String(connection.config.path) : undefined,
		);
	if (connection.type === "files")
		return duckdb(
			sql,
			params as unknown[],
			[],
			undefined,
			String(connection.config.root ?? dataDir),
		);
	return duckdb(sql, params as unknown[]);
};
