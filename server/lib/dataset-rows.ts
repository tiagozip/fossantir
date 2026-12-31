import { execute } from "../query/executor";
import { col, limit, scan } from "../query/plan";
import { unionInputsOf } from "./dataset-view-store";
import { currentUser } from "./current-user";
import { accessFor } from "./rlp-eval";
import { type Field, schemaOf, sourceOf } from "./store";

const COUNT_TTL_MS = 60_000;
const counts = new Map<
	string,
	{ at: number; value: number; pending?: Promise<number> }
>();

const numericTypes = new Set([
	"INTEGER",
	"LONG",
	"SHORT",
	"BYTE",
	"FLOAT",
	"DOUBLE",
	"DECIMAL",
]);

export const isVirtual = (datasetRid: string, branchId = "master") =>
	sourceOf(datasetRid) !== undefined || unionInputsOf(datasetRid, branchId) !== undefined;

export const restrictedRead = (datasetRid: string, branchId = "master") =>
	accessFor([datasetRid], datasetRid, branchId) !== undefined;

export const viewerKey = (datasetRid: string, branchId = "master") =>
	restrictedRead(datasetRid, branchId) ? currentUser().id : "";

const countKey = (datasetRid: string, branchId: string) =>
	`${datasetRid}@${branchId}@${viewerKey(datasetRid, branchId)}`;

export const rowCountOf = async (datasetRid: string, branchId = "master") => {
	const key = countKey(datasetRid, branchId);
	const cached = counts.get(key);
	if (cached && Date.now() - cached.at < COUNT_TTL_MS) return cached.value;
	if (cached?.pending) return cached.pending;
	const pending = execute(
		{
			kind: "aggregate",
			input: scan(datasetRid),
			groupBy: [],
			metrics: [{ name: "n", fn: "count" }],
		},
		{ branchId },
	)
		.then((result) => Number(result.rows[0]?.[0] ?? 0))
		.catch(() => cached?.value ?? 0)
		.then((value) => {
			counts.set(key, { at: Date.now(), value });
			return value;
		});
	counts.set(key, {
		at: cached?.at ?? 0,
		value: cached?.value ?? 0,
		pending,
	});
	return pending;
};

export const cachedRowCount = (datasetRid: string, branchId = "master") => {
	const cached = counts.get(countKey(datasetRid, branchId));
	if (!cached || Date.now() - cached.at >= COUNT_TTL_MS)
		rowCountOf(datasetRid, branchId).catch(() => undefined);
	return cached?.value ?? 0;
};

export type NullPercentage = { column: string; percentNull: number };

export const nullPercentagesOf = async (
	datasetRid: string,
	branchId = "master",
	columns?: string[],
): Promise<{ rows: number; columns: NullPercentage[] }> => {
	const names =
		columns?.length
			? columns
			: (schemaOf(datasetRid, branchId)?.fields ?? []).map((f) => f.name);
	if (!names.length) return { rows: 0, columns: [] };
	const result = await execute(
		{
			kind: "aggregate",
			input: scan(datasetRid),
			groupBy: [],
			metrics: [
				{ name: "__rows", fn: "count" },
				...names.map((name, index) => ({
					name: `__null_${index}`,
					fn: "percentNull" as const,
					expr: col(name),
				})),
			],
		},
		{ branchId },
	);
	const row = result.rows[0] ?? [];
	return {
		rows: Number(row[0] ?? 0),
		columns: names.map((name, index) => ({
			column: name,
			percentNull: Number(row[index + 1] ?? 0),
		})),
	};
};

const text = (value: unknown) =>
	value === null || value === undefined ? "" : String(value);

export const previewRows = async (datasetRid: string, rows = 1000, branchId = "master") => {
	const result = await execute(limit(scan(datasetRid), rows), { branchId });
	return {
		columns: result.columns.map((c) => c.name),
		rows: result.rows.map((row) => row.map(text)),
	};
};

const computeColumnStats = async (datasetRid: string, fields: Field[]) => {
	const plain = fields.filter(
		(field) => field.type === "STRING" || numericTypes.has(field.type),
	);
	const metrics = plain.flatMap((field, index) => {
		const base = [
			{ name: `n${index}`, fn: "nullCount" as const, expr: col(field.name) },
			{
				name: `u${index}`,
				fn: "distinct" as const,
				expr: col(field.name),
			},
		];
		if (numericTypes.has(field.type))
			return [
				...base,
				{ name: `lo${index}`, fn: "min" as const, expr: col(field.name) },
				{ name: `hi${index}`, fn: "max" as const, expr: col(field.name) },
				{ name: `avg${index}`, fn: "avg" as const, expr: col(field.name) },
			];
		return base;
	});
	const result = await execute({
		kind: "aggregate",
		input: scan(datasetRid),
		groupBy: [],
		metrics: [{ name: "__rows", fn: "count" }, ...metrics],
	});
	const row = result?.rows[0] ?? [];
	const at = (name: string) => {
		const index = result?.columns.findIndex((c) => c.name === name) ?? -1;
		return index < 0 ? null : row[index];
	};
	const columnStats: Record<string, { type: string; [key: string]: unknown }> =
		{};
	const rowCount = Number(at("__rows") ?? 0);
	plain.forEach((field, index) => {
		const nullCount = Number(at(`n${index}`) ?? 0);
		const common = {
			type: field.type,
			nullCount,
			uniqueCount: Number(at(`u${index}`) ?? 0),
		};
		if (nullCount >= rowCount) {
			columnStats[field.name] = {
				type: "emptyColumnStats",
				emptyColumnStats: common,
			};
			return;
		}
		if (numericTypes.has(field.type)) {
			columnStats[field.name] = {
				type: "numericColumnStats",
				numericColumnStats: {
					...common,
					min: Number(at(`lo${index}`)),
					max: Number(at(`hi${index}`)),
					mean: Number(at(`avg${index}`)),
				},
			};
			return;
		}
		columnStats[field.name] = {
			type: "stringColumnStats",
			stringColumnStats: common,
		};
	});
	return { rowCount, columnStats };
};

type ColumnStats = Awaited<ReturnType<typeof computeColumnStats>>;
const STATS_TTL_MS = 600_000;
const statsCache = new Map<
	string,
	{ at: number; value: Promise<ColumnStats> }
>();

export const columnStatsOf = (datasetRid: string, fields: Field[]) => {
	const key = `${datasetRid}|${viewerKey(datasetRid)}`;
	const cached = statsCache.get(key);
	if (cached && Date.now() - cached.at < STATS_TTL_MS) return cached.value;
	const value = computeColumnStats(datasetRid, fields);
	statsCache.set(key, { at: Date.now(), value });
	value.catch(() => statsCache.delete(key));
	return value;
};
