import { readdirSync } from "node:fs";
import { join } from "node:path";
import aip from "../server/data/aip-queries.json";
import fragmentsJson from "../server/data/persisted-fragments.json";
import { byHash } from "../server/lib/persisted-queries";

const root = join(import.meta.dir, "..");
const shell = await Bun.file(join(root, "server/shells/agent-studio-app.html")).text();
const files = [
	...new Set(
		[...shell.matchAll(/frontend\/([0-9a-f]{64}\.js)/g)].map((m) => m[1]),
	),
];
const extra = process.argv.slice(2);
const sources = await Promise.all(
	[...files, ...extra].map((f) =>
		Bun.file(join(root, "bundles/frontend", f)).text(),
	),
);
const defs =
	/def:("((?:query|mutation|subscription|fragment) ([A-Za-z0-9_]+)[^"\\]*(?:\\.[^"\\]*)*)"|'((?:query|mutation|subscription|fragment) ([A-Za-z0-9_]+)[^'\\]*(?:\\.[^'\\]*)*)'),dependencies:\[/g;
const literal = (quoted: string) => {
	try {
		return String(Function(`return ${quoted}`)());
	} catch {
		return undefined;
	}
};
const hashAfter = (source: string, start: number) => {
	let depth = 1;
	let i = start;
	while (i < source.length && depth > 0) {
		const c = source[i];
		if (c === '"' || c === "'" || c === "`") {
			i++;
			while (i < source.length && source[i] !== c) i += source[i] === "\\" ? 2 : 1;
		} else if (c === "[") depth++;
		else if (c === "]") depth--;
		i++;
	}
	return /^,hash:(?:"([a-f0-9]{64})"|([A-Za-z_$][\w$]*))/.exec(
		source.slice(i, i + 90),
	);
};
const hashVars = new Map<string, string>();
for (const source of sources)
	for (const m of source.matchAll(/[,;\s]([A-Za-z_$][\w$]*)="([a-f0-9]{64})"/g))
		hashVars.set(m[1], m[2]);
const fragments: Record<string, string> = { ...fragmentsJson };
for (const source of sources)
	for (const m of source.matchAll(
		/def:("fragment ([A-Za-z0-9_]+)[^"\\]*(?:\\.[^"\\]*)*"|'fragment ([A-Za-z0-9_]+)[^'\\]*(?:\\.[^'\\]*)*')/g,
	)) {
		const text = literal(m[1]);
		if (text) fragments[m[2] ?? m[3]] = text;
	}
const queries: { name: string; hash: string; text: string }[] = [];
for (const source of sources)
	for (const m of source.matchAll(defs)) {
		const found = hashAfter(source, (m.index ?? 0) + m[0].length);
		const text = literal(m[1]);
		const name = m[3] ?? m[5];
		if (!text) continue;
		if (text.startsWith("fragment ")) fragments[name] = text;
		else {
			const hash =
				found?.[1] ?? (found?.[2] ? hashVars.get(found[2]) : undefined);
			if (hash) queries.push({ name, hash, text });
		}
	}
const known = new Set([
	...Object.keys(byHash),
	...Object.keys(aip).map((k) => k.split(":")[0]),
]);
const closure = (text: string, seen = new Set<string>()) => {
	const out: string[] = [];
	const visit = (body: string) => {
		for (const m of body.matchAll(/\.\.\.\s*([A-Za-z0-9_]+)(?!\s*on\b)/g)) {
			const name = m[1];
			if (name === "on" || seen.has(name)) continue;
			seen.add(name);
			const fragment = fragments[name];
			if (!fragment) continue;
			out.push(fragment);
			visit(fragment);
		}
	};
	for (const m of text.matchAll(/fragment\s+([A-Za-z0-9_]+)/g)) seen.add(m[1]);
	visit(text);
	return out;
};
const result: Record<string, string> = {};
for (const q of queries) {
	if (known.has(q.hash)) continue;
	result[`${q.hash}:${q.name}`] = [q.text, ...closure(q.text)].join("\n");
}
const out = join(root, "server/data/agent-studio-queries.json");
await Bun.write(out, `${JSON.stringify(result, null, "\t")}\n`);
console.log(Object.keys(result).length, "queries");
