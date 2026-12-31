import { kvGet } from "../db";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { WRITE } from "../lib/access";
import { assertJobAccess } from "../lib/spark-job-access";
import { reporterGet, reporterUpdate } from "../lib/spark-reporter-store";
import { json, type Service } from "../router";
import { runs } from "./job-tracker";
import type { SparkRunReport } from "./spark-reporter";

const prefix = "/spark-reporter/api/metrics";
const DRIVER = "driver";
const MAX_JFR_BYTES = 8 * 1024 * 1024;
const JFR_MAGIC = [0x46, 0x4c, 0x52, 0x00];

export type ThreadStackTrace = {
	threadId: number;
	threadName: string;
	threadState: string;
	holdingLocks: string[];
	stackTrace: string[];
};

type Diagnostics = {
	stackTraces?: Record<string, { capturedAt: number; stackTraces: ThreadStackTrace[] }>;
	driverJstack?: { capturedAt: number; text: string };
	memoryHistogram?: { capturedAt: number; text: string };
	jfr?: Record<string, { capturedAt: number; size: number }>;
};

type HistogramRow = { instances: number; bytes: number; className: string };

const locatorOf = (jobId: string) => (jobId.startsWith("ri.") ? jobId.split(".").slice(4).join(".") : jobId);
const withoutAttempt = (jobId: string) => jobId.replace(/\.\d+$/, "");
const diagnosticsKey = (jobId: string) => `diagnostics:${jobId}`;
const jfrKey = (jobId: string, executorId: string) => `jfr:${jobId}:${executorId}`;
const notFound = (errorName: string, parameters: Record<string, unknown>) => resourceNotFound(errorName, parameters);

const reportFor = async (jobId: string) => {
	const reports = (await kvGet<SparkRunReport[]>("spark-reporter", "applications")) ?? [];
	return reports.find((entry) => entry.applicationId === jobId) ?? reports.find((entry) => entry.applicationId === withoutAttempt(jobId));
};

const runFor = (jobId: string) =>
	runs().find((entry) => entry.jobId === jobId || locatorOf(entry.jobId) === jobId || locatorOf(entry.jobId) === withoutAttempt(jobId));

const diagnosticsFor = async (jobId: string) => {
	const exact = await reporterGet<Diagnostics>(diagnosticsKey(jobId));
	if (exact) return { key: jobId, diagnostics: exact };
	const base = withoutAttempt(jobId);
	if (base === jobId) return undefined;
	const fallback = await reporterGet<Diagnostics>(diagnosticsKey(base));
	return fallback ? { key: base, diagnostics: fallback } : undefined;
};

const numeric = new Intl.Collator([], { numeric: true });

const executorIds = (report: SparkRunReport | undefined, diagnostics: Diagnostics | undefined) =>
	[
		...new Set([
			...(report?.tasks ?? []).map((task) => task.executorId),
			...Object.keys(diagnostics?.stackTraces ?? {}),
			...Object.keys(diagnostics?.jfr ?? {}),
		]),
	]
		.filter((id) => id !== DRIVER)
		.sort((a, b) => numeric.compare(a, b));

const tracesFor = (diagnostics: Diagnostics | undefined, executorId: string) => {
	const captured = diagnostics?.stackTraces && Object.hasOwn(diagnostics.stackTraces, executorId)
		? diagnostics.stackTraces[executorId]
		: undefined;
	if (captured) return captured.stackTraces;
	if (executorId === DRIVER && diagnostics?.driverJstack) return parseJstack(diagnostics.driverJstack.text);
	return undefined;
};

export const parseJstack = (text: string): ThreadStackTrace[] => {
	const threads: ThreadStackTrace[] = [];
	let current: ThreadStackTrace | undefined;
	let index = 0;
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trim();
		const header = /^"((?:[^"\\]|\\.)*)"(.*)$/.exec(line);
		if (header) {
			index += 1;
			const id = /#(\d+)/.exec(header[2]);
			current = {
				threadId: id ? Number(id[1]) : -index,
				threadName: header[1],
				threadState: "UNKNOWN",
				holdingLocks: [],
				stackTrace: [],
			};
			threads.push(current);
			continue;
		}
		if (!current) continue;
		const state = /^java\.lang\.Thread\.State: ([A-Z_]+)/.exec(line);
		if (state) {
			current.threadState = state[1];
			continue;
		}
		if (line.startsWith("at ")) {
			current.stackTrace.push(line.slice(3));
			continue;
		}
		const lock = /^- locked <([^>]+)> \(a ([^)]+)\)/.exec(line);
		if (lock) {
			current.holdingLocks.push(`${lock[2]}@${lock[1]}`);
			continue;
		}
		const ownable = /^- <([^>]+)> \(a ([^)]+)\)/.exec(line);
		if (ownable) current.holdingLocks.push(`${ownable[2]}@${ownable[1]}`);
	}
	return threads;
};

