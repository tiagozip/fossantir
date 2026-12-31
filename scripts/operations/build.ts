import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { endpoints } from "./addresses";

const ROOT = resolve(import.meta.dir, "../..");
const OUT = join(ROOT, "dist/operations");
const TEST_DIRS = [join(ROOT, "server/test"), join(ROOT, "server/services")];

const baseOf = (url: string) => {
	if (url.startsWith("/")) return url.replace(/\/$/, "");
	return new URL(url.replace(/^wss?:/, "https:")).pathname.replace(/\/$/, "");
};

const testFiles = TEST_DIRS.flatMap((dir) =>
	readdirSync(dir)
		.filter((f) => f.endsWith(".ts") && (dir.endsWith("/test") || f.endsWith(".test.ts")))
		.map((f) => join(dir, f))
		.filter((f) => statSync(f).isFile()),
);
const corpus = testFiles.map((file) => ({
	file: file.replace(`${ROOT}/server/`, ""),
	text: readFileSync(file, "utf8"),
}));

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const pathRe = (template: string) => {
	const body = template.split(/\{[^}]+\}/).map(escapeRe).join("(?:[^/\"'`\\s?]+|\\$\\{[^}]+\\})");
	return new RegExp(`${body}(?=[?"'\`\\s),/]|$)`);
};

type Probed = {
	service: string;
	operation: string;
	method: string;
	path: string;
	endpoints: string[];
	resolved: boolean;
	verdicts: Array<{ endpoint: string; status: number; catchAll: boolean; sameAsNonsense: boolean }>;
};

const probed = JSON.parse(readFileSync(join(OUT, "probed.json"), "utf8")) as Probed[];

type Trace = { source: string; method: string; path: string; status: number; state: string[]; mem: string[]; compute: boolean };
const INFRA = /^(lib\/(rate-limit|authz|accounts|llm-usage|current-user|access|audit|conjure|auth|telemetry|cors|config|cipher|credentials)|services\/_multipass-directory|other)/;
const TRACE_DIR = process.env.FOSSANTIR_OP_TRACE ?? join(ROOT, ".local/optrace");
const traces = new Map<string, { live: boolean; exercised: boolean; why: Set<string> }>();
for (const file of readdirSync(TRACE_DIR).filter((f) => f.endsWith(".jsonl")))
	for (const line of readFileSync(join(TRACE_DIR, file), "utf8").split("\n")) {
		if (!line) continue;
		const t = JSON.parse(line) as Trace;
		const key = `${t.method} ${t.path.replace(/\/$/, "")}`;
		let entry = traces.get(key);
		if (!entry) {
			entry = { live: false, exercised: false, why: new Set() };
			traces.set(key, entry);
		}
		const why = [...t.state, ...(t.mem.some((owner) => !INFRA.test(owner)) ? ["memory"] : []), ...(t.compute ? ["compute"] : [])];
		if (why.length && t.status < 400) {
			entry.live = true;
			for (const w of why) entry.why.add(w);
		}
		if (t.source === "test" && t.status < 400) entry.exercised = true;
	}
const traceIndex = new Map<string, string[]>();
const segmentsKey = (method: string, path: string) => `${method} ${path.split("/").slice(0, 4).join("/")}`;
for (const key of traces.keys()) {
	const space = key.indexOf(" ");
	const k = segmentsKey(key.slice(0, space), key.slice(space + 1));
	const list = traceIndex.get(k) ?? [];
	list.push(key);
	traceIndex.set(k, list);
}
const traceCache = new Map<string, { live: boolean; exercised: boolean; why: string[] }>();
const traceFor = (method: string, template: string) => {
	const cacheKey = `${method} ${template}`;
	const cached = traceCache.get(cacheKey);
	if (cached) return cached;
	const path = template.replace(/\/$/, "");
	const prefix = path.split("/").slice(0, 4);
	const re = new RegExp(`^${method} ${path.split(/\{[^}]+\}/).map(escapeRe).join("[^/]+")}$`);
	const candidates = prefix.some((part) => part.includes("{"))
		? [...traces.keys()]
		: (traceIndex.get(segmentsKey(method, prefix.join("/"))) ?? []);
	const hits = candidates.filter((key) => re.test(key)).map((key) => traces.get(key) as { live: boolean; exercised: boolean; why: Set<string> });
	const found = {
		live: hits.some((h) => h.live),
		exercised: hits.some((h) => h.exercised && h.live),
		why: [...new Set(hits.flatMap((h) => [...h.why]))].sort(),
	};
	traceCache.set(cacheKey, found);
	return found;
};

