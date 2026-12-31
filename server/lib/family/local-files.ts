import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { relative } from "node:path";
import { ConfigError, type Entry, text } from "./core";
import { defineFiles } from "./files";
import { dataDir, resolveInside } from "./paths";
import { httpBytes, httpRequest } from "./http";

export const filesDir = () => dataDir("FOSSANTIR_FILES_DIR", "files");

const absOf = (rel: string) => {
	const base = filesDir();
	if (!existsSync(base)) throw new ConfigError("the files data directory does not exist");
	return rel === "" ? realpathSync(base) : resolveInside(base, rel, "path");
};

const relOf = (abs: string) =>
	relative(realpathSync(filesDir()), abs).split("\\").join("/");

const entryOf = (abs: string, rel: string, dirent: boolean): Entry => {
	const st = statSync(abs);
	return {
		name: rel.slice(rel.lastIndexOf("/") + 1),
		path: rel,
		kind: dirent ? "directory" : "file",
		...(dirent ? {} : { size: st.size, modifiedAt: st.mtime.toISOString() }),
	};
};

const walk = (rel: string, recursive: boolean, out: Entry[], depth: number) => {
	if (out.length > 100000) throw new ConfigError("too many files under this path");
	const abs = absOf(rel);
	for (const dirent of readdirSync(abs, { withFileTypes: true })) {
		const childRel = rel === "" ? dirent.name : `${rel}/${dirent.name}`;
		let childAbs: string;
		try {
			childAbs = absOf(childRel);
		} catch {
			continue;
		}
		const isDir = statSync(childAbs).isDirectory();
		if (isDir) {
			if (!recursive) out.push(entryOf(childAbs, relOf(childAbs), true));
			else if (depth < 8) walk(relOf(childAbs), true, out, depth + 1);
			continue;
		}
		out.push(entryOf(childAbs, relOf(childAbs), false));
	}
};

export const localFilesKind = defineFiles({
	id: "local-files",
	name: "Local files",
	description:
		"read csv, tsv, json, jsonl, parquet, avro and excel files from the configured files directory",
	category: "files",
	fields: [],
	ls: async (_config, dir, recursive) => {
		const rel = dir === "" ? "" : relOf(absOf(dir));
		if (rel !== "" && !statSync(absOf(rel)).isDirectory()) {
			return [entryOf(absOf(rel), rel, false)];
		}
		const out: Entry[] = [];
		walk(rel, recursive, out, 0);
		return out;
	},
	stat: async (_config, path) => {
		const abs = absOf(path);
		return statSync(abs).isDirectory()
			? undefined
			: entryOf(abs, relOf(abs), false);
	},
	fetch: async (_config, path) => new Uint8Array(await Bun.file(absOf(path)).arrayBuffer()),
});

const urlList = (config: Record<string, unknown>) => {
	const raw = config.urls ?? config.url;
	const list = Array.isArray(raw)
		? raw.map(String)
		: String(raw ?? "")
				.split(/\r?\n/)
				.map((s) => s.trim())
				.filter(Boolean);
	if (list.length === 0) throw new ConfigError("config.urls is required");
	for (const url of list)
		if (!/^https?:\/\//i.test(url))
			throw new ConfigError(`only http and https urls are supported: ${url}`);
	return list;
};

const headersOf = (config: Record<string, unknown>) => {
	const headers: Record<string, string> = {};
	const token = text(config, "token");
	if (token) headers.authorization = `Bearer ${token}`;
	const extra = config.headers;
	if (extra && typeof extra === "object")
		for (const [k, v] of Object.entries(extra)) headers[k] = String(v);
	return headers;
};

const head = async (config: Record<string, unknown>, url: string): Promise<Entry> => {
	const response = await httpRequest(url, {
		method: "HEAD",
		headers: headersOf(config),
		guard: true,
		retries: 1,
	});
	if (!response.ok) throw new Error(`http ${response.status} for ${url}`);
	const length = Number(response.headers.get("content-length"));
	return {
		name: url,
		path: url,
		kind: "file",
		...(Number.isFinite(length) && length > 0 ? { size: length } : {}),
		modifiedAt:
			response.headers.get("last-modified") ??
			response.headers.get("etag") ??
			undefined,
	};
};

export const httpFilesKind = defineFiles({
	id: "http-files",
	name: "HTTP files",
	description:
		"download csv, tsv, json, jsonl, parquet, avro and excel files from http or https urls",
	category: "files",
	fields: [
		{
			key: "urls",
			label: "File urls",
			required: true,
			type: "text",
			help: "One url per line. Private network targets are blocked unless FOSSANTIR_CONNECTOR_ALLOW_PRIVATE=1.",
		},
		{ key: "token", label: "Bearer token", required: false, secret: true },
		{ key: "headers", label: "Extra headers", required: false, type: "json" },
	],
	ls: async (config) => {
		const urls = urlList(config);
		const out: Entry[] = [];
		for (const url of urls) {
			try {
				out.push(await head(config, url));
			} catch {
				out.push({ name: url, path: url, kind: "file" });
			}
		}
		return out;
	},
	stat: async (config, path) => (path ? head(config, path).catch(() => undefined) : undefined),
	probe: async (config) => {
		await head(config, urlList(config)[0]);
		return "reachable";
	},
	fetch: (config, path) =>
		httpBytes(path, { headers: headersOf(config), guard: true, timeoutMs: 60000 }),
});
