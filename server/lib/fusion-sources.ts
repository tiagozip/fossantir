import { execute } from "../query/executor";
import { and, col, filter, limit, or, scan } from "../query/plan";
import type { Expr } from "../query/plan";
import { authorize, rawReadAllowed, READ, readabilityFor } from "./access";
import { pathOf } from "../services/compass";
import { parseCsv } from "../services/foundry-sql-server";
import { byRid, datasetSources, filesOf, resources, schemaOf, txnsOf } from "./store";

const ROW_LIMIT = 5000;
const ALL_TAG = "__all";
const NUMERIC_TYPES = new Set([
	"INTEGER",
	"LONG",
	"SHORT",
	"BYTE",
	"FLOAT",
	"DOUBLE",
	"DECIMAL",
]);

type Cell = string | number | boolean | null;
type Row = Record<string, Cell>;
type Target = { datasetRid: string; branchId: string };
type Literal = { literal?: string };
type ColumnConstraint = {
	attribute?: string;
	operator?: string;
	query?: Literal;
};
type ContextSearch = {
	sources?: { foundry?: Target }[];
	unresolvedSources?: { unresolvedFoundry?: Target }[];
	keywords?: Record<string, Literal>;
	columnConstraints?: Record<string, ColumnConstraint>;
};

const text = (value: unknown) =>
	value === null || value === undefined ? "" : String(value);

const typed = (value: string, type: string | undefined): Cell => {
	if (value === "") return null;
	if (type && NUMERIC_TYPES.has(type)) return Number(value);
	if (type === "BOOLEAN") return value.toLowerCase() === "true";
	return value;
};

const pathOfDataset = (datasetRid: string) => {
	const resource = byRid(datasetRid);
	return resource ? pathOf(resource) : null;
};

const identifierOf = ({ datasetRid, branchId }: Target) => {
	const committed = txnsOf(datasetRid).findLast(
		(txn) => txn.branchId === branchId && txn.status === "COMMITTED",
	);
	return {
		type: "foundry",
		foundry: {
			datasetRid,
			branchId,
			transactionRid: committed?.rid ?? null,
			path: pathOfDataset(datasetRid),
		},
	};
};

const syncKey = ({ datasetRid, branchId }: Target) =>
	`${datasetRid}|${branchId}`;
const stoppedSyncs = new Set<string>();
const customSyncs = new Map<string, Target>();
const syncedTransactions = new Map<string, string | null>();

const latestTransactionOf = ({ datasetRid, branchId }: Target) => {
	const committed = txnsOf(datasetRid).findLast(
		(txn) => txn.branchId === branchId && txn.status === "COMMITTED",
	);
	if (committed) return committed.rid;
	if (datasetSources.some((src) => src.datasetRid === datasetRid))
		return "ri.foundry.main.transaction.00000000-0000-0000-0000-000000000000";
	return null;
};

const activeSyncTargets = (): Target[] => {
	const targets = new Map<string, Target>();
	for (const resource of resources) {
		if (resource.type !== "dataset") continue;
		if (!schemaOf(resource.rid, "master")) continue;
		const target = { datasetRid: resource.rid, branchId: "master" };
		const key = syncKey(target);
		if (!stoppedSyncs.has(key)) targets.set(key, target);
	}
	for (const [key, target] of customSyncs) {
		if (!stoppedSyncs.has(key) && byRid(target.datasetRid)?.type === "dataset")
			targets.set(key, target);
	}
	return [...targets.values()];
};

export const indexedSources = async () => {
	const readable = await readabilityFor();
	return activeSyncTargets().flatMap((target) => {
		const resource = byRid(target.datasetRid);
		const schema =
			schemaOf(target.datasetRid, target.branchId) ??
			schemaOf(target.datasetRid, "master");
		if (!resource || !schema || !readable(target.datasetRid)) return [];
		return [
			{
				identifier: identifierOf(target),
				displayName: resource.name,
				lookupName: resource.name,
				attributes: schema.fields.map((field) => field.name),
			},
		];
	});
};

export const listSyncs = async () => {
	const readable = await readabilityFor();
	return activeSyncTargets().flatMap((target) => {
		const resource = byRid(target.datasetRid);
		if (!resource || !readable(target.datasetRid)) return [];
		const key = syncKey(target);
		const latestTransactionId = latestTransactionOf(target);
		if (!syncedTransactions.has(key))
			syncedTransactions.set(key, latestTransactionId);
		return [
			{
				datasetRid: target.datasetRid,
				branchId: target.branchId,
				path: pathOf(resource),
				lastSyncedTransactionId: syncedTransactions.get(key) ?? null,
				latestTransactionId,
				syncStatus: "IDLE" as const,
				isTrashed: Boolean(resource.trashed),
			},
		];
	});
};

