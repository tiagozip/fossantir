import { statSync } from "node:fs";
import { kvGet, kvSet, migrate } from "../db";
import { assertAccess, rawReadAllowed, READ, WRITE } from "../lib/access";
import { invalidArgument, permissionDenied } from "../lib/conjure";
import { columnStatsOf, isVirtual } from "../lib/dataset-rows";
import {
	branchesOf,
	type DataFile,
	filesOf,
	isDataset,
	onTransactionCommit,
	type Rid,
	schemaOf,
	txnsOf,
} from "../lib/store";
import { latestStream, liveRecords, onStreamAppend } from "../lib/streams";
import { execute, liveStreamFile } from "../query/executor";
import { col, scan } from "../query/plan";
import { json, type Service } from "../router";

const prefix = "/foundry-stats/api";
const statsPath = /^\/stats\/datasets\/([^/]+)\/branches\/([^/]+)$/;
const recentStatsPath = /^\/stats\/recent\/datasets\/([^/]+)\/branches\/([^/]+)$/;
const columnStatsPath =
	/^\/stats\/datasets\/([^/]+)\/branches\/([^/]+)\/columns\/([^/]+)$/;
const recentColumnStatsPath =
	/^\/stats\/recent\/datasets\/([^/]+)\/branches\/([^/]+)\/columns\/([^/]+)$/;
const columnStatsBatchPath = /^\/stats\/batch\/([^/]+)\/branches\/([^/]+)\/columns$/;
const recentColumnStatsBatchPath =
	/^\/stats\/batch\/recent\/datasets\/([^/]+)\/branches\/([^/]+)\/columns$/;
const usagePath = /^\/stats\/usage\/datasets\/([^/]+)$/;
const requestCounts = new Map<Rid, number>();
const computeJobs = new Map<string, ComputeJob>();

const notFound = (datasetRid: Rid) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { datasetRid },
		},
		{ status: 404 },
	);

const datasetOnBranch = (datasetRid: Rid, branch: string) =>
	isDataset(datasetRid) && branchesOf(datasetRid).some((b) => b.id === branch);

const policyDenied = (datasetRid: Rid, branch: string) =>
	rawReadAllowed(datasetRid, branch)
		? undefined
		: permissionDenied("Default:PermissionDenied", {
				resourceRid: datasetRid,
				reason: "row or column policies apply; read through a query instead",
			});

const countRows = (file: DataFile) => {
	const lines = file.content.split("\n").filter(Boolean).length;
	return file.path.endsWith(".csv") ? Math.max(lines - 1, 0) : lines;
};

const committedFiles = (
	datasetRid: Rid,
	branch: string,
	endTransactionRid?: string | null,
) => {
	const committed = txnsOf(datasetRid)
		.filter((t) => t.branchId === branch && t.status === "COMMITTED")
		.sort((a, b) =>
			(b.closedAt ?? b.startedAt).localeCompare(a.closedAt ?? a.startedAt),
		);
	const allowed = endTransactionRid
		? committed.filter((t) => t.rid === endTransactionRid)
		: committed;
	const txnRids = new Set(allowed.map((t) => t.rid));
	return filesOf(datasetRid).filter((f) => txnRids.has(f.transactionRid));
};

const datasetTotals = (
	datasetRid: Rid,
	branch: string,
	endTransactionRid?: string | null,
) => {
	const stream = endTransactionRid
		? undefined
		: latestStream(datasetRid, branch);
	const live = stream && liveStreamFile(stream.viewRid);
	if (live?.rows)
		return {
			rowCount: live.rows,
			sizeInBytes: statSync(live.target).size,
			fileCount: 1,
			live: true,
		};
	const files = committedFiles(datasetRid, branch, endTransactionRid);
	return {
		rowCount: files.reduce((sum, f) => sum + countRows(f), 0),
		sizeInBytes: files.reduce((sum, f) => sum + f.sizeBytes, 0),
		fileCount: files.length,
		live: false,
	};
};

const countRequest = (datasetRid: Rid) =>
	requestCounts.set(datasetRid, (requestCounts.get(datasetRid) ?? 0) + 1);

