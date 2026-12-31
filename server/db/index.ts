import { SQL } from "bun";
import { AsyncLocalStorage } from "async_hooks";
import { createHash } from "crypto";
import { readdirSync, readFileSync } from "fs";
import { join } from "path";

const envInt = (name: string, fallback: number) => {
	const raw = process.env[name];
	if (raw === undefined || raw === "") return fallback;
	const value = Number(raw);
	return Number.isInteger(value) && value >= 0 ? value : Number.NaN;
};

export const poolConfig = () => ({
	max: envInt("FOSSANTIR_PG_MAX", 8),
	idleTimeout: envInt("FOSSANTIR_PG_IDLE_TIMEOUT", 30),
	connectionTimeout: envInt("FOSSANTIR_PG_CONNECT_TIMEOUT", 10),
	maxLifetime: envInt("FOSSANTIR_PG_MAX_LIFETIME", 1800),
});

const rawPg = new SQL(
	process.env.FOSSANTIR_PG ??
		"postgres://fossantir:fossantir@127.0.0.1:5433/fossantir",
	poolConfig(),
);

const ambient = new AsyncLocalStorage<SQL>();

export const pg = new Proxy(rawPg, {
	apply: (target, _this, args) => {
		(globalThis as { __fossantirTouch?: (kind: string) => void }).__fossantirTouch?.("pg");
		return (ambient.getStore() ?? target)(...(args as [TemplateStringsArray]));
	},
	get: (target, prop) => {
		(globalThis as { __fossantirTouch?: (kind: string) => void }).__fossantirTouch?.("pg");
		const active = ambient.getStore();
		if (active && prop === "begin")
			return (...args: unknown[]) =>
				(args.at(-1) as (tx: SQL) => unknown)(active);
		const source = active ?? target;
		const value = Reflect.get(source, prop, source);
		return typeof value === "function" ? value.bind(source) : value;
	},
});

export const transaction = <T>(run: () => Promise<T>): Promise<T> =>
	ambient.getStore()
		? run()
		: rawPg.begin((tx) => ambient.run(tx as unknown as SQL, run));

const MIGRATION_LOCK = 7_126_001;
const MIGRATIONS_DIR = join(import.meta.dir, "migrations");

export class MigrationError extends Error {}

export const migrationFiles = (dir = MIGRATIONS_DIR) =>
	readdirSync(dir)
		.filter((file) => /^\d+_.+\.sql$/.test(file))
		.sort()
		.map((name) => {
			const text = readFileSync(join(dir, name), "utf8");
			return {
				name,
				text,
				checksum: createHash("sha256").update(text).digest("hex"),
			};
		});

export const runMigrations = async (sql: SQL, dir = MIGRATIONS_DIR) => {
	await sql.begin(async (tx) => {
		await tx`select pg_advisory_xact_lock(${MIGRATION_LOCK})`;
		await tx`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
		await tx`alter table schema_migrations add column if not exists checksum text`;
	});
	const applied: string[] = [];
	for (const file of migrationFiles(dir)) {
		const done = await sql.begin(async (tx) => {
			await tx`select pg_advisory_xact_lock(${MIGRATION_LOCK})`;
			const [row] =
				await tx`select checksum from schema_migrations where name = ${file.name}`;
			if (row) {
				if (row.checksum === null) {
					await tx`update schema_migrations set checksum = ${file.checksum} where name = ${file.name}`;
					return false;
				}
				if (row.checksum !== file.checksum)
					throw new MigrationError(
						`migration ${file.name} was edited after it was applied`,
					);
				return false;
			}
			await tx.unsafe(file.text);
			await tx`insert into schema_migrations (name, checksum) values (${file.name}, ${file.checksum})`;
			return true;
		});
		if (!done) continue;
		applied.push(file.name);
		console.log(`[db] applied ${file.name}`);
	}
	return applied;
};

let migrated: Promise<void> | undefined;

export const migrate = () => {
	migrated ??= runMigrations(pg).then(() => undefined);
	return migrated;
};

export const databaseReady = async () => {
	try {
		await pg`select 1`;
		return true;
	} catch {
		return false;
	}
};

export const kvGet = async <T>(namespace: string, key: string) => {
	await migrate();
	return (
		await pg`select value from kv where namespace = ${namespace} and key = ${key}`
	)[0]?.value as T | undefined;
};

export const kvSet = (namespace: string, key: string, value: unknown) =>
	pg`insert into kv (namespace, key, value) values (${namespace}, ${key}, ${value as object})
		on conflict (namespace, key) do update set value = excluded.value, updated_at = now()`;

export const kvWriter = (
	namespace: string,
	key: string,
	read: () => unknown,
) => {
	let queue: Promise<unknown> = Promise.resolve();
	return () => {
		queue = queue
			.then(() => kvSet(namespace, key, read()))
			.catch((error) =>
				console.error(`[kv] ${namespace}/${key} write failed`, error),
			);
		return queue;
	};
};
