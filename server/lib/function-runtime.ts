import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type CurrentUser, currentUser, userContext } from "./current-user";

export type FunctionLanguage = "typescript" | "javascript" | "python";

export type FunctionInput = {
	name: string;
	required?: boolean;
	dataType?: unknown;
};

export type FunctionSignature = {
	inputs: FunctionInput[];
	output?: unknown;
};

export type FunctionLog = { level: string; message: string; time: number };

export type FunctionFailure = {
	type:
		| "invalidInputs"
		| "invalidOutput"
		| "compile"
		| "timeout"
		| "memoryLimit"
		| "runtime";
	message: string;
	name?: string;
	stacktrace?: string;
	invalidInputs?: string[];
};

export type FunctionRunResult =
	| { ok: true; value: unknown; logs: FunctionLog[]; durationMs: number }
	| { ok: false; error: FunctionFailure; logs: FunctionLog[]; durationMs: number };

export type FunctionRunRequest = {
	source: string;
	language?: FunctionLanguage;
	entry?: string;
	signature: FunctionSignature;
	input: Record<string, unknown>;
	timeoutMs?: number;
	memoryLimitMb?: number;
	maxRpcCalls?: number;
};

type Verdict<T> = { value: T } | { problem: string };

const dataTypeKind = (dataType: unknown) => {
	if (!dataType || typeof dataType !== "object") return undefined;
	const { type } = dataType as { type?: unknown };
	return typeof type === "string" ? type : undefined;
};

const dataTypeBody = (dataType: unknown, key: string) =>
	(dataType as Record<string, any>)?.[key];

const elementType = (dataType: unknown) => {
	const kind = dataTypeKind(dataType);
	const body = dataTypeBody(dataType, kind ?? "");
	return (
		body?.elementsType ??
		body?.elementType ??
		body?.valueType ??
		body?.type ??
		undefined
	);
};

const coerce = (
	dataType: unknown,
	value: unknown,
	strict: boolean,
): Verdict<unknown> => {
	const kind = dataTypeKind(dataType);
	if (!kind) return { value };
	switch (kind) {
		case "double":
		case "float": {
			if (typeof value === "number" && Number.isFinite(value))
				return { value };
			if (
				!strict &&
				typeof value === "string" &&
				value.trim() !== "" &&
				Number.isFinite(Number(value))
			)
				return { value: Number(value) };
			return { problem: "expected a finite number" };
		}
		case "integer":
		case "long":
		case "short":
		case "byte": {
			if (typeof value === "number" && Number.isInteger(value))
				return { value };
			if (
				!strict &&
				typeof value === "string" &&
				/^-?\d+$/.test(value.trim())
			)
				return { value: Number(value) };
			return { problem: "expected an integer" };
		}
		case "string":
		case "date":
		case "timestamp": {
			if (typeof value === "string") return { value };
			if (
				!strict &&
				(typeof value === "number" || typeof value === "boolean")
			)
				return { value: String(value) };
			return { problem: "expected a string" };
		}
		case "boolean": {
			if (typeof value === "boolean") return { value };
			if (!strict && (value === "true" || value === "false"))
				return { value: value === "true" };
			return { problem: "expected a boolean" };
		}
		case "optional": {
			if (value === null || value === undefined) return { value: null };
			return coerce(elementType(dataType), value, strict);
		}
		case "list":
		case "set": {
			if (!Array.isArray(value)) return { problem: "expected a list" };
			const inner = elementType(dataType);
			const out: unknown[] = [];
			for (const [index, item] of value.entries()) {
				const verdict = coerce(inner, item, strict);
				if ("problem" in verdict)
					return { problem: `item ${index}: ${verdict.problem}` };
				out.push(verdict.value);
			}
			return { value: out };
		}
		case "map":
		case "struct":
		case "object":
		case "objectSet": {
			if (value && typeof value === "object" && !Array.isArray(value))
				return { value };
			return { problem: "expected an object" };
		}
		default:
			return { value };
	}
};