const rows = probed.map((p) => {
	const provenByTest = (v: Probed["verdicts"][number]) =>
		traceFor(p.method, `${baseOf(endpoints[v.endpoint])}${p.path}`).exercised;
	const real = p.verdicts
		.filter((v) => !(p.resolved ? v.catchAll : v.sameAsNonsense) || (v.status === 404 && provenByTest(v)))
		.sort((a, b) => Number(provenByTest(b)) - Number(provenByTest(a)));
	const handled = real.length > 0;
	const endpoint = handled ? real[0].endpoint : null;
	const tested = new Set<string>();
	if (handled)
		for (const v of real) {
			const full = pathRe(`${baseOf(endpoints[v.endpoint])}${p.path}`);
			for (const c of corpus) if (full.test(c.text)) tested.add(c.file);
		}
	if (handled && p.path.split("/").filter(Boolean).length >= 2) {
		const relative = new RegExp(`["'\`]${pathRe(p.path).source}`);
		for (const c of corpus) if (relative.test(c.text)) tested.add(c.file);
	}
	const trace = handled
		? real.map((v) => traceFor(p.method, `${baseOf(endpoints[v.endpoint])}${p.path}`)).reduce(
				(a, b) => ({ live: a.live || b.live, exercised: a.exercised || b.exercised, why: [...new Set([...a.why, ...b.why])] }),
			)
		: { live: false, exercised: false, why: [] as string[] };
	return {
		service: p.service,
		method: p.method,
		path: p.path,
		endpoint,
		operation: p.operation,
		resolved: p.resolved,
		handled,
		live: trace.live,
		exercised: trace.exercised,
		liveBecause: trace.why,
		tested: tested.size > 0,
		testFiles: [...tested].sort(),
	};
});

rows.sort(
	(a, b) =>
		(a.endpoint ?? "~").localeCompare(b.endpoint ?? "~") ||
		a.service.localeCompare(b.service) ||
		a.path.localeCompare(b.path) ||
		a.method.localeCompare(b.method),
);

writeFileSync(join(ROOT, "docs/reference/operations.json"), `${JSON.stringify(rows, null, 1)}\n`);

const byEndpoint: Record<string, { total: number; handled: number; tested: number; base: string }> = {};
for (const key of Object.keys(endpoints)) byEndpoint[key] = { total: 0, handled: 0, tested: 0, base: endpoints[key] };
for (const r of rows) {
	if (!r.endpoint) continue;
	const b = byEndpoint[r.endpoint];
	b.total++;
	if (r.handled) {
		b.handled++;
		if (r.tested) b.tested++;
	}
}
const statusOf = (b: { handled: number; tested: number }) =>
	b.handled === 0 ? "stub" : b.tested === b.handled ? "tested" : "untested";
const counts = { tested: 0, untested: 0, stub: 0 };
for (const b of Object.values(byEndpoint)) counts[statusOf(b)]++;

const totals = {
	operations: rows.length,
	resolved: rows.filter((r) => r.resolved).length,
	handled: rows.filter((r) => r.handled).length,
	tested: rows.filter((r) => r.handled && r.tested).length,
	live: rows.filter((r) => r.live).length,
	verified: rows.filter((r) => r.live && r.exercised).length,
	canned: rows.filter((r) => r.handled && !r.live).length,
	endpoints: Object.keys(endpoints).length,
	endpointCounts: counts,
};

const contractFiles = readdirSync(join(ROOT, "server/test"))
	.filter((f) => f.endsWith(".contract.test.ts"))
	.sort();

