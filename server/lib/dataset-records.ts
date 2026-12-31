import { DEFAULT_LIMIT, type Executed, execute } from "../query/executor";
import {
	type Expr,
	and,
	col,
	filter,
	limit,
	or,
	type Plan,
	scan,
} from "../query/plan";
import { parseCsv } from "./csv";
import { isVirtual, restrictedRead, viewerKey } from "./dataset-rows";
import { filesOf, type Field, schemaOf } from "./store";

export type Record_ = Record<string, string>;

const CACHE_TTL_MS = 15_000;
const cache = new Map<string, { at: number; rows: Record_[] }>();

const numericTypes = new Set([
	"INTEGER",
	"LONG",
	"SHORT",
	"BYTE",
	"FLOAT",
	"DOUBLE",
	"DECIMAL",
]);

const textOf = (value: unknown, field?: Field) => {
	if (value === null || value === undefined) return "";
	const text = String(value);
	if (
		field?.type.toUpperCase() === "TIMESTAMP" &&
		/^\d{4}-\d\d-\d\d \d\d:\d\d/.test(text)
	)
		return `${text.replace(" ", "T")}Z`;
	return text;
};

export const csvRecords = (content: string): Record_[] => {
	const [header = [], ...lines] = parseCsv(content);
	return lines.map((cells) =>
		Object.fromEntries(header.map((name, i) => [name, cells[i] ?? ""])),
	);
};

export const rawFileRecords = (datasetRid: string): Record_[] =>
	filesOf(datasetRid)
		.filter((file) => file.path.endsWith(".csv"))
		.flatMap((file) => csvRecords(file.content));

export const fileRecords = (datasetRid: string): Record_[] =>
	restrictedRead(datasetRid) ? [] : rawFileRecords(datasetRid);

const recordsFrom = (datasetRid: string, result: Executed): Record_[] => {
	const byName = new Map(
		(schemaOf(datasetRid)?.fields ?? []).map((field) => [field.name, field]),
	);
	return result.rows.map((values) =>
		Object.fromEntries(
			result.columns.map((column, i) => [
				column.name,
				textOf(values[i], byName.get(column.name)),
			]),
		),
	);
};

const run = async (datasetRid: string, plan: Plan, branchId?: string) =>
	recordsFrom(datasetRid, await execute(plan, { maxRows: 0, branchId }));

const plannedRead = (datasetRid: string, branchId?: string) =>
	isVirtual(datasetRid) || branchId !== undefined || restrictedRead(datasetRid);

const cacheKey = (datasetRid: string) => `${datasetRid}|${viewerKey(datasetRid)}`;

const fetchVirtual = (datasetRid: string) =>
	run(datasetRid, limit(scan(datasetRid), DEFAULT_LIMIT));

const literalOf = (datasetRid: string, column: string, value: string) => {
	const field = schemaOf(datasetRid)?.fields.find((f) => f.name === column);
	if (!field || !numericTypes.has(field.type.toUpperCase())) return value;
	const number = Number(value);
	return value.trim() === "" || Number.isNaN(number) ? undefined : number;
};

const inValues = (
	datasetRid: string,
	column: string,
	values: string[],
): Expr => {
	const literals = values.flatMap((value) => {
		const literal = literalOf(datasetRid, column, value);
		return literal === undefined ? [] : [literal];
	});
	return { op: "in", arg: col(column), values: literals };
};

type Search = { text?: string; columns?: string[] };

const searchColumns = (datasetRid: string, search: Search) =>
	search.columns ??
	(schemaOf(datasetRid)?.fields ?? []).map((field) => field.name);

const searchOf = (datasetRid: string, search: Search): Expr => {
	const { text } = search;
	if (!text) return { op: "true" };
	return or(
		...searchColumns(datasetRid, search).map(
			(name): Expr => ({ op: "contains", arg: col(name), value: text }),
		),
	);
};

const matchesSearch = (row: Record_, search: Search) => {
	if (!search.text) return true;
	const needle = search.text.toLowerCase();
	const values = search.columns
		? search.columns.map((name) => row[name] ?? "")
		: Object.values(row);
	return values.some((value) => value.toLowerCase().includes(needle));
};