export const validateInputs = (
	signature: FunctionSignature,
	input: Record<string, unknown>,
) => {
	const values: Record<string, unknown> = {};
	const invalid: string[] = [];
	const problems: string[] = [];
	for (const param of signature.inputs) {
		const provided = input[param.name];
		if (provided === undefined || provided === null) {
			if (param.required !== false && dataTypeKind(param.dataType) !== "optional") {
				invalid.push(param.name);
				problems.push(`${param.name}: missing`);
				continue;
			}
			values[param.name] = null;
			continue;
		}
		const verdict = coerce(param.dataType, provided, true);
		if ("problem" in verdict) {
			invalid.push(param.name);
			problems.push(`${param.name}: ${verdict.problem}`);
			continue;
		}
		values[param.name] = verdict.value;
	}
	return { values, invalid, problems };
};

export const coerceOutput = (dataType: unknown, value: unknown) =>
	coerce(dataType, value === undefined ? null : value, false);

const sandboxSource = `(function (host) {
	"use strict";
	const stringify = JSON.stringify;
	const parse = JSON.parse;
	const StringCtor = String;
	const ErrorCtor = Error;
	const PromiseCtor = Promise;
	const NumberCtor = Number;
	const DateNow = Date.now;
	const call = (method, payload) =>
		new PromiseCtor((resolve, reject) => {
			const refuse = (message) => reject(new ErrorCtor(StringCtor(message)));
			try {
				host.rpc(
					method,
					payload,
					(value) => {
						try {
							resolve(parse(value));
						} catch {
							refuse("bad ctx reply");
						}
					},
					refuse,
				);
			} catch {
				refuse("ctx call failed");
			}
		});
	const format = (value) => {
		if (typeof value === "string") return value;
		if (value instanceof ErrorCtor) return StringCtor(value.stack ?? value.message);
		try {
			return stringify(value) ?? StringCtor(value);
		} catch {
			return "[unprintable]";
		}
	};
	let logCount = 0;
	const logger = (level) => (...parts) => {
		if (logCount++ >= 500) return;
		try {
			host.log(level, StringCtor(parts.map(format).join(" ")).slice(0, 4000), NumberCtor(DateNow()));
		} catch {}
	};
	const consoleShim = Object.freeze({
		log: logger("info"),
		info: logger("info"),
		debug: logger("debug"),
		warn: logger("warn"),
		error: logger("error"),
	});
	const ctx = Object.freeze({
		objects: Object.freeze({
			page: (objectSet, options) => call("page", stringify([objectSet, options ?? {}])),
			load: (rids) => call("load", stringify([rids])),
		}),
		log: consoleShim.log,
	});
	const describe = (error) => {
		try {
			return stringify({
				name: StringCtor(error?.name ?? "Error"),
				message: StringCtor(error?.message ?? error),
				stacktrace: StringCtor(error?.stack ?? ""),
			});
		} catch {
			return stringify({ name: "Error", message: "function failed", stacktrace: "" });
		}
	};
	for (const name of ["ShadowRealm", "WebAssembly", "SharedArrayBuffer", "Atomics", "FinalizationRegistry", "WeakRef"]) {
		try {
			delete globalThis[name];
		} catch {}
	}
	globalThis.console = consoleShim;
	globalThis.fetch = () => {
		throw new ErrorCtor("network access is disabled in functions");
	};
	return (load, entry, params, values, done, fail) => {
		const finish = (callback, text) => {
			try {
				callback(text);
			} catch {}
		};
		(async () => {
			const exports = await load();
			const fn = exports[entry];
			if (typeof fn !== "function") {
				const error = new ErrorCtor("entry " + entry + " is not an exported function");
				error.name = "EntryNotFound";
				throw error;
			}
			const parsed = parse(values);
			try {
				host.started();
			} catch {}
			const value = await fn(...parse(params).map((name) => parsed[name]), ctx);
			return stringify(value === undefined ? null : value, (_key, item) => typeof item === "bigint" ? NumberCtor(item) : item) ?? "null";
		})().then(
			(text) => finish(done, StringCtor(text)),
			(error) => finish(fail, describe(error)),
		);
	};
})`;