export const computedStats = async (
	datasetRid: Rid,
	branch: string,
	endTransactionRid?: string | null,
) => {
	const { rowCount, sizeInBytes, live } = datasetTotals(
		datasetRid,
		branch,
		endTransactionRid,
	);
	if (isVirtual(datasetRid)) {
		const fields = schemaOf(datasetRid, branch)?.fields ?? [];
		return { sizeInBytes, ...(await columnStatsOf(datasetRid, fields)) };
	}
	const selectedFiles = committedFiles(datasetRid, branch, endTransactionRid);
	const columnStats: Record<string, { type: string; [key: string]: unknown }> =
		{};
	const streamRecords = live ? liveRecords(datasetRid, branch) : undefined;
	if (streamRecords || selectedFiles.every((file) => file.path.endsWith(".csv"))) {
		const rows: Record<string, string>[] = (streamRecords ?? []).map((record) =>
			Object.fromEntries(
				Object.entries(record.value ?? {}).map(([key, value]) => [
					key,
					value == null
						? ""
						: typeof value === "object"
							? JSON.stringify(value)
							: String(value),
				]),
			),
		);
		for (const file of streamRecords ? [] : selectedFiles) {
			const records: string[][] = [];
			let record: string[] = [];
			let value = "";
			let quoted = false;
			for (let i = 0; i < file.content.length; i++) {
				const char = file.content[i];
				if (char === '"') {
					if (quoted && file.content[i + 1] === '"') {
						value += '"';
						i++;
					} else quoted = !quoted;
					continue;
				}
				if (!quoted && (char === "," || char === "\n" || char === "\r")) {
					record.push(value);
					value = "";
					if (char === ",") continue;
					if (char === "\r" && file.content[i + 1] === "\n") i++;
					if (record.length > 1 || record[0] !== "") records.push(record);
					record = [];
					continue;
				}
				value += char;
			}
			if (value || record.length) records.push([...record, value]);
			const header = records.shift() ?? [];
			for (const next of records)
				rows.push(
					Object.fromEntries(header.map((name, i) => [name, next[i] ?? ""])),
				);
		}
		for (const field of schemaOf(datasetRid, branch)?.fields ?? []) {
			const values = rows
				.map((row) => row[field.name] ?? "")
				.filter((next) => next !== "");
			const common = {
				type: field.type,
				nullCount: rows.length - values.length,
				uniqueCount: new Set(values).size,
			};
			if (!values.length) {
				columnStats[field.name] = {
					type: "emptyColumnStats",
					emptyColumnStats: common,
				};
				continue;
			}
			if (
				[
					"INTEGER",
					"LONG",
					"SHORT",
					"BYTE",
					"FLOAT",
					"DOUBLE",
					"DECIMAL",
				].includes(field.type)
			) {
				const numbers = values.map(Number);
				if (!numbers.every(Number.isFinite)) continue;
				const sum = numbers.reduce((total, next) => total + next, 0);
				const sorted = [...numbers].sort((a, b) => a - b);
				const binCount = Math.min(10, new Set(numbers).size);
				const bins = [];
				if (sorted.length > 0) {
					const itemsPerBin = Math.max(1, Math.ceil(sorted.length / binCount));
					for (let i = 0; i < sorted.length; i += itemsPerBin) {
						const chunk = sorted.slice(i, i + itemsPerBin);
						bins.push({
							leftBound: chunk[0],
							rightBound: chunk[chunk.length - 1],
							ndv: new Set(chunk).size,
						});
					}
				}
				columnStats[field.name] = {
					type: "numericColumnStats",
					numericColumnStats: {
						...common,
						uniqueCount: new Set(numbers).size,
						min: numbers.reduce(
							(min, next) => Math.min(min, next),
							Number.POSITIVE_INFINITY,
						),
						max: numbers.reduce(
							(max, next) => Math.max(max, next),
							Number.NEGATIVE_INFINITY,
						),
						mean: sum / numbers.length,
						equiHeightHistogram: {
							height: sorted.length
								? Math.max(1, Math.ceil(sorted.length / binCount))
								: 0,
							bins,
						},
					},
				};
				continue;
			}
			if (field.type === "STRING") {
				columnStats[field.name] = {
					type: "stringColumnStats",
					stringColumnStats: common,
				};
				continue;
			}
			if (
				field.type === "BOOLEAN" &&
				values.every((next) => next === "true" || next === "false")
			) {
				columnStats[field.name] = {
					type: "booleanColumnStats",
					booleanColumnStats: {
						...common,
						trueCount: values.filter((next) => next === "true").length,
						falseCount: values.filter((next) => next === "false").length,
					},
				};
			}
		}
		return { rowCount: rows.length, sizeInBytes, columnStats };
	}
	return { rowCount, sizeInBytes, columnStats };
};

