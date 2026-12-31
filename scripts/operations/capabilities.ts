import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "../..");
const JUNIT_DIR = process.env.TEST_JUNIT_DIR ?? join(ROOT, ".local/junit");

type Row = { id: string; area: string; name: string; kind: string; tests: string[] };
const { rows } = JSON.parse(readFileSync(join(ROOT, "docs/reference/capabilities.json"), "utf8")) as { rows: Row[] };

const passed = new Map<string, boolean>();
const decode = (s: string) =>
	s.replaceAll("&quot;", '"').replaceAll("&apos;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
if (existsSync(JUNIT_DIR))
	for (const f of readdirSync(JUNIT_DIR).filter((name) => name.endsWith(".xml"))) {
		const file = f.slice(0, -4).replaceAll("__", "/");
		const xml = readFileSync(join(JUNIT_DIR, f), "utf8");
		const stack: string[] = [];
		const re = /<testsuite\b[^>]*\bname="([^"]*)"[^>]*>|<\/testsuite>|<testcase\b[^>]*\bname="([^"]*)"[^>]*?(\/>|>([\s\S]*?)<\/testcase>)/g;
		for (const m of xml.matchAll(re)) {
			if (m[0].startsWith("</testsuite")) stack.pop();
			else if (m[0].startsWith("<testsuite")) stack.push(decode(m[1]));
			else {
				const ok = !/<failure|<error|<skipped/.test(m[4] ?? "");
				const name = [...stack.slice(1), decode(m[2])].join(" > ");
				const key = `${file}::${name}`;
				passed.set(key, (passed.get(key) ?? true) && ok);
			}
		}
	}

const areas = new Map<string, { total: number; done: number }>();
const missing: string[] = [];
let done = 0;
for (const row of rows) {
	const ok = row.tests.length > 0 && row.tests.every((t) => passed.get(t) === true);
	for (const t of row.tests) if (!passed.has(t)) missing.push(t);
	const a = areas.get(row.area) ?? { total: 0, done: 0 };
	a.total++;
	if (ok) {
		a.done++;
		done++;
	}
	areas.set(row.area, a);
}

console.log(
	JSON.stringify(
		{
			capabilities: rows.length,
			passing: done,
			score: Math.round((1000 * done) / rows.length) / 10,
			areas: Object.fromEntries([...areas].map(([k, v]) => [k, `${v.done}/${v.total}`])),
			unknownTests: missing,
		},
		null,
		1,
	),
);