const sandboxModule = (js: string, entry: string, params: string[]) => `
import { createContext, runInContext, SourceTextModule } from "node:vm";
const context = createContext(Object.create(null));
const boot = runInContext(${JSON.stringify(sandboxSource)}, context);
const load = async () => {
	const module = new SourceTextModule(${JSON.stringify(js)}, { context });
	await module.link(() => { throw new Error("imports are not available in functions"); });
	await module.evaluate();
	return module.namespace;
};
const toText = (value) => JSON.stringify(value, (_key, item) => typeof item === "bigint" ? Number(item) : item) ?? "null";
export default (...args) => {
	const ctx = args.pop();
	const params = ${JSON.stringify(params)};
	const values = Object.fromEntries(params.map((name, index) => [name, args[index]]));
	const host = {
		rpc: (method, payload, ok, refuse) => {
			const args = JSON.parse(payload);
			if (method !== "page" && method !== "load") return refuse("ctx call not permitted");
			ctx.objects[method](...args).then((value) => ok(toText(value))).catch((error) => refuse(String(error?.message ?? error)));
		},
		log: (level, message) => console[level === "info" ? "log" : level](message),
		started: () => ctx.started(),
	};
	return new Promise((resolve, reject) => {
		boot(host)(load, ${JSON.stringify(entry)}, JSON.stringify(params), JSON.stringify(values),
			(text) => resolve(JSON.parse(text)),
			(text) => {
				const { name, message, stacktrace } = JSON.parse(text);
				const error = new Error(message);
				error.name = name;
				if (stacktrace) error.stack = stacktrace;
				reject(error);
			},
		);
	});
};
`;

const transpilers = {
	typescript: new Bun.Transpiler({ loader: "ts" }),
	javascript: new Bun.Transpiler({ loader: "js" }),
};

