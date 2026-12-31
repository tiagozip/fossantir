import { AsyncLocalStorage } from "async_hooks";
import { timingSafeEqual } from "crypto";
import { databaseReady, poolConfig } from "../db";
import { flushState } from "./store";

const requestContext = new AsyncLocalStorage<{ id: string }>();

export const currentRequestId = () => requestContext.getStore()?.id;

export const withRequestId = <T>(id: string, run: () => T) =>
	requestContext.run({ id }, run);

export const requestIdFor = (req: Request) => {
	const incoming = req.headers.get("x-request-id") ?? "";
	return /^[A-Za-z0-9._-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
};

export const logJson = () =>
	(process.env.FOSSANTIR_LOG_FORMAT ??
		(process.env.NODE_ENV === "production" ? "json" : "text")) === "json";

export const logLine = (
	level: "info" | "warn" | "error",
	message: string,
	fields: Record<string, unknown> = {},
) => {
	const requestId = currentRequestId();
	const line = logJson()
		? JSON.stringify({
				ts: new Date().toISOString(),
				level,
				message,
				...(requestId ? { requestId } : {}),
				...fields,
			})
		: `[${level}] ${message}${requestId ? ` request=${requestId}` : ""}${Object.keys(fields).length ? ` ${JSON.stringify(fields)}` : ""}`;
	(level === "error" ? console.error : console.log)(line);
};

const BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

const requestCounts = new Map<string, number>();
const durationBuckets = new Array<number>(BUCKETS.length + 1).fill(0);
let durationSum = 0;
let durationCount = 0;
let inFlight = 0;
let rateLimited = 0;
let unhandledRejections = 0;
const startedAt = Date.now() / 1000;
let draining = false;

export const isDraining = () => draining;
export const startDraining = () => {
	draining = true;
};
export const inFlightCount = () => inFlight;
export const countRateLimited = () => {
	rateLimited++;
};
export const countUnhandledRejection = () => {
	unhandledRejections++;
};

export const beginRequest = () => {
	inFlight++;
	const started = performance.now();
	return (method: string, status: number) => {
		inFlight--;
		const seconds = (performance.now() - started) / 1000;
		const key = `${method}\u0000${status}`;
		requestCounts.set(key, (requestCounts.get(key) ?? 0) + 1);
		durationSum += seconds;
		durationCount++;
		const index = BUCKETS.findIndex((bound) => seconds <= bound);
		for (let i = index === -1 ? BUCKETS.length : index; i <= BUCKETS.length; i++)
			durationBuckets[i]++;
		return seconds;
	};
};

export const resetMetrics = () => {
	requestCounts.clear();
	durationBuckets.fill(0);
	durationSum = 0;
	durationCount = 0;
	rateLimited = 0;
	unhandledRejections = 0;
};

export const renderMetrics = async () => {
	const out: string[] = [];
	const metric = (name: string, type: string, help: string) => {
		out.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`);
	};
	metric("fossantir_http_requests_total", "counter", "http requests by method and status");
	for (const [key, count] of [...requestCounts].sort()) {
		const [method, status] = key.split("\u0000");
		out.push(`fossantir_http_requests_total{method="${method}",status="${status}"} ${count}`);
	}
	metric("fossantir_http_request_duration_seconds", "histogram", "http request latency");
	for (const [i, bound] of BUCKETS.entries())
		out.push(`fossantir_http_request_duration_seconds_bucket{le="${bound}"} ${durationBuckets[i]}`);
	out.push(
		`fossantir_http_request_duration_seconds_bucket{le="+Inf"} ${durationBuckets[BUCKETS.length]}`,
		`fossantir_http_request_duration_seconds_sum ${durationSum}`,
		`fossantir_http_request_duration_seconds_count ${durationCount}`,
	);
	metric("fossantir_http_in_flight", "gauge", "requests currently being handled");
	out.push(`fossantir_http_in_flight ${inFlight}`);
	metric("fossantir_rate_limited_total", "counter", "requests refused by a rate limit");
	out.push(`fossantir_rate_limited_total ${rateLimited}`);
	metric("fossantir_unhandled_rejections_total", "counter", "promise rejections nobody handled");
	out.push(`fossantir_unhandled_rejections_total ${unhandledRejections}`);
	const flush = flushState();
	metric("fossantir_store_flush_ok", "gauge", "1 when the last store flush committed");
	out.push(`fossantir_store_flush_ok ${flush.ok ? 1 : 0}`);
	metric("fossantir_store_flush_failures_total", "counter", "store flushes that rolled back");
	out.push(`fossantir_store_flush_failures_total ${flush.failures}`);
	const pingStarted = performance.now();
	const up = await databaseReady();
	metric("fossantir_db_up", "gauge", "1 when the database answers");
	out.push(`fossantir_db_up ${up ? 1 : 0}`);
	metric("fossantir_db_ping_seconds", "gauge", "latency of a select 1");
	out.push(`fossantir_db_ping_seconds ${(performance.now() - pingStarted) / 1000}`);
	metric("fossantir_db_pool_max_connections", "gauge", "configured pool size");
	out.push(`fossantir_db_pool_max_connections ${poolConfig().max}`);
	metric("fossantir_process_resident_memory_bytes", "gauge", "resident memory");
	out.push(`fossantir_process_resident_memory_bytes ${process.memoryUsage().rss}`);
	metric("fossantir_process_start_time_seconds", "gauge", "process start time");
	out.push(`fossantir_process_start_time_seconds ${startedAt}`);
	return `${out.join("\n")}\n`;
};

export const metricsTokenMatches = (req: Request) => {
	const token = process.env.FOSSANTIR_METRICS_TOKEN;
	if (!token) return false;
	const given = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? "";
	const a = Buffer.from(given);
	const b = Buffer.from(token);
	return a.length === b.length && timingSafeEqual(a, b);
};

const plain = (body: string, status: number, type = "text/plain; charset=utf-8") =>
	new Response(body, {
		status,
		headers: { "content-type": type, "cache-control": "no-store" },
	});

export const probeResponse = async (path: string, method: string) => {
	if (path !== "/healthz" && path !== "/readyz") return undefined;
	if (method !== "GET" && method !== "HEAD")
		return plain("method not allowed", 405);
	if (path === "/healthz") return plain(method === "HEAD" ? "" : "ok\n", 200);
	const database = await databaseReady();
	const flush = flushState().ok;
	const ready = database && flush && !draining;
	return plain(
		JSON.stringify({
			status: ready ? "ready" : "not ready",
			checks: { database, flush, draining },
		}),
		ready ? 200 : 503,
		"application/json; charset=utf-8",
	);
};

const cappedTypes = /^(application\/(json|[a-z.+-]+\+json|x-www-form-urlencoded)|text\/)/i;

export const jsonBodyLimit = () =>
	Number(process.env.FOSSANTIR_MAX_JSON_BODY_BYTES ?? 8 * 1024 * 1024);

export const uploadBodyLimit = () =>
	Number(process.env.FOSSANTIR_MAX_UPLOAD_BYTES ?? 32 * 1024 * 1024);

export const tooLarge = (limit: number) =>
	new Response(
		JSON.stringify({
			errorCode: "INVALID_ARGUMENT",
			errorName: "Default:RequestEntityTooLarge",
			errorInstanceId: crypto.randomUUID(),
			parameters: { maxBytes: limit },
		}),
		{ status: 413, headers: { "content-type": "application/json" } },
	);

export const limitBody = async (req: Request): Promise<Request | Response> => {
	if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS" || !req.body)
		return req;
	const capped = cappedTypes.test(req.headers.get("content-type") ?? "");
	const limit = capped ? jsonBodyLimit() : uploadBodyLimit();
	const declared = Number(req.headers.get("content-length"));
	if (req.headers.has("content-length") && Number.isFinite(declared))
		return declared > limit ? tooLarge(limit) : req;
	if (!capped) return req;
	const reader = req.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > limit) {
			await reader.cancel();
			return tooLarge(limit);
		}
		chunks.push(value);
	}
	return new Request(req.url, {
		method: req.method,
		headers: req.headers,
		body: new Blob(chunks),
	});
};

const UNAVAILABLE_CODES = new Set([
	"ERR_POSTGRES_CONNECTION_CLOSED",
	"ERR_POSTGRES_CONNECTION_TIMEOUT",
	"ERR_POSTGRES_IDLE_TIMEOUT",
	"ERR_POSTGRES_LIFETIME_TIMEOUT",
	"ECONNREFUSED",
	"ECONNRESET",
	"57P01",
	"57P02",
	"57P03",
	"53300",
	"3D000",
]);

export const isDatabaseUnavailable = (error: unknown) => {
	const record = error as {
		code?: string;
		errno?: string;
		name?: string;
		message?: string;
	} | null;
	if (
		UNAVAILABLE_CODES.has(record?.code ?? "") ||
		UNAVAILABLE_CODES.has(record?.errno ?? "")
	)
		return true;
	return (
		record?.name === "PostgresError" &&
		/failed to connect|connection (closed|terminated|refused)|ECONNREFUSED/i.test(
			record.message ?? "",
		)
	);
};

export const unavailableResponse = () =>
	new Response(
		JSON.stringify({
			errorCode: "UNAVAILABLE",
			errorName: "Default:ServiceUnavailable",
			errorInstanceId: crypto.randomUUID(),
			parameters: { message: "the database is unavailable, retry shortly" },
		}),
		{
			status: 503,
			headers: { "content-type": "application/json", "retry-after": "2" },
		},
	);

export const SECURITY_HEADERS: Record<string, string> = {
	"x-content-type-options": "nosniff",
	"referrer-policy": "same-origin",
	"x-frame-options": "SAMEORIGIN",
};

export const decorate = (res: Response, id: string) => {
	const apply = (target: Response) => {
		target.headers.set("x-request-id", id);
		for (const [name, value] of Object.entries(SECURITY_HEADERS))
			if (!target.headers.has(name)) target.headers.set(name, value);
		return target;
	};
	try {
		return apply(res);
	} catch {
		return apply(new Response(res.body, res));
	}
};
