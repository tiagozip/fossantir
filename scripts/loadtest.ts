const origin = process.env.LOAD_ORIGIN ?? "http://localhost:5173";
const cookie = process.env.LOAD_COOKIE ?? "";
const concurrency = Number(process.env.LOAD_CONCURRENCY ?? 50);
const seconds = Number(process.env.LOAD_SECONDS ?? 10);
const maxP99Ms = Number(process.env.LOAD_MAX_P99_MS ?? 250);
const maxErrorRate = Number(process.env.LOAD_MAX_ERROR_RATE ?? 0);
const minRps = Number(process.env.LOAD_MIN_RPS ?? 1000);

const targets = (
	process.env.LOAD_PATHS ??
	"/healthz,/readyz,/multipass/api/users/current,/fossantir/api/health"
).split(",");

const latencies: number[] = [];
let errors = 0;
let sent = 0;
const deadline = Date.now() + seconds * 1000;

const worker = async (index: number) => {
	for (let i = index; Date.now() < deadline; i += concurrency) {
		const path = targets[i % targets.length];
		const started = performance.now();
		sent++;
		try {
			const response = await fetch(`${origin}${path}`, { headers: cookie ? { cookie } : {} });
			await response.arrayBuffer();
			if (!response.ok) errors++;
		} catch {
			errors++;
		}
		latencies.push(performance.now() - started);
	}
};

const started = performance.now();
await Promise.all(Array.from({ length: concurrency }, (_, index) => worker(index)));
const elapsed = (performance.now() - started) / 1000;
latencies.sort((a, b) => a - b);
const at = (quantile: number) => latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * quantile))] ?? 0;
const rps = sent / elapsed;
const errorRate = errors / Math.max(1, sent);
const result = {
	requests: sent,
	seconds: Number(elapsed.toFixed(1)),
	rps: Math.round(rps),
	p50Ms: Number(at(0.5).toFixed(1)),
	p95Ms: Number(at(0.95).toFixed(1)),
	p99Ms: Number(at(0.99).toFixed(1)),
	errorRate,
	thresholds: { maxP99Ms, maxErrorRate, minRps, concurrency },
};
console.log(JSON.stringify(result));
const failures = [
	...(at(0.99) > maxP99Ms ? [`p99 ${at(0.99).toFixed(1)}ms is over ${maxP99Ms}ms`] : []),
	...(errorRate > maxErrorRate ? [`error rate ${errorRate} is over ${maxErrorRate}`] : []),
	...(rps < minRps ? [`${Math.round(rps)} rps is under ${minRps}`] : []),
];
if (failures.length) {
	console.error(failures.join("\n"));
	process.exit(1);
}
