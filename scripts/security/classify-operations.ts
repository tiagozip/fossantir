import { writeFileSync } from "node:fs";
import { join } from "node:path";

type Operation = { service: string; method: string; path: string; operation: string | null; endpoint: string | null };

const source = process.argv[2];
if (!source) {
	console.error("usage: bun scripts/security/classify-operations.ts <operations.json>");
	process.exit(1);
}

const READ_VERBS = new Set([
	"get",
	"load",
	"search",
	"resolve",
	"check",
	"validate",
	"compute",
	"list",
	"read",
	"preview",
	"can",
	"has",
	"is",
	"are",
	"aggregate",
	"query",
	"evaluate",
	"explain",
	"describe",
	"find",
	"fetch",
	"count",
	"lookup",
	"filter",
	"estimate",
	"suggest",
	"infer",
	"render",
	"match",
	"diff",
	"compare",
	"peek",
	"poll",
	"discover",
	"summarize",
	"analyze",
	"export",
	"download",
	"view",
	"inspect",
	"test",
	"dry",
	"verify",
	"translate",
	"parse",
	"format",
	"autocomplete",
	"complete",
	"stream",
	"tail",
	"watch",
	"health",
	"ping",
	"retrieve",
	"scan",
	"sample",
]);

const PREFIXES = new Set(["batch", "bulk", "multi", "internal", "v2", "unsafe", "try", "async", "maybe", "template"]);

const CHAINED_WRITES = new Set([
	"create",
	"update",
	"delete",
	"upload",
	"acknowledge",
	"add",
	"remove",
	"set",
	"save",
	"publish",
	"register",
	"patch",
	"insert",
	"upsert",
	"write",
	"import",
	"apply",
	"run",
	"start",
	"mark",
	"assign",
	"store",
	"put",
	"modify",
	"append",
	"clear",
	"reset",
	"generate",
	"make",
	"init",
	"initialize",
	"allocate",
	"claim",
	"lock",
	"consume",
	"commit",
	"cancel",
]);

const isRead = (operation: string) => {
	const words = operation.split(/(?=[A-Z])/).map((w) => w.toLowerCase());
	const verb = words.find((w) => !PREFIXES.has(w)) ?? words[0] ?? "";
	if (!READ_VERBS.has(verb)) return false;
	return !words.some((word, i) => (word === "or" || word === "and") && CHAINED_WRITES.has(words[i + 1] ?? ""));
};

const operations = (await Bun.file(source).json()) as Operation[];
const endpoints = (await Bun.file(join(import.meta.dir, "..", "..", "docs", "reference", "endpoints.json")).json()) as {
	endpoints: Record<string, string>;
};
const baseOf = (endpoint: string | null) => (endpoint ? new URL(endpoints.endpoints[endpoint] ?? "/", "http://x").pathname.replace(/\/$/, "") : undefined);
const writes = new Map<string, Set<string>>();
const resolved = new Map<string, Set<string>>();
let reads = 0;
for (const op of operations) {
	if (op.method !== "POST" || !op.operation) continue;
	if (isRead(op.operation)) {
		reads++;
		continue;
	}
	const names = writes.get(op.path) ?? new Set<string>();
	names.add(`${op.service}.${op.operation}`);
	writes.set(op.path, names);
	const base = baseOf(op.endpoint);
	if (base === undefined) continue;
	const full = resolved.get(op.path) ?? new Set<string>();
	full.add(`${base}${op.path}`);
	resolved.set(op.path, full);
}

const table = [...writes.entries()]
	.filter(([path]) => path.split("/").some((segment) => segment && !segment.startsWith("{")))
	.map(([path, names]) => ({ path, operations: [...names].sort(), resolved: [...(resolved.get(path) ?? [])].sort() }))
	.sort((a, b) => a.path.localeCompare(b.path));

writeFileSync(join(import.meta.dir, "..", "..", "server", "lib", "post-writes.json"), `${JSON.stringify(table, null, "\t")}\n`);
console.log(`${table.length} write paths, ${reads} read operations`);
