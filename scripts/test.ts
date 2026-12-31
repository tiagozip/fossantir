import { SQL } from "bun";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "fs";
import { availableParallelism, tmpdir } from "os";
import { join } from "path";

const root = join(import.meta.dir, "..");
if (process.env.TEST_JUNIT_DIR) mkdirSync(process.env.TEST_JUNIT_DIR, { recursive: true });
const testDir = join(root, "server", "test");
const filters = process.argv.slice(2);
const prefix = `ft${Date.now().toString(36)}_`;
process.env.TEST_DB_PREFIX = prefix;
const jobs = Number(process.env.TEST_JOBS ?? Math.max(2, Math.floor(availableParallelism() / 2)));
const timeoutMs = Number(process.env.TEST_FILE_TIMEOUT_MS ?? 900_000);
const retries = Number(process.env.TEST_RETRIES ?? 0);

const walk = (dir: string): string[] =>
	readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) return walk(full);
		return entry.name.endsWith(".test.ts") ? [full] : [];
	});

const serviceTests = walk(join(root, "server", "services"));
const files = [...walk(testDir), ...serviceTests]
	.filter((file) => !filters.length || filters.some((filter) => file.includes(filter)))
	.sort();

type Result = {
	file: string;
	code: number;
	pass: number;
	fail: number;
	seconds: number;
	output: string;
};

const count = (output: string, label: string) =>
	Number(output.match(new RegExp(`^\\s*(\\d+) ${label}$`, "m"))?.[1] ?? 0);

let fileIndex = 0;
const dropDatabases = async (prefix: string) => {
	const base =
		process.env.FOSSANTIR_PG_BASE ??
		process.env.FOSSANTIR_PG ??
		"postgres://fossantir:fossantir@127.0.0.1:5433/fossantir_test";
	const admin = new SQL(base.replace(/\/[^/]*$/, "/postgres"), { max: 1 });
	const names = (await admin`select datname from pg_database where starts_with(datname, ${prefix})`) as Array<{ datname: string }>;
	for (const { datname } of names)
		await admin.unsafe(`drop database if exists "${datname}" with (force)`).catch(() => undefined);
	await admin.close();
};

const runOnce = async (file: string): Promise<Result> => {
	const filePrefix = `${prefix}${(fileIndex++).toString(36)}_`;
	const started = performance.now();
	const dataDir = mkdtempSync(join(tmpdir(), "fossantir-test-"));
	const proc = Bun.spawn(["bun", "test", ...(process.env.FOSSANTIR_OP_TRACE ? ["--preload", join(root, "scripts/operations/trace-preload.ts")] : []), ...(process.env.TEST_JUNIT_DIR ? ["--reporter=junit", `--reporter-outfile=${join(process.env.TEST_JUNIT_DIR, `${file.slice(root.length + 1).replaceAll("/", "__")}.xml`)}`] : []), "--timeout", process.env.TEST_TIMEOUT_MS ?? "60000", file], {
		cwd: root,
		env: {
			...process.env,
			FOSSANTIR_DEMO_DATA: process.env.FOSSANTIR_DEMO_DATA ?? "1",
			FOSSANTIR_DATA_DIR: dataDir,
			TEST_DB_PREFIX: filePrefix,
		},
		stdout: "pipe",
		stderr: "pipe",
	});
	const timer = setTimeout(() => proc.kill(), timeoutMs);
	const [stdout, stderr] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
	]);
	const code = await proc.exited;
	clearTimeout(timer);
	rmSync(dataDir, { recursive: true, force: true });
	await dropDatabases(filePrefix).catch(() => undefined);
	const output = `${stdout}\n${stderr}`;
	return {
		file,
		code,
		pass: count(output, "pass"),
		fail: count(output, "fail"),
		seconds: (performance.now() - started) / 1000,
		output,
	};
};

const run = async (file: string) => {
	let result = await runOnce(file);
	for (let attempt = 0; attempt < retries && result.code !== 0; attempt++)
		result = await runOnce(file);
	return result;
};

const browserJobs = Math.max(1, Math.min(jobs, Number(process.env.TEST_BROWSER_JOBS ?? 4)));
const drivesBrowser = (file: string) => /from "playwright(-core)?"|import\((["'])playwright|PLAYWRIGHT_(PATH|MODULE)|chromium\.launch/.test(readFileSync(file, "utf8"));
const browserFiles = files.filter(drivesBrowser);
const plainFiles = files.filter((file) => !browserFiles.includes(file));
let browsersRunning = 0;
const waiting: (() => void)[] = [];
const wake = () => {
	for (const resolve of waiting.splice(0)) resolve();
};
const take = async (): Promise<{ file: string; browser: boolean } | undefined> => {
	for (;;) {
		if (browserFiles.length && browsersRunning < browserJobs) {
			browsersRunning++;
			return { file: browserFiles.shift() as string, browser: true };
		}
		if (plainFiles.length) return { file: plainFiles.shift() as string, browser: false };
		if (!browserFiles.length) return undefined;
		await new Promise<void>((resolve) => waiting.push(resolve));
	}
};
const results: Result[] = [];
const worker = async () => {
	for (let next = await take(); next; next = await take()) {
		const { file, browser } = next;
		const result = await run(file).finally(() => {
			if (!browser) return;
			browsersRunning--;
			wake();
		});
		results.push(result);
		const name = file.slice(root.length + 1);
		console.log(
			`${result.code === 0 ? "ok  " : "FAIL"} ${name} ${result.pass} pass ${result.fail} fail ${result.seconds.toFixed(1)}s`,
		);
	}
};

await Promise.all(Array.from({ length: jobs }, worker));

const sweep = () => dropDatabases(prefix);
await sweep();

const failed = results.filter((result) => result.code !== 0);
for (const result of failed)
	console.log(`\n===== ${result.file.slice(root.length + 1)}\n${result.output.split("\n").filter((line) => !line.startsWith("[db]")).slice(-60).join("\n")}`);
const pass = results.reduce((sum, result) => sum + result.pass, 0);
const fail = results.reduce((sum, result) => sum + result.fail, 0);
console.log(
	`\n${files.length} files, ${pass} pass, ${fail} fail, ${failed.length} files failing`,
);
if (process.env.TEST_REPORT)
	await Bun.write(
		process.env.TEST_REPORT,
		JSON.stringify(
			results.map(({ output, ...rest }) => ({ ...rest, tail: output.slice(-4000) })),
			null,
			1,
		),
	);
process.exit(failed.length ? 1 : 0);