export const startSyncing = (body: {
	datasets?: Target[];
	datasetRid?: string;
	branchId?: string;
}) => {
	const requested = Array.isArray(body?.datasets)
		? body.datasets
		: body?.datasetRid
			? [{ datasetRid: body.datasetRid, branchId: body.branchId ?? "master" }]
			: [];
	let successfulSync: Target | null = null;
	const failedSyncs: {
		datasetRid: string;
		branchId: string;
		errorMessage: string;
	}[] = [];
	for (const entry of requested) {
		const target = {
			datasetRid: entry?.datasetRid ?? "",
			branchId: entry?.branchId || "master",
		};
		const resource = byRid(target.datasetRid);
		if (!resource || resource.type !== "dataset") {
			failedSyncs.push({
				...target,
				errorMessage: `Dataset not found: ${target.datasetRid}`,
			});
			continue;
		}
		const key = syncKey(target);
		stoppedSyncs.delete(key);
		customSyncs.set(key, target);
		syncedTransactions.set(key, latestTransactionOf(target));
		successfulSync ??= target;
	}
	return { successfulSync, failedSyncs };
};

export const triggerSync = (datasetRid: string, branchId: string) => {
	const target = { datasetRid, branchId: branchId || "master" };
	const key = syncKey(target);
	stoppedSyncs.delete(key);
	customSyncs.set(key, target);
	syncedTransactions.set(key, latestTransactionOf(target));
};

export const stopSyncing = (datasetRid: string, branchId: string) => {
	const key = syncKey({ datasetRid, branchId: branchId || "master" });
	stoppedSyncs.add(key);
	customSyncs.delete(key);
	syncedTransactions.delete(key);
};

export const staleSourcesOf = (body: {
	sources?: Record<
		string,
		{
			type?: string;
			foundry?: Target & { transactionRid?: string | null };
		}
	>;
}) => {
	const staleSources: Record<string, ReturnType<typeof identifierOf>> = {};
	for (const [ref, entry] of Object.entries(body?.sources ?? {})) {
		const foundry = entry?.foundry;
		if (!foundry?.datasetRid) continue;
		const latest = identifierOf({
			datasetRid: foundry.datasetRid,
			branchId: foundry.branchId || "master",
		});
		if (
			foundry.transactionRid &&
			latest.foundry.transactionRid &&
			foundry.transactionRid !== latest.foundry.transactionRid
		)
			staleSources[ref] = latest;
	}
	return { staleSources };
};

export const sourceIdentifierOfLookup = async (lookupName: string) => {
	const resource = resources.find(
		(item) =>
			item.type === "dataset" &&
			(item.name === lookupName || item.rid === lookupName),
	);
	if (!resource) return null;
	if (!(await authorize(resource.rid, READ)).allowed) return null;
	return identifierOf({ datasetRid: resource.rid, branchId: "master" });
};

export const rowsOfLookup = async (
	lookupName: string,
): Promise<Row[] | null> => {
	const resource = resources.find(
		(item) =>
			item.type === "dataset" &&
			(item.name === lookupName || item.rid === lookupName),
	);
	const schema = resource && schemaOf(resource.rid);
	if (!resource || !schema) return null;
	if (!(await authorize(resource.rid, READ)).allowed) return null;
	const types = new Map(schema.fields.map((field) => [field.name, field.type]));
	if (datasetSources.some((src) => src.datasetRid === resource.rid)) {
		const result = await execute(limit(scan(resource.rid), ROW_LIMIT)).catch(
			() => null,
		);
		if (!result) return null;
		const columns = result.columns.map((column) => column.name);
		return result.rows.map((row) =>
			Object.fromEntries(
				columns.map((name, index) => [
					name,
					typed(text(row[index]), types.get(name)),
				]),
			),
		);
	}
	if (!rawReadAllowed(resource.rid, "master")) return null;
	const committed = txnsOf(resource.rid).filter(
		(txn) => txn.branchId === "master" && txn.status === "COMMITTED",
	);
	const snapshot = committed.findLastIndex((txn) => txn.type === "SNAPSHOT");
	const active = new Set(
		committed.slice(Math.max(0, snapshot)).map((txn) => txn.rid),
	);
	return filesOf(resource.rid)
		.filter(
			(file) => active.has(file.transactionRid) && file.path.endsWith(".csv"),
		)
		.flatMap((file) => {
			const [header = [], ...values] = parseCsv(file.content);
			return values.map((row) =>
				Object.fromEntries(
					header.map((name, index) => [
						name,
						typed(row[index] ?? "", types.get(name)),
					]),
				),
			);
		});
};

const targetsOf = (body: ContextSearch) => {
	const seen = new Map<string, Target>();
	const targets = [
		...(body.sources ?? []).map((source) => source.foundry),
		...(body.unresolvedSources ?? []).map((source) => source.unresolvedFoundry),
	];
	for (const target of targets) {
		if (target?.datasetRid)
			seen.set(`${target.datasetRid}|${target.branchId}`, target);
	}
	return [...seen.values()];
};


