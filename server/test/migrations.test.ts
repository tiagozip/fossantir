import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { MigrationError, migrationFiles, runMigrations } from "../db";
import { scratchDatabase } from "./scratch-db";

let scratch: Awaited<ReturnType<typeof scratchDatabase>>;

beforeAll(async () => {
	scratch = await scratchDatabase("fossantir_big_prod_hardening_mig");
});

afterAll(async () => {
	await scratch.drop();
});

test("applies every migration once and records checksums", async () => {
	const first = await runMigrations(scratch.sql);
	expect(first.length).toBe(migrationFiles().length);
	const second = await runMigrations(scratch.sql);
	expect(second).toEqual([]);
	const rows = await scratch.sql`select checksum from schema_migrations`;
	expect(rows.length).toBe(first.length);
	expect(
		rows.every((row: { checksum: string }) => row.checksum.length === 64),
	).toBe(true);
});

test("two parallel runners never double apply", async () => {
	const dir = mkdtempSync(join(tmpdir(), "migs-"));
	writeFileSync(
		join(dir, "001_a.sql"),
		"create table race_a (id int); insert into race_a values (1);",
	);
	writeFileSync(
		join(dir, "002_b.sql"),
		"create table race_b (id int primary key);",
	);
	const results = await Promise.all([
		runMigrations(scratch.sql, dir),
		runMigrations(scratch.sql, dir),
		runMigrations(scratch.sql, dir),
	]);
	expect(results.flat().sort()).toEqual(["001_a.sql", "002_b.sql"]);
	const [count] = await scratch.sql`select count(*)::int as n from race_a`;
	expect(count.n).toBe(1);
});

test("refuses an applied migration that was edited", async () => {
	const dir = mkdtempSync(join(tmpdir(), "migs-"));
	writeFileSync(join(dir, "001_c.sql"), "create table edit_c (id int);");
	await runMigrations(scratch.sql, dir);
	writeFileSync(
		join(dir, "001_c.sql"),
		"create table edit_c (id int, extra int);",
	);
	await expect(runMigrations(scratch.sql, dir)).rejects.toBeInstanceOf(
		MigrationError,
	);
});

test("a failing migration rolls back and is not recorded", async () => {
	const dir = mkdtempSync(join(tmpdir(), "migs-"));
	writeFileSync(
		join(dir, "001_d.sql"),
		"create table fail_d (id int); select 1/0;",
	);
	await expect(runMigrations(scratch.sql, dir)).rejects.toThrow();
	const [exists] = await scratch.sql`select to_regclass('fail_d') as t`;
	expect(exists.t).toBeNull();
	const rows =
		await scratch.sql`select name from schema_migrations where name = '001_d.sql'`;
	expect(rows.length).toBe(0);
});

test("backfills checksums for rows applied before checksums existed", async () => {
	const legacy = await scratchDatabase("fossantir_big_prod_hardening_legacy");
	try {
		await legacy.sql`create table schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
		const files = migrationFiles();
		await legacy.sql.unsafe(files[0].text);
		await legacy.sql`insert into schema_migrations (name) values (${files[0].name})`;
		await runMigrations(legacy.sql);
		const [row] =
			await legacy.sql`select checksum from schema_migrations where name = ${files[0].name}`;
		expect(row.checksum).toBe(files[0].checksum);
	} finally {
		await legacy.drop();
	}
});
