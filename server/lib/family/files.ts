import type { Row } from "../connectors";
import {
	type Category,
	type Column,
	ConfigError,
	columnsOfRows,
	defineFamily,
	type Entry,
	type FamilyKind,
	type FieldSpec,
	flag,
	intOf,
	text,
} from "./core";
import {
	type Format,
	type FormatOptions,
	formatOf,
	formats,
	gunzip,
	isDataFile,
	isGzip,
	parseFormat,
} from "./formats";

export type FileSpec = {
	id: string;
	name: string;
	description: string;
	category: Category;
	fields: FieldSpec[];
	ls: (
		config: Record<string, unknown>,
		dir: string,
		recursive: boolean,
	) => Promise<Entry[]>;
	fetch: (config: Record<string, unknown>, path: string) => Promise<Uint8Array>;
	stat?: (config: Record<string, unknown>, path: string) => Promise<Entry | undefined>;
	probe?: (config: Record<string, unknown>) => Promise<string | undefined>;
	absolute?: boolean;
};

export const fileFields: FieldSpec[] = [
	{
		key: "path",
		label: "Path or prefix",
		required: false,
		help: "A file, or a folder or prefix to read every matching file from.",
	},
	{
		key: "format",
		label: "Format",
		required: false,
		type: "select",
		options: [...formats],
		default: "auto",
	},
	{
		key: "pattern",
		label: "File name pattern",
		required: false,
		help: "Glob on the file name, for example *.csv",
	},
	{ key: "delimiter", label: "Delimiter", required: false },
	{
		key: "header",
		label: "First row is a header",
		required: false,
		type: "boolean",
		default: true,
	},
	{ key: "recordPath", label: "Json record path", required: false },
	{ key: "sheet", label: "Excel sheet", required: false },
	{
		key: "incremental",
		label: "Incremental",
		required: false,
		type: "boolean",
		help: "Only read files that are new or changed since the last sync.",
	},
	{
		key: "includePath",
		label: "Add _path and _modified columns",
		required: false,
		type: "boolean",
	},
	{ key: "maxFiles", label: "Max files", required: false, type: "number", default: 1000 },
	{
		key: "maxFileBytes",
		label: "Max file bytes",
		required: false,
		type: "number",
		default: 67108864,
	},
	{
		key: "rowLimit",
		label: "Row limit",
		required: false,
		type: "number",
		default: 100000,
	},
];

type FileState = {
	files: Record<string, { sig: string; rows: Row[] }>;
};

export const globMatches = (pattern: string, value: string) => {
	const glob = [...pattern];
	const text = [...value];
	let p = 0;
	let t = 0;
	let star = -1;
	let resume = 0;
	while (t < text.length) {
		if (p < glob.length && (glob[p] === "?" || glob[p] === text[t])) {
			p++;
			t++;
		} else if (p < glob.length && glob[p] === "*") {
			star = p++;
			resume = t;
		} else if (star >= 0) {
			p = star + 1;
			t = ++resume;
		} else return false;
	}
	while (p < glob.length && glob[p] === "*") p++;
	return p === glob.length;
};

export const globMatcher = (pattern: string) => ({
	test: (value: string) => globMatches(pattern, value),
});

