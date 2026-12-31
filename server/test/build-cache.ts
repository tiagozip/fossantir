import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

type Config = Parameters<typeof Bun.build>[0];
type Stored = {
	inputs: [string, number, number][];
	outputs: { path: string; kind: string; loader: string; hash: string | null; type: string; file: string }[];
	logs: unknown[];
	metafile?: unknown;
};

const dir = process.env.FOSSANTIR_TEST_BUILD_CACHE ?? join(tmpdir(), "fossantir-test-build-cache");
const original = Bun.build.bind(Bun);
const scratch = resolve(tmpdir());

const cacheable = (config: Config) => {
	const raw = config as Record<string, unknown>;
	if (process.env.FOSSANTIR_TEST_BUILD_CACHE === "off") return false;
	if (raw.outdir || raw.plugins || raw.files) return false;
	const entries = (raw.entrypoints as string[] | undefined) ?? [];
	return entries.length > 0 && entries.every((entry) => typeof entry === "string" && !resolve(entry).startsWith(`${scratch}/`));
};

const keyOf = (config: Config) => {
	const raw = config as Record<string, unknown>;
	const entries = ((raw.entrypoints as string[]) ?? []).map((entry) => resolve(entry));
	const text = JSON.stringify({ ...raw, entrypoints: entries, cwd: process.cwd(), bun: Bun.version }, (_key, value) =>
		typeof value === "function" ? String(value) : value,
	);
	return new Bun.CryptoHasher("sha256").update(text).digest("hex");
};

const fresh = (inputs: Stored["inputs"]) =>
	inputs.every(([path, mtime, size]) => {
		try {
			const info = statSync(path);
			return info.mtimeMs === mtime && info.size === size;
		} catch {
			return false;
		}
	});

const artifact = (bytes: Uint8Array, meta: Stored["outputs"][number]) =>
	Object.assign(new Blob([bytes], { type: meta.type }), {
		path: meta.path,
		kind: meta.kind,
		loader: meta.loader,
		hash: meta.hash,
		sourcemap: null,
	});

const load = (key: string) => {
	try {
		const stored = JSON.parse(readFileSync(join(dir, `${key}.json`), "utf8")) as Stored;
		if (!fresh(stored.inputs)) return undefined;
		const outputs = stored.outputs.map((meta) => artifact(readFileSync(join(dir, meta.file)), meta));
		return { success: true, outputs, logs: stored.logs, ...(stored.metafile ? { metafile: stored.metafile } : {}) };
	} catch {
		return undefined;
	}
};

const save = async (key: string, result: Awaited<ReturnType<typeof original>>, wantsMetafile: boolean) => {
	const metafile = (result as { metafile?: { inputs?: Record<string, unknown> } }).metafile;
	if (!metafile?.inputs) return;
	mkdirSync(dir, { recursive: true });
	const inputs: Stored["inputs"] = [];
	for (const path of Object.keys(metafile.inputs)) {
		const full = isAbsolute(path) ? path : resolve(process.cwd(), path);
		try {
			const info = statSync(full);
			inputs.push([full, info.mtimeMs, info.size]);
		} catch {
			return;
		}
	}
	const outputs: Stored["outputs"] = [];
	for (const [index, output] of result.outputs.entries()) {
		const file = `${key}.${index}.out`;
		const temporary = join(dir, `${file}.${process.pid}`);
		writeFileSync(temporary, new Uint8Array(await output.arrayBuffer()));
		renameSync(temporary, join(dir, file));
		outputs.push({ path: output.path, kind: output.kind, loader: output.loader, hash: output.hash, type: output.type, file });
	}
	const stored: Stored = { inputs, outputs, logs: result.logs.map((log) => ({ ...log, message: log.message })), ...(wantsMetafile ? { metafile } : {}) };
	const temporary = join(dir, `${key}.json.${process.pid}`);
	writeFileSync(temporary, JSON.stringify(stored));
	renameSync(temporary, join(dir, `${key}.json`));
};

const cachedBuild = async (config: Config) => {
	if (!cacheable(config)) return original(config);
	const key = keyOf(config);
	const hit = load(key);
	if (hit) return hit as unknown as Awaited<ReturnType<typeof original>>;
	const wantsMetafile = Boolean((config as { metafile?: unknown }).metafile);
	const result = await original({ ...config, metafile: true } as Config);
	if (result.success) await save(key, result, wantsMetafile).catch(() => undefined);
	if (!wantsMetafile) delete (result as { metafile?: unknown }).metafile;
	return result;
};

(Bun as { build: typeof Bun.build }).build = cachedBuild as typeof Bun.build;
