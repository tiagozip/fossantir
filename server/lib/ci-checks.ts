import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, normalize } from "node:path";
import { sandboxAvailable, sandboxed, sandboxEnv } from "./sandbox";

export type JobType = "Checks" | "Build" | "Test";
export type StepStatus = "SUCCESS" | "FAILED";
export type Issue = { path: string; line: number | null; message: string };
export type StepResult = {
	name: string;
	stepStatus: StepStatus;
	log: string;
	issues: Issue[];
};
export type CheckConfig = {
	test: string | null;
	testTimeoutMs: number;
	maxFileBytes: number;
};

export const CONFIG_PATH = ".fossantir-ci.yml";
const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_TIMEOUT_MS = 300_000;
const DEFAULT_MAX_FILE_BYTES = 1_048_576;
const COMPILE_TIMEOUT_MS = 30_000;

type Files = Map<string, string>;

const safePath = (path: string) => {
	const clean = normalize(path);
	return !clean.startsWith("..") && !clean.startsWith("/") && !clean.includes("\0");
};

const spawnCapture = async (
	cmd: string[],
	cwd: string,
	timeoutMs: number,
	signal?: AbortSignal,
) => {
	if (!sandboxAvailable())
		return { code: 126, output: "ci checks require bubblewrap on this host", timedOut: false };
	const spawned = Bun.spawn(sandboxed(cmd, { workdir: cwd }), {
		cwd,
		stdout: "pipe",
		stderr: "pipe",
		stdin: "ignore",
		detached: true,
		env: sandboxEnv({ CI: "true" }),
	});
	let timedOut = false;
	const kill = () => {
		try {
			process.kill(-spawned.pid, "SIGKILL");
		} catch {
			spawned.kill("SIGKILL");
		}
	};
	const timer = setTimeout(() => {
		timedOut = true;
		kill();
	}, timeoutMs);
	signal?.addEventListener("abort", kill, { once: true });
	if (signal?.aborted) kill();
	const [stdout, stderr, code] = await Promise.all([
		new Response(spawned.stdout).text(),
		new Response(spawned.stderr).text(),
		spawned.exited,
	]).finally(() => {
		clearTimeout(timer);
		signal?.removeEventListener("abort", kill);
	});
	return { code, output: `${stdout}${stderr}`.trimEnd(), timedOut };
};

export const parseConfig = (files: Files): CheckConfig => {
	const config: CheckConfig = {
		test: null,
		testTimeoutMs: DEFAULT_TIMEOUT_MS,
		maxFileBytes: DEFAULT_MAX_FILE_BYTES,
	};
	const raw = files.get(CONFIG_PATH);
	if (!raw) return config;
	let parsed: unknown;
	try {
		parsed = Bun.YAML.parse(raw);
	} catch {
		return config;
	}
	if (!parsed || typeof parsed !== "object") return config;
	const { test, maxFileBytes } = parsed as Record<string, unknown>;
	if (typeof test === "string" && test.trim()) config.test = test.trim();
	if (test && typeof test === "object") {
		const { command, timeout } = test as Record<string, unknown>;
		if (typeof command === "string" && command.trim()) config.test = command.trim();
		if (typeof timeout === "number" && timeout > 0)
			config.testTimeoutMs = Math.min(timeout * 1000, MAX_TIMEOUT_MS);
	}
	if (typeof maxFileBytes === "number" && maxFileBytes > 0)
		config.maxFileBytes = maxFileBytes;
	return config;
};

const stepOf = (name: string, issues: Issue[], okLog: string): StepResult => {
	const lines = issues.map(
		(issue) =>
			`${issue.path}${issue.line === null ? "" : `:${issue.line}`}: ${issue.message}`,
	);
	return {
		name,
		stepStatus: issues.length > 0 ? "FAILED" : "SUCCESS",
		log: lines.length > 0 ? lines.join("\n") : okLog,
		issues,
	};
};

const scratchWith = async (files: Files) => {
	const dir = await mkdtemp(join(tmpdir(), "fossantir-ci-"));
	for (const [path, content] of files) {
		if (!safePath(path)) continue;
		const target = join(dir, path);
		await mkdir(dirname(target), { recursive: true });
		await writeFile(target, content);
	}
	return dir;
};

