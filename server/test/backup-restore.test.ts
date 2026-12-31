import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { runMigrations } from "../db";
import { scratchDatabase } from "./scratch-db";

const root = `${import.meta.dir}/../..`;
let source: Awaited<ReturnType<typeof scratchDatabase>>;
let target: Awaited<ReturnType<typeof scratchDatabase>>;
const work = mkdtempSync(join(tmpdir(), "backup-"));
const sourceData = join(work, "source-data");
const targetData = join(work, "target-data");

const run = async (args: string[], env: Record<string, string>) => {
	const proc = Bun.spawn(args, {
		cwd: root,
		env: { ...process.env, ...env },
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
	]);
	return { code: await proc.exited, stdout: stdout.trim(), stderr };
};

beforeAll(async () => {
	source = await scratchDatabase("fossantir_big_prod_hardening_bk_src");
	target = await scratchDatabase("fossantir_big_prod_hardening_bk_dst");
	await runMigrations(source.sql);
	await source.sql`insert into kv (namespace, key, value) values ('backup', 'a', ${{ n: 1 }}), ('backup', 'b', ${{ n: 2 }})`;
	await source.sql`insert into resources (rid, name, type, created_by, created_at, updated_at) values ('ri.t.main.r.1', 'one', 'compass-folder', 'test', now(), now())`;
	mkdirSync(join(sourceData, "files"), { recursive: true });
	writeFileSync(join(sourceData, "files", "blob.bin"), "payload bytes");
});

afterAll(async () => {
	await source.drop();
	await target.drop();
});

test("a backup restores into an empty database with the same rows and files", async () => {
	const backup = await run(["bash", "scripts/backup.sh", join(work, "out")], {
		FOSSANTIR_PG: source.url,
		FOSSANTIR_DATA_DIR: sourceData,
	});
	expect(backup.code).toBe(0);
	const restored = await run(["bash", "scripts/restore.sh", backup.stdout], {
		FOSSANTIR_PG: target.url,
		FOSSANTIR_DATA_DIR: targetData,
	});
	expect(restored.code).toBe(0);
	const kv = await target.sql`select key, value from kv where namespace = 'backup' order by key`;
	expect(kv.map((row: { key: string }) => row.key)).toEqual(["a", "b"]);
	const [resource] = await target.sql`select name from resources where rid = 'ri.t.main.r.1'`;
	expect(resource.name).toBe("one");
	const [migrations] = await target.sql`select count(*)::int as n from schema_migrations`;
	const [original] = await source.sql`select count(*)::int as n from schema_migrations`;
	expect(migrations.n).toBe(original.n);
	expect(readFileSync(join(targetData, "files", "blob.bin"), "utf8")).toBe("payload bytes");
}, 60000);

test("restore refuses a non-empty database without FORCE and a corrupted backup", async () => {
	const backup = await run(["bash", "scripts/backup.sh", join(work, "out2")], {
		FOSSANTIR_PG: source.url,
		FOSSANTIR_DATA_DIR: sourceData,
	});
	const refused = await run(["bash", "scripts/restore.sh", backup.stdout], {
		FOSSANTIR_PG: target.url,
		FOSSANTIR_DATA_DIR: targetData,
	});
	expect(refused.code).toBe(1);
	expect(refused.stderr).toContain("FORCE=1");
	const forced = await run(["bash", "scripts/restore.sh", backup.stdout], {
		FOSSANTIR_PG: target.url,
		FOSSANTIR_DATA_DIR: targetData,
		FORCE: "1",
	});
	expect(forced.code).toBe(0);
	writeFileSync(join(backup.stdout, "data.tar.gz"), "corrupt");
	const corrupt = await run(["bash", "scripts/restore.sh", backup.stdout], {
		FOSSANTIR_PG: target.url,
		FOSSANTIR_DATA_DIR: targetData,
		FORCE: "1",
	});
	expect(corrupt.code).not.toBe(0);
}, 60000);
