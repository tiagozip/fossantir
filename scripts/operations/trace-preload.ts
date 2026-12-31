import { plugin } from "bun";
import { Database } from "bun:sqlite";
import { AsyncLocalStorage } from "node:async_hooks";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const OUT_DIR = process.env.FOSSANTIR_OP_TRACE;
if (!OUT_DIR) throw new Error("FOSSANTIR_OP_TRACE must name an output directory");
mkdirSync(OUT_DIR, { recursive: true });

const SERVICES_DIR = resolve(import.meta.dir, "../../server/services");
const SOURCE = process.env.FOSSANTIR_OP_TRACE_SOURCE ?? "test";

type Call = {
	id: number;
	method: string;
	path: string;
	status: number;
	state: Set<string>;
	reads: Set<number>;
	writes: Set<number>;
	compute: boolean;
};

const als = new AsyncLocalStorage<Call>();
const ids = new WeakMap<object, number>();
const firstCall = new Map<number, number>();
const callsTouching = new Map<number, Set<number>>();
const writtenBy = new Map<number, Set<number>>();
const shapes = new Map<number, Set<number>>();
const owners = new Map<number, string>();
const ownerOf = () => {
	const limit = Error.stackTraceLimit;
	Error.stackTraceLimit = 40;
	const frames = (new Error().stack ?? "").split("\n");
	Error.stackTraceLimit = limit;
	for (const frame of frames) {
		const m = frame.match(/\/server\/((?:lib|services|query|db)\/[^:)]+?)\.ts/);
		if (m) return m[1];
	}
	const fallback = frames.find((f) => f.includes("/foundry-oss/") && !f.includes("trace-preload"));
	return fallback?.match(/foundry-oss\/([^:)]+)/)?.[1] ?? `other:${frames.slice(1, 4).join("|").replace(/\s+/g, " ").slice(0, 160)}`;
};
const objectKeys = Object.keys;
const calls: Call[] = [];
let nextId = 1;
let nextCall = 1;
let busy = false;

const containerId = (target: object) => {
	let id = ids.get(target);
	if (id === undefined) {
		id = nextId++;
		ids.set(target, id);
	}
	return id;
};

const note = (target: object, write: boolean) => {
	if (busy) return;
	const call = als.getStore();
	if (!call) return;
	busy = true;
	try {
		const id = containerId(target);
		if (!firstCall.has(id)) {
			firstCall.set(id, call.id);
			owners.set(id, ownerOf());
		}
		let touching = callsTouching.get(id);
		if (!touching) {
			touching = new Set();
			callsTouching.set(id, touching);
		}
		touching.add(call.id);
		if (write) {
			call.writes.add(id);
			let by = writtenBy.get(id);
			if (!by) {
			by = new Set();
			writtenBy.set(id, by);
		}
			by.add(call.id);
		} else {
			call.reads.add(id);
			const size =
				target instanceof Map || target instanceof Set
					? target.size
					: Array.isArray(target)
						? target.length
						: objectKeys(target).length;
			let seen = shapes.get(id);
			if (!seen) {
			seen = new Set();
			shapes.set(id, seen);
		}
			if (seen.size < 4) seen.add(size);
		}
	} finally {
		busy = false;
	}
};

const touch = (kind: string) => {
	if (busy) return;
	als.getStore()?.state.add(kind);
};
(globalThis as Record<string, unknown>).__fossantirTouch = touch;

const patch = (proto: object, names: Array<string | symbol>, write: boolean) => {
	for (const name of names) {
		const original = Reflect.get(proto, name) as (...args: unknown[]) => unknown;
		if (typeof original !== "function") continue;
		Object.defineProperty(proto, name, {
			configurable: true,
			writable: true,
			value: function (this: object, ...args: unknown[]) {
				note(this, write);
				return Reflect.apply(original, this, args);
			},
		});
	}
};