const parseThread = (value: unknown): ThreadStackTrace | undefined => {
	if (!value || typeof value !== "object") return undefined;
	const entry = value as Record<string, unknown>;
	if (typeof entry.threadId !== "number" || !Number.isSafeInteger(entry.threadId) || typeof entry.threadName !== "string" || typeof entry.threadState !== "string") return undefined;
	const holdingLocks = entry.holdingLocks ?? [];
	const stackTrace = entry.stackTrace ?? [];
	if (!Array.isArray(holdingLocks) || !holdingLocks.every((lock) => typeof lock === "string")) return undefined;
	if (!Array.isArray(stackTrace) || !stackTrace.every((frame) => typeof frame === "string")) return undefined;
	return { threadId: entry.threadId, threadName: entry.threadName, threadState: entry.threadState, holdingLocks, stackTrace };
};

export const parseHistogram = (text: string): HistogramRow[] =>
	text.split(/\r?\n/).flatMap((line) => {
		const match = /^\s*\d+:\s+(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
		return match ? [{ instances: Number(match[1]), bytes: Number(match[2]), className: match[3] }] : [];
	});

export const renderHistogram = (rows: HistogramRow[]) => {
	const sorted = [...rows].sort((a, b) => b.bytes - a.bytes || a.className.localeCompare(b.className));
	const instances = sorted.reduce((sum, row) => sum + row.instances, 0);
	const bytes = sorted.reduce((sum, row) => sum + row.bytes, 0);
	const lines = sorted.map(
		(row, index) => `${`${index + 1}:`.padStart(5)} ${String(row.instances).padStart(14)} ${String(row.bytes).padStart(14)}  ${row.className}`,
	);
	return [" num     #instances         #bytes  class name", "-".repeat(55), ...lines, `Total ${String(instances).padStart(14)} ${String(bytes).padStart(14)}`].join("\n");
};

const textBody = async (req: Request) => {
	const raw = await req.text();
	if (!(req.headers.get("content-type") ?? "").includes("json")) return raw;
	try {
		return JSON.parse(raw) as unknown;
	} catch {
		return undefined;
	}
};

const ensureJob = async (jobId: string) => {
	const [report, found] = await Promise.all([reportFor(jobId), diagnosticsFor(jobId)]);
	const run = runFor(jobId);
	return { report, found, known: !!(report || found || run) };
};

const updateDiagnostics = (jobId: string, update: (value: Diagnostics) => Diagnostics) =>
	reporterUpdate<Diagnostics>(diagnosticsKey(jobId), {}, update);

const putStackTraces = async (req: Request, jobId: string, executorId: string) => {
	const body = await textBody(req);
	const threads =
		typeof body === "string"
			? parseJstack(body)
			: Array.isArray((body as { stackTraces?: unknown })?.stackTraces)
				? (body as { stackTraces: unknown[] }).stackTraces.map(parseThread)
				: undefined;
	if (!threads?.length || threads.some((thread) => !thread)) return invalidArgument("SparkReporter:InvalidStackTraces", { jobId, executorId });
	const stackTraces = threads as ThreadStackTrace[];
	await updateDiagnostics(jobId, (value) => ({ ...value, stackTraces: { ...value.stackTraces, [executorId]: { capturedAt: Date.now(), stackTraces } } }));
	return json({ executorId, threadCount: stackTraces.length });
};

const putDriverJstack = async (req: Request, jobId: string) => {
	const body = await textBody(req);
	if (typeof body !== "string" || !parseJstack(body).length) return invalidArgument("SparkReporter:InvalidJstack", { jobId });
	await updateDiagnostics(jobId, (value) => ({ ...value, driverJstack: { capturedAt: Date.now(), text: body } }));
	return json({ executorId: DRIVER, threadCount: parseJstack(body).length });
};

const putHistogram = async (req: Request, jobId: string) => {
	const body = await textBody(req);
	if (typeof body !== "string" || !parseHistogram(body).length) return invalidArgument("SparkReporter:InvalidMemoryHistogram", { jobId });
	await updateDiagnostics(jobId, (value) => ({ ...value, memoryHistogram: { capturedAt: Date.now(), text: body } }));
	return json({ classCount: parseHistogram(body).length });
};

const putJfr = async (req: Request, jobId: string, executorId: string) => {
	const bytes = new Uint8Array(await req.arrayBuffer());
	if (bytes.length > MAX_JFR_BYTES) return invalidArgument("SparkReporter:JfrTooLarge", { jobId, executorId, maxBytes: MAX_JFR_BYTES });
	if (bytes.length < JFR_MAGIC.length || JFR_MAGIC.some((byte, index) => bytes[index] !== byte))
		return invalidArgument("SparkReporter:InvalidJfr", { jobId, executorId });
	await reporterUpdate(jfrKey(jobId, executorId), "", () => Buffer.from(bytes).toString("base64"));
	await updateDiagnostics(jobId, (value) => ({ ...value, jfr: { ...value.jfr, [executorId]: { capturedAt: Date.now(), size: bytes.length } } }));
	return json({ executorId, size: bytes.length });
};

const getJfr = async (jobId: string, executorId: string) => {
	const { found, known } = await ensureJob(jobId);
	if (!known) return notFound("SparkReporter:JobNotFound", { jobId });
	const key = found?.key ?? jobId;
	const data = found?.diagnostics.jfr?.[executorId] ? await reporterGet<string>(jfrKey(key, executorId)) : undefined;
	if (!data) return notFound("SparkReporter:JfrNotFound", { jobId, executorId });
	return new Response(Buffer.from(data, "base64"), {
		headers: { "content-type": "application/octet-stream", "content-disposition": `attachment; filename="${encodeURIComponent(key)}.${encodeURIComponent(executorId)}.jfr"` },
	});
};

const getTraces = async (jobId: string, executorId: string) => {
	const { found, known } = await ensureJob(jobId);
	if (!known) return notFound("SparkReporter:JobNotFound", { jobId });
	const stackTraces = tracesFor(found?.diagnostics, executorId);
	if (!stackTraces) return notFound("SparkReporter:StackTracesNotFound", { jobId, executorId });
	return json({ stackTraces });
};

const getAllTraces = async (jobId: string) => {
	const { report, found, known } = await ensureJob(jobId);
	if (!known) return notFound("SparkReporter:JobNotFound", { jobId });
	const ids = [DRIVER, ...executorIds(report, found?.diagnostics)];
	return json(
		Object.fromEntries(
			ids.map((id) => {
				const stackTraces = tracesFor(found?.diagnostics, id);
				return [
					id,
					stackTraces
						? { type: "executorStackTraces", executorStackTraces: { stackTraces } }
						: { type: "error", error: { errorCode: "NOT_FOUND", errorName: "SparkReporter:StackTracesNotFound", parameters: { jobId, executorId: id } } },
				];
			}),
		),
	);
};

export default {
	name: "spark-reporter-metrics",
	prefix,
	async handle({ path, method, req }) {
		let parts: string[];
		try {
			parts = path.slice(prefix.length).split("/").slice(1).map(decodeURIComponent);
		} catch {
			return invalidArgument();
		}
		const [kind, rawJob, third, fourth] = parts;
		if (!rawJob) return undefined;
		const jobId = locatorOf(rawJob);
		await assertJobAccess(jobId, method === "GET" ? undefined : WRITE);
		if (kind === "executors" && parts.length === 2 && method === "GET") {
			const { report, found, known } = await ensureJob(jobId);
			if (!known) return notFound("SparkReporter:JobNotFound", { jobId });
			return json(executorIds(report, found?.diagnostics));
		}
		if (kind === "memory-histogram" && parts.length === 2) {
			if (method === "PUT") return putHistogram(req, jobId);
			if (method !== "GET") return undefined;
			const { found, known } = await ensureJob(jobId);
			if (!known) return notFound("SparkReporter:JobNotFound", { jobId });
			const histogram = found?.diagnostics.memoryHistogram;
			if (!histogram) return notFound("SparkReporter:MemoryHistogramNotFound", { jobId });
			return json(renderHistogram(parseHistogram(histogram.text)));
		}
		if (kind === "stack-trace" && parts.length === 2 && method === "GET") return getAllTraces(jobId);
		if (kind === "stack-trace" && parts.length === 3 && third === "driver-jstack") {
			if (method === "PUT") return putDriverJstack(req, jobId);
			if (method !== "GET") return undefined;
			const { found, known } = await ensureJob(jobId);
			if (!known) return notFound("SparkReporter:JobNotFound", { jobId });
			const jstack = found?.diagnostics.driverJstack;
			if (!jstack) return notFound("SparkReporter:JstackNotFound", { jobId });
			return json({ stackTraces: parseJstack(jstack.text) });
		}
		if (kind === "stack-trace" && parts.length === 3 && third) {
			if (method === "PUT") return putStackTraces(req, jobId, third);
			if (method === "GET") return getTraces(jobId, third);
			return undefined;
		}
		if (kind === "jfr" && ((parts.length === 3 && third === DRIVER) || (parts.length === 4 && third === "executor" && fourth))) {
			const executorId = parts.length === 3 ? DRIVER : fourth;
			if (method === "PUT") return putJfr(req, jobId, executorId);
			if (method === "GET") return getJfr(jobId, executorId);
		}
		return undefined;
	},
} satisfies Service;