const exactValue = (value: unknown) =>
	value == null ? null : { type: "exactValue", exactValue: { value } };

const keyOf = (
	datasetRid: Rid,
	branch: string,
	endTransactionRid?: string | null,
	schemaId?: string | null,
) => `${datasetRid}@${branch}@${endTransactionRid ?? ""}@${schemaId ?? ""}`;

type ComputeStatus = "ABSENT" | "PENDING" | "RUNNING" | "SUCCEEDED" | "FAILED";
type ComputeJob = {
	status: ComputeStatus;
	result?: Awaited<ReturnType<typeof computedStats>>;
	error?: string;
	started?: number;
	finished?: number;
	pending?: Promise<void>;
};

const failedResult = (error: string) => ({ type: "failedResult", failedResult: { error } });

const ensureJob = (
	datasetRid: Rid,
	branch: string,
	endTransactionRid?: string | null,
	schemaId?: string | null,
) => computeJobs.get(keyOf(datasetRid, branch, endTransactionRid, schemaId));

const clearJobsForDataset = (datasetRid: Rid) => {
	for (const key of [...computeJobs.keys()]) {
		if (key.startsWith(`${datasetRid}@`)) computeJobs.delete(key);
	}
};

onTransactionCommit(clearJobsForDataset);
onStreamAppend((stream) => clearJobsForDataset(stream.datasetRid));

const startCompute = (
	datasetRid: Rid,
	branch: string,
	endTransactionRid?: string | null,
	schemaId?: string | null,
) => {
	const key = keyOf(datasetRid, branch, endTransactionRid, schemaId);
	const existing = computeJobs.get(key);
	if (existing?.pending) return existing.pending;
	const job: ComputeJob = existing ?? { status: "PENDING" };
	job.status = "PENDING";
	job.error = undefined;
	job.started = Date.now();
	job.finished = undefined;
	job.result = undefined;
	job.pending = (async () => {
		await Promise.resolve();
		job.status = "RUNNING";
		try {
			job.result = await computedStats(datasetRid, branch, endTransactionRid);
			job.status = "SUCCEEDED";
			job.finished = Date.now();
		} catch (error) {
			job.status = "FAILED";
			job.error = error instanceof Error ? error.message : String(error);
			job.finished = Date.now();
		} finally {
			job.pending = undefined;
		}
	})();
	computeJobs.set(key, job);
	return job.pending;
};

const statsValueOf = (entry: unknown) => {
	if (!entry || typeof entry !== "object") return null;
	const value = entry as {
		exactValue?: { value?: unknown };
		approximateGenericValue?: { value?: unknown };
		approximateGaussianValue?: { mean?: unknown };
	};
	return (
		value.exactValue?.value ??
		value.approximateGenericValue?.value ??
		value.approximateGaussianValue?.mean ??
		null
	);
};

const statsV1Result = (stats: Awaited<ReturnType<typeof computedStats>>) => {
	const columns = Object.fromEntries(
		Object.entries(stats.columnStats).map(([name, column]) => {
			const values = column[column.type] as Record<string, unknown>;
			const details: Record<string, unknown> = {
				type: values.type,
				nullCount: exactValue(values.nullCount),
				totalLength: null,
				maxLength: null,
			};
			if (column.type === "booleanColumnStats") {
				details.trueCount = exactValue(values.trueCount);
				details.falseCount = exactValue(values.falseCount);
			}
			if (
				column.type === "stringColumnStats" ||
				column.type === "numericColumnStats"
			) {
				details.uniqueCount = exactValue(values.uniqueCount);
				details.min = exactValue(values.min);
				details.max = exactValue(values.max);
				details.frequentItems = [];
				details.sampleUniqueItems = [];
			}
			if (column.type === "numericColumnStats") {
				details.mean = exactValue(values.mean);
				details.sum = null;
				details.median = null;
				details.variance = null;
				details.distribution = null;
			}
			return [name, { type: column.type, [column.type]: details }];
		}),
	);
	return {
		type: "succeededDatasetResult",
		succeededDatasetResult: {
			stats: {
				rowCount: exactValue(stats.rowCount),
				sizeInBytes: exactValue(stats.sizeInBytes),
				columns,
			},
		},
	};
};