patch(Map.prototype, ["set", "delete", "clear"], true);
patch(Map.prototype, ["get", "has", "values", "keys", "entries", Symbol.iterator], false);
patch(Set.prototype, ["add", "delete", "clear"], true);
patch(Set.prototype, ["has", "values", Symbol.iterator], false);
patch(Array.prototype, ["push", "pop", "shift", "unshift", "splice"], true);
patch(
	Array.prototype,
	["find", "findIndex", "filter", "some", "every", "includes", "indexOf", "at", "slice", "reduce", "map", "flatMap", "forEach", "join", Symbol.iterator],
	false,
);
for (const name of ["keys", "values", "entries"] as const) {
	const original = Object[name] as (o: object) => unknown;
	Object[name] = ((o: object) => {
		if (o && typeof o === "object") note(o, false);
		return original(o);
	}) as never;
}
patch(Database.prototype, ["query", "prepare", "run", "exec"], false);
for (const name of ["query", "prepare", "run", "exec"]) {
	const original = Reflect.get(Database.prototype, name) as (...args: unknown[]) => unknown;
	Object.defineProperty(Database.prototype, name, {
		configurable: true,
		writable: true,
		value: function (this: object, ...args: unknown[]) {
			touch("sqlite");
			return Reflect.apply(original, this, args);
		},
	});
}

const originalFetch = globalThis.fetch;
globalThis.fetch = Object.assign(
	(...args: Parameters<typeof fetch>) => {
		touch("net");
		return originalFetch(...args);
	},
	originalFetch,
);
const originalSpawn = Bun.spawn;
const originalSpawnSync = Bun.spawnSync;
try {
	Object.assign(Bun, {
		spawn: (...args: Parameters<typeof Bun.spawn>) => {
			touch("exec");
			return originalSpawn(...args);
		},
		spawnSync: (...args: Parameters<typeof Bun.spawnSync>) => {
			touch("exec");
			return originalSpawnSync(...args);
		},
	});
} catch {}
const OriginalWorker = globalThis.Worker;
globalThis.Worker = class extends OriginalWorker {
	constructor(...args: ConstructorParameters<typeof Worker>) {
		touch("exec");
		super(...args);
	}
};

const VOLATILE = [
	/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z?/g,
	/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
	/\b\d{10,13}\b/g,
	/\b[0-9a-f]{16,}\b/gi,
	/"(?:durationMs|elapsedMs|took|latencyMs)":\s*\d+/g,
];
const normalize = (text: string) => VOLATILE.reduce((s, re) => s.replace(re, "~"), text);

type Leaf = { path: Array<string | number>; value: string | number | boolean };
const leaves = (value: unknown, path: Array<string | number> = [], out: Leaf[] = []) => {
	if (out.length >= 6) return out;
	if (typeof value === "string" || typeof value === "number" || typeof value === "boolean")
		out.push({ path, value });
	else if (Array.isArray(value)) {
		for (const [i, v] of value.slice(0, 3).entries()) leaves(v, [...path, i], out);
	}
	else if (value && typeof value === "object")
		for (const [k, v] of Object.entries(value)) leaves(v, [...path, k], out);
	return out;
};
type Sample = { inputs: string[]; output: string };
const samples = new Map<string, Sample[]>();
const inputsOf = (url: URL, body: unknown) => [
	...leaves(body ?? {}).map((leaf) => String(leaf.value)),
	...[...url.searchParams.values()],
	...url.pathname.split("/").filter((part) => /\d|\./.test(part)),
];
const explainedByEcho = (a: Sample, b: Sample) => {
	let text = a.output;
	a.inputs.forEach((value, i) => {
		const other = b.inputs[i];
		if (other !== undefined && value !== other && value.length > 2) text = text.split(value).join(other);
	});
	return text === b.output;
};
const computes = (list: Sample[]) => {
	for (let i = 0; i < list.length; i++)
		for (let j = i + 1; j < list.length; j++) {
			const [a, b] = [list[i], list[j]];
			if (a.inputs.join("\u0000") === b.inputs.join("\u0000") || a.output === b.output) continue;
			if (!explainedByEcho(a, b)) return true;
		}
	return false;
};