const baseName = (path: string) => {
	const clean = path.split(/[?#]/)[0];
	return clean.slice(clean.lastIndexOf("/") + 1);
};

const signature = (e: Entry) => `${e.size ?? ""}:${e.modifiedAt ?? ""}`;

export const defineFiles = (spec: FileSpec) => {
	const norm = (path: string) => (spec.absolute ? path : path.replace(/^\/+/, ""));
	const optionsOf = (
		config: Record<string, unknown>,
		limit: number,
	): FormatOptions => ({
		delimiter: text(config, "delimiter") || undefined,
		header: config.header === undefined || config.header === "" ? true : flag(config, "header"),
		recordPath: text(config, "recordPath") || undefined,
		sheet: text(config, "sheet") || undefined,
		limit,
	});

	const resolveFiles = async (config: Record<string, unknown>) => {
		const path = norm(text(config, "path"));
		const maxFiles = intOf(config, "maxFiles", 1000);
		const pattern = text(config, "pattern");
		const matcher = pattern ? globMatcher(pattern) : null;
		const requested = text(config, "format");
		const single = spec.stat && path ? await spec.stat(config, path) : undefined;
		let entries: Entry[];
		if (single && single.kind === "file") entries = [single];
		else {
			const dir = path;
			const prefix = dir === "" || dir.endsWith("/") ? dir : `${dir}/`;
			entries = (await spec.ls(config, dir, true)).filter(
				(e) =>
					e.kind === "file" &&
					(path === "" || e.path === path || e.path.startsWith(prefix)),
			);
		}
		const files = entries
			.filter((e) => (matcher ? matcher.test(baseName(e.path)) : true))
			.filter((e) =>
				requested && requested !== "auto" ? true : isDataFile(baseName(e.path)),
			)
			.sort((a, b) => a.path.localeCompare(b.path));
		if (files.length > maxFiles)
			throw new ConfigError(
				`${files.length} files match, more than config.maxFiles (${maxFiles})`,
			);
		return files;
	};

	const readFile = async (
		config: Record<string, unknown>,
		entry: Entry,
		limit: number,
	): Promise<Row[]> => {
		const maxBytes = intOf(config, "maxFileBytes", 67108864);
		if (entry.size !== undefined && entry.size > maxBytes)
			throw new ConfigError(
				`${entry.path} is ${entry.size} bytes, more than config.maxFileBytes (${maxBytes})`,
			);
		let bytes = await spec.fetch(config, entry.path);
		if (bytes.length > maxBytes)
			throw new ConfigError(`${entry.path} is larger than config.maxFileBytes (${maxBytes})`);
		const name = baseName(entry.path);
		if (isGzip(name)) bytes = gunzip(bytes, maxBytes);
		const format = formatOf(name, text(config, "format")) as Exclude<Format, "auto">;
		const rows = await parseFormat(bytes, format, optionsOf(config, limit));
		if (!flag(config, "includePath")) return rows;
		return rows.map((row) => ({
			...row,
			_path: entry.path,
			_modified: entry.modifiedAt ?? null,
		}));
	};

	const kind: FamilyKind = {
		id: spec.id,
		name: spec.name,
		description: spec.description,
		category: spec.category,
		configFields: [...spec.fields, ...fileFields],
		incremental: (config) => flag(config, "incremental"),
		test: async (config) => {
			if (spec.probe) return spec.probe(config);
			const dir = norm(text(config, "path"));
			await spec.ls(config, dir, false);
			return "connected";
		},
		explore: async (config, path) => {
			const entries = await spec.ls(config, norm(path), false);
			return entries.sort((a, b) =>
				a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "directory" ? -1 : 1,
			);
		},
		infer: async (config, target): Promise<Column[]> => {
			const files = await resolveFiles({
				...config,
				path: target.path ?? text(config, "path"),
			});
			if (files.length === 0) throw new ConfigError("no files match");
			const rows = await readFile(config, files[0], 200);
			return columnsOfRows(rows);
		},
		read: async (config, input) => {
			const files = await resolveFiles(config);
			const state: FileState = input.incremental
				? ((input.cursor as FileState | null) ?? { files: {} })
				: { files: {} };
			const next: FileState = { files: {} };
			const rows: Row[] = [];
			for (const entry of files) {
				const sig = signature(entry);
				const known = state.files[entry.path];
				const room = input.limit - rows.length;
				if (room <= 0) break;
				const fileRows =
					known && known.sig === sig && known.rows.length <= room
						? known.rows
						: await readFile(config, entry, room);
				rows.push(...fileRows);
				if (input.incremental) next.files[entry.path] = { sig, rows: fileRows };
			}
			return { rows, cursor: input.incremental ? next : null };
		},
	};
	return defineFamily(kind);
};