const statsV1Response = (
	datasetRid: Rid,
	branch: string,
	endTransactionRid?: string | null,
	schemaId?: string | null,
) => {
	const job = ensureJob(datasetRid, branch, endTransactionRid, schemaId);
	if (!job) return json({ status: "ABSENT" });
	if (job.status === "FAILED")
		return json({ status: "FAILED", result: failedResult(job.error ?? "stats failed") });
	if (job.status === "SUCCEEDED" && job.result)
		return json({ status: "SUCCEEDED", result: statsV1Result(job.result) });
	return json({ status: job.status });
};

const columnResultOf = (
	datasetRid: Rid,
	branch: string,
	columnName: string,
	endTransactionRid?: string | null,
	schemaId?: string | null,
) => {
	const schema = schemaOf(datasetRid, branch);
	if (!schema?.fields.some((field) => field.name === columnName)) {
		return {
			status: "FAILED",
			result: failedResult(`column not found: ${columnName}`),
		};
	}
	const job = ensureJob(datasetRid, branch, endTransactionRid, schemaId);
	if (!job) return { status: "ABSENT" };
	if (job.status === "FAILED")
		return { status: "FAILED", result: failedResult(job.error ?? "stats failed") };
	if (job.status !== "SUCCEEDED" || !job.result)
		return { status: job.status };
	const stats = job.result.columnStats[columnName];
	if (!stats) {
		return {
			status: "FAILED",
			result: failedResult(`column stats not available: ${columnName}`),
		};
	}
	return {
		status: "SUCCEEDED",
		result: {
			type: "succeededColumnResult",
			succeededColumnResult: { stats },
		},
	};
};

const parseColumnList = async (body: () => Promise<unknown>) => {
	const payload = await body();
	if (Array.isArray(payload)) return payload.map(String);
	if (Array.isArray(payload?.columns)) return payload.columns.map(String);
	return [];
};

const datasetBatch = async (body: () => Promise<unknown>) => {
	const payload = await body();
	const requests = Array.isArray(payload)
		? payload
		: Array.isArray(payload?.requests)
			? payload.requests
			: [];
	return Object.fromEntries(
		requests
			.filter(
				(item) =>
					datasetOnBranch(String(item?.datasetRid ?? ""), String(item?.branch ?? "")) &&
					rawReadAllowed(String(item.datasetRid), String(item.branch)),
			)
			.map((item) => {
				const datasetRid = String(item.datasetRid);
				const branch = String(item.branch);
				const endTransactionRid =
					typeof item.endTransactionRid === "string" ? item.endTransactionRid : null;
				const schemaId = typeof item.schemaId === "string" ? item.schemaId : null;
				countRequest(datasetRid);
				return [
					`${datasetRid}:${branch}:${endTransactionRid ?? ""}:${schemaId ?? ""}`,
					statsV1Response(datasetRid, branch, endTransactionRid, schemaId),
				];
			}),
	);
};

