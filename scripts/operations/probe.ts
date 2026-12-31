import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { endpoints } from "./addresses";
import { dispatch, loadServices } from "../../server/router";

const ROOT = resolve(import.meta.dir, "../..");
const OUT = join(ROOT, "dist/operations");

const baseOf = (url: string) => {
	if (url.startsWith("/")) return url.replace(/\/$/, "");
	return new URL(url.replace(/^wss?:/, "https:")).pathname.replace(/\/$/, "");
};
const bases: Record<string, string> = Object.fromEntries(
	Object.entries(endpoints).map(([key, url]) => [key, baseOf(url)]),
);
const allKeys = Object.keys(bases);

const rows = JSON.parse(readFileSync(join(OUT, "extracted.json"), "utf8")) as Array<{
	service: string;
	endpoints: string[];
	operation: string;
	method: string;
	path: string;
}>;

const call = async (method: string, fullPath: string) => {
	const url = new URL(`http://localhost${fullPath}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: method === "GET" || method === "HEAD" ? undefined : "{}",
	});
	try {
		const res = await dispatch(req, url, url.pathname);
		if (!res) return null;
		return { status: res.status, body: await res.text() };
	} catch (e) {
		return { status: -1, body: `throw:${(e as Error).message.slice(0, 60)}` };
	}
};

const fallbackCache = new Map<string, { status: number; body: string } | null>();
const fallback = async (endpoint: string, method: string, path: string) => {
	const first = path.split("/").filter(Boolean)[0] ?? "";
	const key = `${endpoint}|${method}|${first}`;
	if (!fallbackCache.has(key))
		fallbackCache.set(key, await call(method, `${bases[endpoint]}/${first}/zz-no-such-route-7f3a/leaf`));
	return fallbackCache.get(key);
};

const isCatchAllCandidate = (endpoint: string, status: number) =>
	status === 426 || (status === 403 && endpoint === "s3ProxyApi");

const GENERIC_NOT_FOUND = "Default:NotFound";

const comparable = (body: string) => {
	try {
		const { errorCode, errorName } = JSON.parse(body) as { errorCode?: unknown; errorName?: unknown };
		if (typeof errorName === "string") return `${errorCode}|${errorName}`;
	} catch {
		return body;
	}
	return body;
};

const isSpecificNotFound = (res: { status: number; body: string }) => {
	if (res.status !== 404) return false;
	try {
		const errorName = (JSON.parse(res.body) as { errorName?: unknown }).errorName;
		return typeof errorName === "string" && errorName !== GENERIC_NOT_FOUND;
	} catch {
		return false;
	}
};

await loadServices();

type Verdict = { endpoint: string; status: number; catchAll: boolean; sameAsNonsense: boolean };

const samplePath = (row: { service: string; path: string }, sampleRid: string) =>
	row.path.replace(/^(\/results\/(?:v2\/)?)\{version\}\//, "$1v3/").replace(/\{([^}]+)\}/g, (_, name: string) => {
		if (row.service === "SparkReporterService") {
			if (["stageId", "attemptNumber", "sparkExecutionId", "sparkJobId", "delta"].includes(name)) return "1";
			if (name === "planType") return "OPTIMIZED";
		}
		return sampleRid;
	});

const probeWith = async (
	row: { service: string; method: string; path: string },
	keys: string[],
	sampleRid: string,
): Promise<Verdict[]> => {
	const verdicts: Verdict[] = [];
	for (const key of keys) {
		const probed = await call(row.method, `${bases[key]}${samplePath(row, sampleRid)}`);
		if (!probed || isCatchAllCandidate(key, probed.status)) continue;
		const fb = await fallback(key, row.method, row.path);
		const catchAll =
			!!fb && fb.status === probed.status && comparable(fb.body) === comparable(probed.body) && !isSpecificNotFound(probed);
		const sameAsNonsense = !!fb && fb.status === probed.status && comparable(fb.body) === comparable(probed.body);
		verdicts.push({ endpoint: key, status: probed.status, catchAll, sameAsNonsense });
	}
	return verdicts;
};

const ALTERNATE_SAMPLES = [
	"ri.aip-agents.main.session.sample",
	"ri.aip-agents.main.agent.sample",
	"ri.ontology.main.object-type.sample",
];

const [shard, shards] = (process.env.FOSSANTIR_PROBE_SHARD ?? "0/1").split("/").map(Number);
const out: Array<Record<string, unknown>> = [];
for (const row of rows.filter((_, i) => i % shards === shard)) {
	const candidates = row.endpoints.length ? row.endpoints : allKeys;
	const verdicts = await probeWith(row, candidates, "ri.fossantir.main.sample.1");
	const real = verdicts.filter((v) => !v.catchAll);
	if (!real.length && row.endpoints.length)
		for (const alt of ALTERNATE_SAMPLES) verdicts.push(...(await probeWith(row, row.endpoints, alt)));
	out.push({ ...row, resolved: row.endpoints.length > 0, verdicts });
}
writeFileSync(join(OUT, shards > 1 ? `probed.${shard}.json` : "probed.json"), JSON.stringify(out, null, 1));
(globalThis as { __opTraceFlush?: () => void }).__opTraceFlush?.();
console.log(JSON.stringify({ probed: out.length }));
