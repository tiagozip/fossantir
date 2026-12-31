import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { addresses } from "./addresses";

const ROOT = resolve(import.meta.dir, "../..");
const HOME = "aiFdeApi";
const TABLE = join(ROOT, "server/lib/client-addresses.json");

type Row = { service: string; method: string; path: string };

const read = <T>(file: string) => JSON.parse(readFileSync(file, "utf8")) as T;
const id = (row: Row) => `${row.service} ${row.method} ${row.path}`;

const extracted = read<Array<Row & { endpoints: string[] }>>(
	process.env.FOSSANTIR_EXTRACT_OUT ?? join(ROOT, "dist/operations/extracted.json"),
);
const atHome = new Set(
	read<Array<Row & { endpoint: string | null }>>(join(ROOT, "docs/reference/operations.json"))
		.filter((row) => row.endpoint === HOME)
		.map(id),
);

const table = new Map(Object.entries(read<Record<string, string[]>>(TABLE)).map(([base, held]) => [base, new Set(held)]));
for (const row of extracted) {
	if (!atHome.has(id(row)) || row.endpoints.includes(HOME)) continue;
	for (const endpoint of row.endpoints) {
		const base = addresses[endpoint];
		table.set(base, (table.get(base) ?? new Set()).add(`${row.method} ${row.path}`));
	}
}

const sorted = Object.fromEntries([...table].sort(([a], [b]) => a.localeCompare(b)).map(([base, held]) => [base, [...held].sort()]));
writeFileSync(TABLE, `${JSON.stringify(sorted, null, "\t")}\n`);
console.log(JSON.stringify({ addresses: table.size, operations: [...table.values()].reduce((n, held) => n + held.size, 0) }));