const overlapResponse = async (body: () => Promise<unknown>) => {
	const payload = await body();
	const requests = Array.isArray(payload)
		? payload
		: Array.isArray(payload?.requests)
			? payload.requests
			: [payload];
	return {
		results: await Promise.all(requests.map(async (item) => {
			const left = String(item?.leftColumnName ?? item?.leftColumn ?? "");
			const right = String(item?.rightColumnName ?? item?.rightColumn ?? "");
			const leftRid = String(item?.leftDatasetRid ?? item?.datasetRid ?? "");
			const rightRid = String(item?.rightDatasetRid ?? item?.datasetRid ?? leftRid);
			const values = async (rid: string, column: string, branch: string) => {
				if (!datasetOnBranch(rid, branch) || !schemaOf(rid, branch)?.fields.some((field) => field.name === column))
					return new Set<string>();
				const data = await execute({
					kind: "aggregate",
					input: scan(rid, undefined, branch),
					groupBy: [{ name: "value", expr: col(column) }],
					metrics: [],
				}, { maxRows: 0 });
				return new Set(data.rows.flatMap(([value]) => value == null ? [] : [String(value)]));
			};
			const leftValues = await values(leftRid, left, item?.leftBranch ?? item?.branch ?? "master");
			const rightValues = await values(rightRid, right, item?.rightBranch ?? item?.branch ?? "master");
			const count = [...leftValues].filter((value) => rightValues.has(value)).length;
			return {
				leftColumnName: left,
				rightColumnName: right,
				overlapCount: exactValue(count),
				overlapRatio: exactValue(leftValues.size ? count / leftValues.size : 0),
			};
		})),
	};
};