const wrapped = new WeakSet<object>();
const wrap = (svc: { handle: Handle; prefix: string }) => {
	if (wrapped.has(svc)) return;
	wrapped.add(svc);
	const original = svc.handle;
	if (!Object.isExtensible(svc) || Object.isFrozen(svc)) return;
	svc.handle = (ctx: Ctx) => {
		if (als.getStore() || !ctx) return original.call(svc, ctx);
		let body: unknown;
		const tracedCtx: Ctx =
			typeof ctx.body === "function"
				? {
						...ctx,
						body: async () => {
							body = await ctx.body();
							return body;
						},
					}
				: ctx;
		const call: Call = {
			id: nextCall++,
			method: ctx.method,
			path: ctx.path,
			status: 0,
			state: new Set(),
			reads: new Set(),
			writes: new Set(),
			compute: false,
		};
		const record = (res: Response | undefined) => {
			if (!res) return res;
			call.status = res.status;
			calls.push(call);
			const key = `${call.method} ${call.path}`;
			const list = samples.get(key) ?? [];
			if (res.status < 400 && list.length < 6 && (res.headers.get("content-type") ?? "").includes("json")) {
				samples.set(key, list);
				const url = ctx.url ?? new URL(ctx.path ?? "/", "http://localhost");
				res
					.clone()
					.text()
					.then(
						(text) => list.push({ inputs: inputsOf(url, body), output: normalize(text.slice(0, 20000)) }),
						() => undefined,
					);
			}
			return res;
		};
		const result = als.run(call, () => original.call(svc, tracedCtx));
		return result instanceof Promise ? result.then(record) : record(result);
	};
};

(globalThis as Record<string, unknown>).__opTraceWrap = (ns: Record<string, unknown>) => {
	for (const value of Object.values(ns)) {
		const svc = value as { handle?: unknown; prefix?: unknown };
		if (svc && typeof svc === "object" && typeof svc.handle === "function" && typeof svc.prefix === "string")
			wrap(svc as { handle: Handle; prefix: string });
	}
};

plugin({
	name: "op-trace",
	setup(build) {
		build.onLoad({ filter: /\/server\/services\/[^/]+\.ts$/ }, ({ path }) => {
			const source = readFileSync(path, "utf8");
			if (path.endsWith(".test.ts") || !path.startsWith(SERVICES_DIR)) return { contents: source, loader: "ts" };
			return {
				contents: `${source}\nimport * as __opTraceSelf from ${JSON.stringify(path)};\n(globalThis as any).__opTraceWrap(__opTraceSelf);\n`,
				loader: "ts",
			};
		});
	},
});

const flush = () => {
	const shared = (id: number) =>
		(callsTouching.get(id)?.size ?? 0) >= 2 && ((writtenBy.get(id)?.size ?? 0) > 0 || (shapes.get(id)?.size ?? 0) > 1);
	const byKey = new Map<string, { source: string; method: string; path: string; status: number; state: string[]; mem: string[]; compute: boolean }>();
	for (const call of calls) {
		const key = `${call.method} ${call.path}`;
		const prev = byKey.get(key);
		const memOwners = [...call.reads, ...call.writes].filter(shared).map((id) => owners.get(id) ?? "other");
		byKey.set(key, {
			source: SOURCE,
			method: call.method,
			path: call.path,
			status: prev ? (prev.status < 400 ? prev.status : call.status) : call.status,
			state: [...new Set([...(prev?.state ?? []), ...call.state])],
			mem: [...new Set([...(prev?.mem ?? []), ...memOwners])],
			compute: !!prev?.compute || computes(samples.get(key) ?? []),
		});
	}
	const lines = [...byKey.values()].map((row) => JSON.stringify(row));
	calls.length = 0;
	if (lines.length) appendFileSync(join(OUT_DIR, `${SOURCE}-${process.pid}.jsonl`), `${lines.join("\n")}\n`);
};
(globalThis as Record<string, unknown>).__opTraceFlush = flush;
try {
	const { afterAll } = await import("bun:test");
	afterAll(flush);
} catch {
	for (const signal of ["SIGTERM", "SIGINT"] as const)
		process.on(signal, () => {
			flush();
			if (process.listenerCount(signal) <= 1) process.exit(0);
		});
	process.on("exit", flush);
}
