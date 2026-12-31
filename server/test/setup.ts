import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQL } from "bun";
import "./build-cache";

const cachePreload = `--preload=${join(import.meta.dir, "build-cache.ts")}`;
if (!(process.env.BUN_OPTIONS ?? "").includes(cachePreload)) process.env.BUN_OPTIONS = [process.env.BUN_OPTIONS, cachePreload].filter(Boolean).join(" ");

const base =
	process.env.FOSSANTIR_PG_BASE ??
	process.env.FOSSANTIR_PG ??
	"postgres://fossantir:fossantir@127.0.0.1:5433/fossantir_test";
const database = `${process.env.TEST_DB_PREFIX ?? ""}fossantir_t_${process.pid}_${Date.now().toString(36)}`;
const adminUrl = base.replace(/\/[^/]*$/, "/postgres");

process.env.FOSSANTIR_DEMO_DATA ??= "1";
process.env.FOSSANTIR_PG_BASE = base;
process.env.FOSSANTIR_PG = base.replace(/\/[^/]*$/, `/${database}`);
process.env.FOSSANTIR_DATA_DIR ??= mkdtempSync(
	join(tmpdir(), "fossantir-test-"),
);

const stateDir = mkdtempSync(join(tmpdir(), "fossantir-state-"));
process.env.FOSSANTIR_SQL_STUDIO_DB ??= join(stateDir, "sql-studio.sqlite");
process.env.FOSSANTIR_VERTEX_DB ??= join(stateDir, "vertex.sqlite");
process.env.FOSSANTIR_SQLITE_DIR ??= join(stateDir, "sqlite");
process.env.FOSSANTIR_CODE_ENV_DIR ??= join(stateDir, "code-env");

const transient = new Set(["53300", "57P03", "ECONNREFUSED", "ECONNRESET"]);
const createDatabase = async () => {
	for (let attempt = 0; ; attempt++) {
		const admin = new SQL(adminUrl, { max: 1 });
		try {
			await admin.unsafe(`create database ${database}`);
			return;
		} catch (error) {
			const code = String((error as { code?: string; errno?: string }).errno ?? (error as { code?: string }).code ?? "");
			if (!transient.has(code) || attempt >= 5) throw error;
			await Bun.sleep(2000 * (attempt + 1));
		} finally {
			await admin.close().catch(() => undefined);
		}
	}
};

try {
	await createDatabase();
} catch (error) {
	console.warn(`test setup: could not create ${database}, tests that need postgres will fail: ${(error as Error).message}`);
}

process.on("exit", () => {
	if (process.env.TEST_DB_PREFIX) return;
	Bun.spawnSync(
		[
			"psql",
			adminUrl,
			"-qc",
			`drop database if exists ${database} with (force)`,
		],
		{ stdout: "ignore", stderr: "ignore" },
	);
});

const entry = Bun.main;
if (/\.test\.tsx?$/.test(entry)) {
	const { setDefaultTimeout } = await import("bun:test");
	setDefaultTimeout(Number(process.env.TEST_DEFAULT_TIMEOUT_MS ?? 240_000));
}
if (/\.test\.tsx?$/.test(entry) && /from "playwright(-core)?"|import\(["']playwright|PLAYWRIGHT_(PATH|MODULE)|chromium\.launch/.test(await Bun.file(entry).text().catch(() => ""))) {
	const { setDefaultTimeout } = await import("bun:test");
	setDefaultTimeout(Number(process.env.TEST_BROWSER_TIMEOUT_MS ?? 240_000));
	const actionTimeout = Number(process.env.TEST_BROWSER_ACTION_MS ?? 120_000);
	const widen = (target: Record<string, unknown>, names: string[]) => {
		for (const name of names) {
			const original = target[name] as (this: unknown, options: { timeout?: number }) => number;
			target[name] = function (this: unknown, options: { timeout?: number }) {
				const value = original.call(this, options);
				return value === 30_000 && typeof options.timeout !== "number" ? actionTimeout : value;
			};
		}
	};
	const library = join(import.meta.dir, "../../node_modules/playwright-core/lib");
	for (const side of ["client", "server"]) {
		const { TimeoutSettings } = require(join(library, side, "timeoutSettings.js")) as { TimeoutSettings: { prototype: Record<string, unknown> } & Record<string, unknown> };
		widen(TimeoutSettings.prototype, ["timeout", "navigationTimeout"]);
		if (side === "server") widen(TimeoutSettings, ["timeout"]);
	}
}