const forbidden =
	/\b(?:import\s*\(|import\.meta|require\s*\(|process\.|Bun\.|globalThis\.(?:Bun|process))/;

const compile = (source: string, language: Exclude<FunctionLanguage, "python">) => {
	try {
		const transpiler = transpilers[language] ?? transpilers.typescript;
		const js = transpiler.transformSync(source);
		if (transpiler.scanImports(source).length > 0)
			return { problem: "imports are not available in functions" };
		if (forbidden.test(js))
			return { problem: "this function uses an API that is not available" };
		return { js };
	} catch (error) {
		return { problem: String((error as Error)?.message ?? error) };
	}
};

const exportedNames = (js: string) =>
	[
		...js.matchAll(/export\s+(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/g),
	].map((match) => match[1]);

const entryOf = (js: string, requested?: string) => {
	if (requested) return requested;
	if (/export\s+default\b/.test(js)) return "default";
	const names = exportedNames(js);
	return names.length === 1 ? names[0] : undefined;
};

const rpcHandlers: Record<string, (args: any[]) => Promise<unknown>> = {
	page: async ([objectSet, options]) => {
		const { pageObjectSet } = await import("../services/object-set-service");
		const size = Math.min(Math.max(Number(options?.pageSize) || 100, 1), 1000);
		const page = await pageObjectSet(
			objectSet,
			options?.sort ?? [],
			size,
			options?.pageToken ?? null,
		);
		return { objects: page.objects, nextPageToken: page.next, total: page.total };
	},
	load: async ([rids]) => {
		if (!Array.isArray(rids) || rids.length > 1000)
			throw new Error("load takes at most 1000 object rids");
		const { loadObjectRows } = await import("../services/object-set-service");
		return Object.fromEntries(await loadObjectRows(rids.map(String)));
	},
};

const sandboxDir = join(import.meta.dir, "function-sandbox");

const childPids = (pid: number) => {
	try {
		return readdirSync(`/proc/${pid}/task`).flatMap((tid) =>
			readFileSync(`/proc/${pid}/task/${tid}/children`, "utf8").trim().split(/\s+/).filter(Boolean).map(Number),
		);
	} catch {
		return [] as number[];
	}
};

const treeRssBytes = (pid: number): number => {
	const status = (() => {
		try {
			return readFileSync(`/proc/${pid}/status`, "utf8");
		} catch {
			return "";
		}
	})();
	const own = Number(/VmRSS:\s+(\d+)/.exec(status)?.[1] ?? 0) * 1024;
	return childPids(pid).reduce((sum, child) => sum + treeRssBytes(child), own);
};

type Sandbox = ReturnType<typeof spawnSandbox>;

const spawnSandbox = (command: string[]) => {
	const child = Bun.spawn(command, {
		stdin: "pipe",
		stdout: "pipe",
		stderr: "ignore",
		env: { PATH: "/usr/bin:/bin", LANG: "C.UTF-8", HOME: "/tmp" },
	});
	child.unref();
	return child;
};

let spare: { key: string; child: Sandbox } | undefined;

const takeSandbox = (command: string[]) => {
	const key = command.join("\0");
	const warm = spare?.key === key && spare.child.exitCode === null && !spare.child.signalCode ? spare.child : undefined;
	if (spare && !warm)
		try {
			spare.child.kill("SIGKILL");
		} catch {}
	spare = { key, child: spawnSandbox(command) };
	const child = warm ?? spawnSandbox(command);
	child.ref();
	return child;
};

const sandboxCommand = () => {
	const sandbox = Bun.which("bwrap");
	if (!sandbox) return undefined;
	const bun = process.execPath.startsWith("/usr/") ? process.execPath : "/sandbox-bun";
	const command = [sandbox, "--unshare-all", "--die-with-parent", "--new-session", "--cap-drop", "ALL", "--ro-bind", "/usr", "/usr"];
	for (const path of ["/lib", "/lib64"]) if (existsSync(path)) command.push("--ro-bind", path, path);
	if (bun === "/sandbox-bun") command.push("--ro-bind", process.execPath, bun);
	command.push("--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--chdir", "/tmp", "--ro-bind", sandboxDir, "/sandbox", "--", bun, "/sandbox/child.ts");
	return command;
};

export const runFunction = (request: FunctionRunRequest): Promise<FunctionRunResult> => {
	if (request.language === "python")
		return import("./python-function-runtime").then(({ runPythonFunction }) => runPythonFunction(request));
	const started = performance.now();
	const caller: CurrentUser = currentUser();
	return new Promise<FunctionRunResult>((resolve) => {
		const logs: FunctionLog[] = [];
		const finish = (result: Omit<FunctionRunResult, "logs" | "durationMs">) =>
			resolve({
				...result,
				logs,
				durationMs: Math.round(performance.now() - started),
			} as FunctionRunResult);
		const fail = (error: FunctionFailure) => finish({ ok: false, error });

		const checked = validateInputs(request.signature, request.input);
		if (checked.invalid.length)
			return fail({
				type: "invalidInputs",
				message: checked.problems.join("; "),
				invalidInputs: checked.invalid,
			});

		const compiled = compile(request.source, request.language === "javascript" ? "javascript" : "typescript");
		if ("problem" in compiled)
			return fail({ type: "compile", message: compiled.problem });
		const entry = entryOf(compiled.js, request.entry);
		if (!entry)
			return fail({
				type: "compile",
				message: "no entry point: export default or name the entry",
			});

		const params = request.signature.inputs.map((param) => param.name);
		const js = sandboxModule(compiled.js, entry, params);

		const timeoutMs = request.timeoutMs ?? 5000;
		const memoryLimitMb = request.memoryLimitMb ?? 256;
		const maxRpcCalls = request.maxRpcCalls ?? 200;
		const command = sandboxCommand();
		if (!command)
			return fail({
				type: "runtime",
				message: "JavaScript and TypeScript functions require bubblewrap on Linux",
			});
		const child = takeSandbox(command);
		const worker = {
			postMessage: (message: unknown) => {
				try {
					child.stdin.write(`${JSON.stringify(message)}\n`);
					child.stdin.flush();
				} catch {}
			},
		};
		let rssFloor = 0;
		let settled = false;
		let rpcCalls = 0;

		const stop = () => {
			settled = true;
			clearTimeout(timer);
			clearInterval(watcher);
			try {
				child.kill("SIGKILL");
			} catch {}
		};
		const expire = () => {
			if (settled) return;
			stop();
			fail({
				type: "timeout",
				message: `function exceeded the ${timeoutMs}ms time limit`,
			});
		};
		let timer = setTimeout(expire, Math.max(timeoutMs, 60_000));
		let deadline = 0;
		let remaining = timeoutMs;
		let inflight = 0;
		const arm = (ms: number) => {
			clearTimeout(timer);
			deadline = performance.now() + ms;
			timer = setTimeout(expire, ms);
		};
		const pause = () => {
			if (inflight++ || !deadline) return;
			remaining = Math.max(deadline - performance.now(), 1);
			clearTimeout(timer);
		};
		const resume = () => {
			if (--inflight || !deadline || settled) return;
			arm(remaining);
		};
		const watcher = setInterval(() => {
			if (settled) return;
			if (!rssFloor) return;
			if (treeRssBytes(child.pid) - rssFloor <= memoryLimitMb * 1024 * 1024) return;
			stop();
			fail({
				type: "memoryLimit",
				message: `function exceeded the ${memoryLimitMb}MB memory limit`,
			});
		}, 20);

		const onMessage = async (message: any) => {
			if (settled || !message || typeof message !== "object") return;
			if (message.type === "ready") {
				rssFloor = treeRssBytes(child.pid) || 1;
				worker.postMessage({
					type: "run",
					js,
					entry: "default",
					params,
					values: checked.values,
				});
				return;
			}
			if (message.type === "started") {
				arm(timeoutMs);
				return;
			}
			if (message.type === "crashed") {
				stop();
				return fail({ type: "runtime", message: String(message.message || "worker crashed") });
			}
			if (message.type === "log") {
				logs.push({
					level: message.level,
					message: message.message,
					time: message.time,
				});
				return;
			}
			if (message.type === "rpc") {
				const handler = Object.hasOwn(rpcHandlers, String(message.method)) ? rpcHandlers[message.method] : undefined;
				const reply = (payload: Record<string, unknown>) => {
					if (!settled) worker.postMessage({ type: "reply", id: message.id, ...payload });
				};
				if (!handler || !Array.isArray(message.args) || ++rpcCalls > maxRpcCalls)
					return reply({ error: "ctx call not permitted" });
				pause();
				try {
					reply({ value: await userContext.run(caller, () => handler(message.args)) });
				} catch (error) {
					reply({ error: String((error as Error)?.message ?? error) });
				} finally {
					resume();
				}
				return;
			}
			if (message.type === "failed") {
				stop();
				return fail({
					type: "runtime",
					name: String(message.error?.name ?? "Error"),
					message: String(message.error?.message ?? ""),
					stacktrace: String(message.error?.stacktrace ?? ""),
				});
			}
			if (message.type === "done") {
				stop();
				const verdict = coerceOutput(request.signature.output, message.value);
				if ("problem" in verdict)
					return fail({
						type: "invalidOutput",
						message: `return value: ${verdict.problem}`,
					});
				return finish({ ok: true, value: verdict.value });
			}
		};
		void (async () => {
			const decoder = new TextDecoder();
			let buffered = "";
			for await (const chunk of child.stdout as ReadableStream<Uint8Array>) {
				buffered += decoder.decode(chunk, { stream: true });
				if (buffered.length > 64 * 1024 * 1024) break;
				for (let index = buffered.indexOf("\n"); index >= 0; index = buffered.indexOf("\n")) {
					const line = buffered.slice(0, index);
					buffered = buffered.slice(index + 1);
					try {
						await onMessage(JSON.parse(line));
					} catch {}
				}
			}
			await child.exited;
			if (settled) return;
			stop();
			fail({ type: "runtime", message: `function sandbox exited with ${child.exitCode ?? child.signalCode}` });
		})();
	});
};