const endpointRows = Object.entries(byEndpoint)
	.map(([key, b]) => ({ key, ...b, status: statusOf(b) }))
	.sort(
		(a, b) =>
			({ tested: 0, untested: 1, stub: 2 })[a.status] - ({ tested: 0, untested: 1, stub: 2 })[b.status] ||
			b.handled - a.handled ||
			a.key.localeCompare(b.key),
	);

const table = endpointRows
	.map((r) => `| \`${r.key}\` | \`${r.base.replace(/^https?:\/\/foundry\.example\.com/, "")}\` | ${r.total} | ${r.handled} | ${r.tested} | ${r.status} |`)
	.join("\n");

const doc = `# endpoint tests

Contract test coverage per backend endpoint and per Conjure operation. The operation list lives in [operations.json](operations.json).

Regenerate both with the scripts in [scripts/operations](../../scripts/operations):

\`\`\`sh
FOSSANTIR_OP_TRACE=$PWD/.local/optrace TEST_JUNIT_DIR=$PWD/.local/junit bun run test
bun scripts/operations/extract.ts
FOSSANTIR_PG=postgres://fossantir:fossantir@127.0.0.1:5433/<your-db> FOSSANTIR_OP_TRACE=$PWD/.local/optrace FOSSANTIR_OP_TRACE_SOURCE=probe bun scripts/operations/probe.ts
FOSSANTIR_OP_TRACE=$PWD/.local/optrace bun scripts/operations/build.ts
bun scripts/operations/capabilities.ts
\`\`\`

The probe boots the router in process, so give it a scratch database (see the self-hosting notes). The file \`dist/operations/\` holds the intermediate output and is gitignored.

## how the numbers are made

The client calls each backend through \`bridge.call(service, operation, method, path)\` literals in \`bundles/frontend\`. \`extract.ts\` ties each operation to an endpoint key through the \`fetchClient(Class, key)\` call that builds its client, following module imports, constant keys and local classes. Some operations keep more than one candidate key, and some stay unresolved.

- resolved: the operation has at least one endpoint key.
- handled: the router sends the sample path to a service and a service answers with something other than a catch-all. a response with the same status and body as a nonsense sibling path under the same first segment is a catch-all, unless it is a 404 carrying a specific errorName or a 404 on an operation that a test saw succeed with real work. a 426 or the s3 proxy 403 never counts. operations without an endpoint key are probed against every base, and their handled endpoint is the one a test exercised, or else the first that answered. for these a specific errorName is not enough, because some services send one for any path.
- tested: a file in \`server/test\` or \`server/services/*.test.ts\` contains the operation's path, either with the endpoint base or as a quoted path. paths with a single segment only match with their base.
- live: a traced call to the operation succeeded and did real work. it read or wrote postgres or sqlite, started a subprocess or worker, made an outbound request, read or changed in-process memory that other calls also change, or returned output that changed with its input beyond echoing it. memory owned by infrastructure modules such as rate limits, sessions, authz and audit does not count. traces come from \`scripts/operations/trace-preload.ts\`, loaded into the test suite and the probe through \`FOSSANTIR_OP_TRACE\`.
- verified: live, and a call from the test suite returned a 2xx.
- canned: handled but never seen doing real work. a handler that answers with the same body whatever it is sent counts as canned, and canned operations score zero.
- status per endpoint: stub when no operation is handled, untested when a handled operation has no test path, tested when every handled operation has one.

## totals

- operations: ${totals.operations} unique (service, method, path) rows
- resolved to an endpoint key: ${totals.resolved}
- handled: ${totals.handled}
- handled and tested: ${totals.tested}
- live: ${totals.live}
- verified: ${totals.verified}
- canned: ${totals.canned}
- endpoints: ${totals.endpoints}, of which tested ${counts.tested}, untested ${counts.untested}, stub ${counts.stub}

A tested row means a test mentions the path. It does not check that the test asserts the response shape.

## contract test files

${contractFiles.map((f) => `- [${f}](../../server/test/${f})`).join("\n")}

## per endpoint

| endpoint | base | operations | handled | tested | status |
| --- | --- | ---: | ---: | ---: | --- |
${table}
`;

writeFileSync(join(ROOT, "docs/reference/endpoint-tests.md"), doc);
console.log(JSON.stringify(totals));