const escapeRegExp = (value: string) =>
	value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const pythonSyntax = async (
	files: Files,
	signal?: AbortSignal,
): Promise<StepResult> => {
	const targets = [...files.keys()]
		.filter((path) => path.endsWith(".py") && safePath(path))
		.sort();
	if (targets.length === 0) return stepOf("python-syntax", [], "no python files");
	const dir = await scratchWith(
		new Map(targets.map((path) => [path, files.get(path) ?? ""])),
	);
	try {
		const { code, output, timedOut } = await spawnCapture(
			["python3", "-m", "py_compile", ...targets],
			dir,
			COMPILE_TIMEOUT_MS,
			signal,
		);
		const issues: Issue[] = [];
		if (timedOut)
			issues.push({ path: ".", line: null, message: "python syntax check timed out" });
		else if (code !== 0) {
			const failed = targets.filter((path) => output.includes(`"${path}"`));
			for (const path of failed.length > 0 ? failed : [targets[0]]) {
				const hit = new RegExp(
					`File "${escapeRegExp(path)}", line (\\d+)`,
				).exec(output);
				issues.push({
					path,
					line: hit ? Number(hit[1]) : null,
					message: "python syntax error",
				});
			}
		}
		const step = stepOf(
			"python-syntax",
			issues,
			`${targets.length} python files compiled`,
		);
		if (issues.length > 0 && output) step.log = `${step.log}\n${output}`;
		return step;
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
};

const jsonValidity = (files: Files): StepResult => {
	const issues: Issue[] = [];
	let checked = 0;
	for (const [path, content] of files) {
		if (!path.endsWith(".json")) continue;
		checked++;
		try {
			JSON.parse(content);
		} catch (error) {
			issues.push({
				path,
				line: null,
				message: `invalid json: ${(error as Error).message}`,
			});
		}
	}
	return stepOf("json-validity", issues, `${checked} json files valid`);
};

const yamlValidity = (files: Files): StepResult => {
	const issues: Issue[] = [];
	let checked = 0;
	for (const [path, content] of files) {
		if (!/\.ya?ml$/.test(path)) continue;
		checked++;
		try {
			Bun.YAML.parse(content);
		} catch (error) {
			issues.push({
				path,
				line: null,
				message: `invalid yaml: ${(error as Error).message}`,
			});
		}
	}
	return stepOf("yaml-validity", issues, `${checked} yaml files valid`);
};

const lint = (files: Files, config: CheckConfig): StepResult => {
	const issues: Issue[] = [];
	for (const [path, content] of [...files].sort(([a], [b]) =>
		a.localeCompare(b),
	)) {
		const bytes = Buffer.byteLength(content);
		if (bytes > config.maxFileBytes)
			issues.push({
				path,
				line: null,
				message: `file is ${bytes} bytes, limit is ${config.maxFileBytes}`,
			});
		if (content.includes("\0")) continue;
		const lines = content.split("\n");
		for (let i = 0; i < lines.length; i++) {
			if (/[ \t]+\r?$/.test(lines[i]))
				issues.push({ path, line: i + 1, message: "trailing whitespace" });
		}
	}
	return stepOf("lint", issues, "no lint findings");
};

const testCommand = async (
	files: Files,
	config: CheckConfig,
	signal?: AbortSignal,
): Promise<StepResult> => {
	if (!config.test)
		return stepOf("test", [], `no test command configured in ${CONFIG_PATH}`);
	const dir = await scratchWith(files);
	try {
		const argv = ["sh", "-c", config.test];
		if (!sandboxAvailable())
			return stepOf(
				"test",
				[
					{
						path: CONFIG_PATH,
						line: null,
						message: "test commands need bubblewrap (bwrap) to run isolated",
					},
				],
				"",
			);
		const { code, output, timedOut } = await spawnCapture(
			argv,
			dir,
			config.testTimeoutMs,
			signal,
		);
		const issues: Issue[] = [];
		if (timedOut)
			issues.push({
				path: CONFIG_PATH,
				line: null,
				message: `test command timed out after ${config.testTimeoutMs / 1000}s`,
			});
		else if (code !== 0)
			issues.push({
				path: CONFIG_PATH,
				line: null,
				message: `test command exited with code ${code}`,
			});
		const step = stepOf("test", issues, "");
		step.log = [`$ ${config.test}`, output, issues.length > 0 ? step.log : ""]
			.filter(Boolean)
			.join("\n");
		return step;
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
};

export const runChecks = async (
	files: Files,
	type: JobType,
	signal?: AbortSignal,
) => {
	const config = parseConfig(files);
	const steps =
		type === "Test"
			? [await testCommand(files, config, signal)]
			: type === "Build"
				? [await pythonSyntax(files, signal), jsonValidity(files), yamlValidity(files)]
				: [
						await pythonSyntax(files, signal),
						jsonValidity(files),
						yamlValidity(files),
						lint(files, config),
					];
	const status: StepStatus = steps.some((step) => step.stepStatus === "FAILED")
		? "FAILED"
		: "SUCCESS";
	return { status, steps };
};

export const normalizeType = (value: unknown): JobType | null => {
	if (typeof value !== "string") return null;
	const lower = value.toLowerCase();
	if (lower.includes("test")) return "Test";
	if (lower.includes("build")) return "Build";
	if (lower.includes("check")) return "Checks";
	return null;
};
