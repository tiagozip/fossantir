export type BodyFormat = "json" | "xml" | "csv" | "ndjson" | "multipart";

export const parseCsv = (text: string, delimiter = ","): Array<Record<string, string>> => {
	const records: string[][] = [];
	let row: string[] = [];
	let cell = "";
	let quoted = false;
	const body = text.replace(/^﻿/, "");
	for (let i = 0; i < body.length; i++) {
		const ch = body[i];
		if (quoted) {
			if (ch === '"' && body[i + 1] === '"') {
				cell += '"';
				i++;
			} else if (ch === '"') quoted = false;
			else cell += ch;
			continue;
		}
		if (ch === '"') quoted = true;
		else if (ch === delimiter) {
			row.push(cell);
			cell = "";
		} else if (ch === "\n" || ch === "\r") {
			if (ch === "\r" && body[i + 1] === "\n") i++;
			row.push(cell);
			cell = "";
			if (row.length > 1 || row[0] !== "") records.push(row);
			row = [];
		} else cell += ch;
	}
	if (cell !== "" || row.length) {
		row.push(cell);
		records.push(row);
	}
	if (records.length === 0) return [];
	const used = new Set<string>();
	const header = records[0].map((h, i) => {
		const base = h.trim() || `column_${i + 1}`;
		let name = base;
		for (let n = 2; used.has(name); n++) name = `${base}_${n}`;
		used.add(name);
		return name;
	});
	return records
		.slice(1)
		.map((r) => Object.fromEntries(header.map((name, i) => [name, r[i] ?? null]))) as Array<
		Record<string, string>
	>;
};

export const parseNdjson = (text: string): unknown[] =>
	text
		.split(/\r?\n/)
		.filter((line) => line.trim())
		.map((line) => JSON.parse(line));

const entities: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
};

const decode = (value: string) =>
	value.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, name: string) => {
		if (name[0] === "#") {
			const code = name[1].toLowerCase() === "x" ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
			return Number.isFinite(code) ? String.fromCodePoint(code) : m;
		}
		return entities[name] ?? m;
	});

const local = (name: string) => name.slice(name.indexOf(":") + 1);

type XmlNode = Record<string, unknown>;

const add = (target: XmlNode, key: string, value: unknown) => {
	const existing = target[key];
	if (existing === undefined) target[key] = value;
	else if (Array.isArray(existing)) existing.push(value);
	else target[key] = [existing, value];
};

export const parseXml = (text: string): unknown => {
	const root: XmlNode = {};
	const stack: XmlNode[] = [root];
	const texts: string[] = [""];
	const names: string[] = [""];
	const token = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
	for (const m of text.matchAll(token)) {
		if (m[1] !== undefined) {
			texts[texts.length - 1] += m[1];
		} else if (m[2] !== undefined) {
			if (stack.length < 2) throw new Error("xml has an unexpected closing tag");
			const node = stack.pop() as XmlNode;
			const name = names.pop() as string;
			const content = (texts.pop() as string).trim();
			const keys = Object.keys(node);
			const value = keys.length === 0 ? decode(content) : content ? { ...node, "#text": decode(content) } : node;
			add(stack[stack.length - 1], name, value === "" && keys.length === 0 ? null : value);
		} else if (m[3] !== undefined) {
			const node: XmlNode = {};
			for (const a of m[4].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))
				node[`@${local(a[1])}`] = decode(a[2] ?? a[3] ?? "");
			const name = local(m[3]);
			if (m[5]) {
				const keys = Object.keys(node);
				add(stack[stack.length - 1], name, keys.length ? node : null);
			} else {
				stack.push(node);
				names.push(name);
				texts.push("");
			}
		} else if (m[6] !== undefined) {
			texts[texts.length - 1] += m[6];
		}
	}
	if (stack.length !== 1) throw new Error("xml is not well formed");
	if (Object.keys(root).length === 0) throw new Error("no xml elements found");
	return root;
};

type Part = { headers: Record<string, string>; body: unknown };

const partBody = (headers: Record<string, string>, raw: string): unknown => {
	const type = headers["content-type"] ?? "";
	try {
		if (type.includes("json")) return JSON.parse(raw);
		if (type.includes("xml")) return parseXml(raw);
		if (type.includes("csv")) return parseCsv(raw);
	} catch {
		return raw;
	}
	return raw;
};

export const parseMultipart = (text: string, contentType: string): { parts: Part[] } => {
	const boundary = contentType.match(/boundary="?([^";]+)"?/i)?.[1];
	if (!boundary) throw new Error("multipart response has no boundary");
	const parts: Part[] = [];
	for (const chunk of text.split(`--${boundary}`).slice(1)) {
		if (chunk.startsWith("--")) break;
		const body = chunk.replace(/^\r?\n/, "");
		const split = body.search(/\r?\n\r?\n/);
		const headText = split < 0 ? "" : body.slice(0, split);
		const rest = split < 0 ? body : body.slice(split).replace(/^\r?\n\r?\n/, "");
		const headers: Record<string, string> = {};
		for (const line of headText.split(/\r?\n/)) {
			const i = line.indexOf(":");
			if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
		}
		parts.push({ headers, body: partBody(headers, rest.replace(/\r?\n$/, "")) });
	}
	return { parts };
};

export const detectFormat = (contentType: string): BodyFormat => {
	const type = contentType.toLowerCase();
	if (type.includes("multipart/")) return "multipart";
	if (type.includes("csv")) return "csv";
	if (type.includes("ndjson") || type.includes("jsonl") || type.includes("x-json-stream")) return "ndjson";
	if (type.includes("xml") && !type.includes("json")) return "xml";
	return "json";
};

export const parseBody = (
	format: BodyFormat,
	text: string,
	contentType: string,
	options: { delimiter?: string } = {},
): unknown => {
	if (!text.trim()) return null;
	if (format === "csv") return parseCsv(text, options.delimiter);
	if (format === "ndjson") return parseNdjson(text);
	if (format === "xml") return parseXml(text);
	if (format === "multipart") return parseMultipart(text, contentType);
	return JSON.parse(text);
};
