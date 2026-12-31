import { existsSync } from "node:fs";
import { join } from "node:path";
import { coerceOutput, type FunctionFailure, type FunctionLog, type FunctionRunRequest, type FunctionRunResult, validateInputs } from "./function-runtime";

const OUTPUT_LIMIT = 8 * 1024 * 1024;

const STARTED = "\0started\n";

const readCapped = async (stream: ReadableStream<Uint8Array>, onOverflow: () => void, onChunk?: (chunk: Uint8Array) => void) => {
	const chunks: Uint8Array[] = [];
	let size = 0;
	for await (const chunk of stream) {
		onChunk?.(chunk);
		if (size + chunk.byteLength > OUTPUT_LIMIT) {
			onOverflow();
			break;
		}
		size += chunk.byteLength;
		chunks.push(chunk);
	}
	return Buffer.concat(chunks).toString("utf8");
};

export const runPythonFunction = async (request: FunctionRunRequest): Promise<FunctionRunResult> => {
	const started = performance.now();
	const finish = (result: { ok: true; value: unknown; logs: FunctionLog[] } | { ok: false; error: FunctionFailure; logs: FunctionLog[] }) => ({ ...result, durationMs: Math.round(performance.now() - started) }) as FunctionRunResult;
	const fail = (type: "runtime" | "timeout" | "invalidInputs", message: string, invalidInputs?: string[]) => finish({ ok: false, error: { type, message, invalidInputs }, logs: [] });
	const checked = validateInputs(request.signature, request.input);
	if (checked.invalid.length) return fail("invalidInputs", checked.problems.join("; "), checked.invalid);
	const sandbox = Bun.which("bwrap");
	if (!sandbox || !existsSync("/usr/bin/python3")) return fail("runtime", "Python functions require python3 and bubblewrap on Linux");
	const timeoutMs = Math.max(1, Math.min(request.timeoutMs ?? 5000, 60000));
	const command = [sandbox, "--unshare-all", "--die-with-parent", "--new-session", "--cap-drop", "ALL", "--ro-bind", "/usr", "/usr"];
	for (const path of ["/lib", "/lib64"]) if (existsSync(path)) command.push("--ro-bind", path, path);
	command.push("--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--chdir", "/tmp", "--ro-bind", join(import.meta.dir, "python-function-runner.py"), "/runner.py", "--", "/usr/bin/python3", "-I", "/runner.py");
	try {
		const process = Bun.spawn(command, { stdin: "pipe", stdout: "pipe", stderr: "pipe", env: { PATH: "/usr/bin:/bin", LANG: "C.UTF-8" } });
		process.stdin.write(JSON.stringify({ source: request.source, entry: request.entry, arguments: request.signature.inputs.map((input) => checked.values[input.name]), memoryLimitMb: Math.max(32, Math.min(request.memoryLimitMb ?? 256, 1024)) }));
		process.stdin.end();
		let timedOut = false;
		let overflowed = false;
		const overflow = () => { overflowed = true; process.kill(9); };
		const expire = () => { timedOut = true; process.kill(9); };
		let timer = setTimeout(expire, Math.max(timeoutMs, 60_000));
		let started = false;
		const watchStart = (chunk: Uint8Array) => {
			if (started || !Buffer.from(chunk).includes(STARTED)) return;
			started = true;
			clearTimeout(timer);
			timer = setTimeout(expire, timeoutMs);
		};
		try {
			const [stdout, rawStderr, code] = await Promise.all([readCapped(process.stdout, overflow), readCapped(process.stderr, overflow, watchStart), process.exited]);
			const stderr = rawStderr.replace(STARTED, "");
			if (overflowed) return fail("runtime", `Python function output exceeded ${OUTPUT_LIMIT} bytes`);
			if (timedOut) return fail("timeout", `function exceeded the ${timeoutMs}ms time limit`);
			if (code !== 0) return fail("runtime", `Python function exited with ${code}: ${stderr.slice(-1000)}`);
			const result = JSON.parse(stdout) as FunctionRunResult;
			if (!result.ok) return finish(result);
			const verdict = coerceOutput(request.signature.output, result.value);
			if ("problem" in verdict) return finish({ ok: false, error: { type: "invalidOutput", message: `return value: ${verdict.problem}` }, logs: result.logs });
			return finish({ ok: true, value: verdict.value, logs: result.logs });
		} finally { clearTimeout(timer); }
	} catch (error) { return fail("runtime", String(error)); }
};