export const warmRecords = async (datasetRid: string) => {
	if (!plannedRead(datasetRid)) return;
	const key = cacheKey(datasetRid);
	const cached = cache.get(key);
	if (cached && Date.now() - cached.at < CACHE_TTL_MS) return;
	cache.set(key, {
		at: Date.now(),
		rows: await fetchVirtual(datasetRid).catch(() => cached?.rows ?? []),
	});
};

export const recordsNow = (datasetRid: string): Record_[] =>
	plannedRead(datasetRid)
		? (cache.get(cacheKey(datasetRid))?.rows ?? [])
		: fileRecords(datasetRid);

export const recordsOf = async (datasetRid: string): Promise<Record_[]> => {
	await warmRecords(datasetRid);
	return recordsNow(datasetRid);
};

export const findRecords = async (
	datasetRid: string,
	column: string,
	values: string[],
	max = DEFAULT_LIMIT,
	branchId?: string,
): Promise<Record_[]> => {
	if (!values.length) return [];
	if (!plannedRead(datasetRid, branchId)) {
		const wanted = new Set(values);
		return fileRecords(datasetRid)
			.filter((row) => wanted.has(row[column]))
			.slice(0, max);
	}
	return run(
		datasetRid,
		limit(
			filter(scan(datasetRid), inValues(datasetRid, column, values)),
			max,
		),
		branchId,
	);
};

export const findRecord = async (
	datasetRid: string,
	column: string,
	value: string,
	branchId?: string,
): Promise<Record_ | undefined> =>
	(await findRecords(datasetRid, column, [value], 1, branchId))[0];

export const distinctValues = async (
	datasetRid: string,
	column: string,
	max: number,
	branchId?: string,
): Promise<string[]> => {
	if (!plannedRead(datasetRid, branchId))
		return [
			...new Set(
				fileRecords(datasetRid)
					.map((row) => row[column])
					.filter(Boolean),
			),
		].slice(0, max);
	const rows = await run(
		datasetRid,
		limit(
			{
				kind: "sort",
				input: {
					kind: "aggregate",
					input: filter(scan(datasetRid), { op: "notEmpty", arg: col(column) }),
					groupBy: [{ name: column, expr: col(column) }],
					metrics: [],
				},
				keys: [{ expr: col(column) }],
			},
			max,
		),
		branchId,
	);
	return rows.map((row) => row[column]).filter(Boolean);
};

export const countRecords = async (
	datasetRid: string,
	search: Search = {},
): Promise<number> => {
	if (!plannedRead(datasetRid))
		return fileRecords(datasetRid).filter((row) => matchesSearch(row, search))
			.length;
	const result = await execute({
		kind: "aggregate",
		input: filter(scan(datasetRid), searchOf(datasetRid, search)),
		groupBy: [],
		metrics: [{ name: "n", fn: "count" }],
	}).catch(() => undefined);
	return Number(result?.rows[0]?.[0] ?? 0);
};

export const pageRecords = async (
	datasetRid: string,
	options: { offset: number; size: number; search?: Search; key?: string },
): Promise<Record_[]> => {
	const { offset, size, search = {}, key } = options;
	if (!plannedRead(datasetRid))
		return fileRecords(datasetRid)
			.filter((row) => matchesSearch(row, search))
			.slice(offset, offset + size);
	const filtered = filter(scan(datasetRid), searchOf(datasetRid, search));
	const ordered: Plan = key
		? { kind: "sort", input: filtered, keys: [{ expr: col(key) }] }
		: filtered;
	return run(datasetRid, limit(ordered, size, offset)).catch(() => []);
};

export const queryRecords = async (
	datasetRid: string,
	options: {
		where: Record<string, string>;
		offset: number;
		size: number;
		orderBy?: string;
		desc?: boolean;
	},
): Promise<{ rows: Record_[]; total: number }> => {
	const { where, offset, size, orderBy, desc } = options;
	const filtered = filter(
		scan(datasetRid),
		and(
			...Object.entries(where).map(([column, value]) =>
				inValues(datasetRid, column, [value]),
			),
		),
	);
	const ordered: Plan = orderBy
		? { kind: "sort", input: filtered, keys: [{ expr: col(orderBy), desc }] }
		: filtered;
	const [rows, counted] = await Promise.all([
		run(datasetRid, limit(ordered, size, offset)),
		execute({
			kind: "aggregate",
			input: filtered,
			groupBy: [],
			metrics: [{ name: "n", fn: "count" }],
		}),
	]);
	return { rows, total: Number(counted.rows[0]?.[0] ?? 0) };
};