export const searchIndexedSources = async (body: ContextSearch) => {
	const keywords = Object.entries(body.keywords ?? {});
	const constraints = Object.entries(body.columnConstraints ?? {});
	const tags = [
		...keywords.map(([tag]) => tag),
		...constraints.map(([tag]) => tag),
	];
	const resultKey = tags[0] ?? ALL_TAG;
	const entities: Record<
		string,
		{ attributes: Row; overlengthAttributes: Row }
	> = {};
	const sources = [];

	for (const target of targetsOf(body)) {
		const schema = schemaOf(target.datasetRid, target.branchId);
		if (!schema) continue;
		const fields = schema.fields.map((f) => f.name);

		let condition: Expr = { op: "true" };
		const andArgs: Expr[] = [];

		for (const [, keyword] of keywords) {
			const literal = keyword.literal ?? "";
			if (!fields.length) continue;
			andArgs.push(
				or(
					...fields.map(
						(f) =>
							({
								op: "contains",
								arg: col(f),
								value: literal,
								caseSensitive: false,
							}) as Expr,
					),
				),
			);
		}

		for (const [, constraint] of constraints) {
			const literal = constraint.query?.literal ?? "";
			const isEq = /equal/i.test(constraint.operator ?? "");
			if (constraint.attribute) {
				andArgs.push(
					isEq
						? {
								op: "eq",
								left: { op: "lower", arg: col(constraint.attribute) },
								right: { op: "lit", value: literal.toLowerCase() },
							}
						: {
								op: "contains",
								arg: col(constraint.attribute),
								value: literal,
								caseSensitive: false,
							},
				);
			} else if (fields.length) {
				andArgs.push(
					or(
						...fields.map((f) =>
							isEq
								? ({
										op: "eq",
										left: { op: "lower", arg: col(f) },
										right: { op: "lit", value: literal.toLowerCase() },
									} as Expr)
								: ({
										op: "contains",
										arg: col(f),
										value: literal,
										caseSensitive: false,
									} as Expr),
						),
					),
				);
			}
		}

		if (andArgs.length > 0) {
			condition = and(...andArgs);
		}

		const plan = limit(filter(scan(target.datasetRid), condition), ROW_LIMIT);
		const result = await execute(plan).catch(() => null);
		if (!result) continue;

		const columns = result.columns.map((column) => column.name);
		const rows: Row[] = result.rows.map((row) =>
			Object.fromEntries(columns.map((name, i) => [name, text(row[i])])),
		);

		const matchingEntityIds = rows.map((row, index) => {
			const id = `${target.datasetRid}#${index}`;
			entities[id] = { attributes: row, overlengthAttributes: {} };
			return id;
		});

		sources.push({
			source: identifierOf(target),
			entityMatches: [{ matchingEntityIds }],
			hitQueryLimit: rows.length >= ROW_LIMIT,
		});
	}

	return { results: { [resultKey]: sources }, entities };
};

type SuggestRequest = {
	sourceIdentifier?:
		| string
		| {
				type?: string;
				foundry?: { datasetRid?: string; branchId?: string };
				unresolvedFoundry?: { datasetRid?: string; branchId?: string };
		  };
	targetColumn?: string;
	targetValue?: string;
	filterColumns?: string[];
	filterValues?: unknown[];
};

export const suggestMatchingValues = async (body: SuggestRequest) => {
	const lookupKey =
		typeof body.sourceIdentifier === "string"
			? body.sourceIdentifier
			: (body.sourceIdentifier?.foundry?.datasetRid ??
				body.sourceIdentifier?.unresolvedFoundry?.datasetRid ??
				"");
	const targetColumn = body.targetColumn ?? "";
	if (!lookupKey || !targetColumn) return { results: [] as string[] };
	const rows = await rowsOfLookup(lookupKey);
	if (!rows) return { results: [] as string[] };
	const filterColumns = body.filterColumns ?? [];
	const filterValues = body.filterValues ?? [];
	const needle = (body.targetValue ?? "").toLowerCase();
	const values = new Set<string>();
	for (const row of rows) {
		const matchesFilters = filterColumns.every((column, index) => {
			if (!column) return true;
			return String(row[column] ?? "") === String(filterValues[index] ?? "");
		});
		if (!matchesFilters) continue;
		const cell = row[targetColumn];
		if (cell === null || cell === undefined || cell === "") continue;
		const str = String(cell);
		if (needle && !str.toLowerCase().includes(needle)) continue;
		values.add(str);
	}
	return {
		results: [...values]
			.sort((a, b) =>
				a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }),
			)
			.slice(0, 100),
	};
};