const svc: Service = {
	name: "foundryStats",
	prefix,
	handle: async ({ path, method, url, body }) => {
		const rest = path.slice(prefix.length);

		const usage = rest.match(usagePath);
		if (method === "GET" && usage) {
			const datasetRid = decodeURIComponent(usage[1]);
			if (!isDataset(datasetRid)) return notFound(datasetRid);
			const txns = txnsOf(datasetRid);
			return json({
				datasetRid,
				statsRequestCount: requestCounts.get(datasetRid) ?? 0,
				branchCount: branchesOf(datasetRid).length,
				transactionCount: txns.length,
				committedTransactionCount: txns.filter((t) => t.status === "COMMITTED")
					.length,
				fileCount: filesOf(datasetRid).length,
			});
		}

		const stats = rest.match(statsPath);
		if (stats) {
			const datasetRid = decodeURIComponent(stats[1]);
			const branch = decodeURIComponent(stats[2]);
			if (!datasetOnBranch(datasetRid, branch)) return notFound(datasetRid);
			const denied = policyDenied(datasetRid, branch);
			if (denied) return denied;
			const endTransactionRid = url.searchParams.get("endTransactionRid");
			const schemaId = url.searchParams.get("schemaId");
			countRequest(datasetRid);
			if (method === "POST") {
				startCompute(datasetRid, branch, endTransactionRid, schemaId);
			}
			return statsV1Response(datasetRid, branch, endTransactionRid, schemaId);
		}

		const recentStats = rest.match(recentStatsPath);
		if (method === "GET" && recentStats) {
			const datasetRid = decodeURIComponent(recentStats[1]);
			const branch = decodeURIComponent(recentStats[2]);
			if (!datasetOnBranch(datasetRid, branch)) return notFound(datasetRid);
			const denied = policyDenied(datasetRid, branch);
			if (denied) return denied;
			const endTransactionRid = url.searchParams.get("endTransactionRid");
			const schemaId = url.searchParams.get("schemaId");
			countRequest(datasetRid);
			return statsV1Response(datasetRid, branch, endTransactionRid, schemaId);
		}

		const columnStats = rest.match(columnStatsPath);
		if (method === "GET" && columnStats) {
			const datasetRid = decodeURIComponent(columnStats[1]);
			const branch = decodeURIComponent(columnStats[2]);
			const columnName = decodeURIComponent(columnStats[3]);
			if (!datasetOnBranch(datasetRid, branch)) return notFound(datasetRid);
			const denied = policyDenied(datasetRid, branch);
			if (denied) return denied;
			countRequest(datasetRid);
			return json(
				columnResultOf(
					datasetRid,
					branch,
					columnName,
					url.searchParams.get("endTransactionRid"),
					url.searchParams.get("schemaId"),
				),
			);
		}

		const recentColumnStats = rest.match(recentColumnStatsPath);
		if (method === "GET" && recentColumnStats) {
			const datasetRid = decodeURIComponent(recentColumnStats[1]);
			const branch = decodeURIComponent(recentColumnStats[2]);
			const columnName = decodeURIComponent(recentColumnStats[3]);
			if (!datasetOnBranch(datasetRid, branch)) return notFound(datasetRid);
			const denied = policyDenied(datasetRid, branch);
			if (denied) return denied;
			countRequest(datasetRid);
			return json(
				columnResultOf(
					datasetRid,
					branch,
					columnName,
					url.searchParams.get("endTransactionRid"),
					url.searchParams.get("schemaId"),
				),
			);
		}

		const batch = rest.match(columnStatsBatchPath);
		if (method === "POST" && batch) {
			const datasetRid = decodeURIComponent(batch[1]);
			const branch = decodeURIComponent(batch[2]);
			if (!datasetOnBranch(datasetRid, branch)) return notFound(datasetRid);
			const denied = policyDenied(datasetRid, branch);
			if (denied) return denied;
			const columns = await parseColumnList(body);
			countRequest(datasetRid);
			return json(
				Object.fromEntries(
					columns.map((columnName) => [
						columnName,
						columnResultOf(datasetRid, branch, columnName, url.searchParams.get("endTransactionRid"), url.searchParams.get("schemaId")),
					]),
				),
			);
		}

		const recentBatch = rest.match(recentColumnStatsBatchPath);
		if (method === "POST" && recentBatch) {
			const datasetRid = decodeURIComponent(recentBatch[1]);
			const branch = decodeURIComponent(recentBatch[2]);
			if (!datasetOnBranch(datasetRid, branch)) return notFound(datasetRid);
			const denied = policyDenied(datasetRid, branch);
			if (denied) return denied;
			const columns = await parseColumnList(body);
			const endTransactionRid = url.searchParams.get("endTransactionRid");
			const schemaId = url.searchParams.get("schemaId");
			countRequest(datasetRid);
			return json(
				Object.fromEntries(
					columns.map((columnName) => [
						columnName,
						columnResultOf(
							datasetRid,
							branch,
							columnName,
							endTransactionRid,
							schemaId,
						),
					]),
				),
			);
		}

		if (method === "POST" && rest === "/stats/batch/stats") {
			const responses = await datasetBatch(body);
			return json(
				Object.fromEntries(
					await Promise.all(
						Object.entries(responses).map(async ([key, response]) => [
							key,
							await response.json(),
						]),
					),
				),
			);
		}

		if (method === "POST" && rest === "/stats/overlap") {
			return json(await overlapResponse(body));
		}

		if (method === "POST" && /^\/computed-stats-v2\/(get|put|get-index|get-v2)$/.test(rest)) {
			const req = await body();
			const { datasetRid, branch, endTransactionRid, schemaId } = req ?? {};
			if (typeof datasetRid !== "string" || typeof branch !== "string" ||
				(endTransactionRid != null && typeof endTransactionRid !== "string") ||
				(schemaId != null && typeof schemaId !== "string")) return invalidArgument();
			if (!datasetOnBranch(datasetRid, branch)) return notFound(datasetRid);
			await assertAccess(datasetRid, rest === "/computed-stats-v2/put" ? WRITE : READ);
			if (rest !== "/computed-stats-v2/put" && rest !== "/computed-stats-v2/get-index") {
				const denied = policyDenied(datasetRid, branch);
				if (denied) return denied;
			}
			const key = JSON.stringify([datasetRid, branch, endTransactionRid ?? null, schemaId ?? null]);
			const namespace = "computed-dataset-index";
			if (rest === "/computed-stats-v2/get-index") {
				const index = await kvGet<Record<string, unknown>>(namespace, key);
				return json({ computedDatasetIndex: index ?? null });
			}
			if (rest === "/computed-stats-v2/put") {
				const index = req.computedDatasetIndex ?? req.index;
				if (!index || typeof index !== "object" || Array.isArray(index))
					return json({ errorCode: "INVALID_ARGUMENT", errorName: "ComputedStatsServiceV2:InvalidDatasetIndex" }, 400);
				await migrate();
				await kvSet(namespace, key, index);
				return new Response(null, { status: 204 });
			}
			countRequest(datasetRid);
			return json({ computedDatasetStats: await computedStats(datasetRid, branch, endTransactionRid) });
		}

		return undefined;
	},
};

export default svc;
export { keyOf, startCompute, statsV1Result, statsValueOf, computeJobs };
