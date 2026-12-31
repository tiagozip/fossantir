import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
	type Connection,
	connections,
	dataDir,
	fileLocation,
	filesOf,
	flush,
	schemaOf,
	sourceOf,
	txnsOf,
} from "../lib/store";
import {
	endOffsets,
	latestStream,
	partitionIds,
	readRecords,
	startOffsets,
} from "../lib/streams";
import { duckdb, type ResultSet, runOn } from "./connections";
import { assertPlanReadable } from "../lib/access";
import { unionInputsOf } from "../lib/dataset-view-store";
import { guard } from "../lib/rlp-eval";
import { assertRawExpressionsSafe } from "../lib/sql-guard";
import { type Expr, type Plan, scan, scanNodesOf } from "./plan";
import {
	type Dialect,
	quoteIdent,
	quoteString,
	quoteTable,
	translate,
} from "./sql";

export const DEFAULT_LIMIT = 10_000;
export const LIVE_STREAM_ROWS = 100_000;
const liveViewKeys = new Map<string, { key: string; rows: number }>();
export const liveViewWrites = { count: 0 };
const SEMI_JOIN_LIMIT = 100_000;
const LOCAL = "local";

export type Executed = ResultSet & {
	sql: string;
	engine: string;
	ms: number;
};

const duckTypes: Record<string, string> = {
	INTEGER: "INTEGER",
	LONG: "BIGINT",
	SHORT: "SMALLINT",
	BYTE: "TINYINT",
	DOUBLE: "DOUBLE",
	FLOAT: "FLOAT",
	DECIMAL: "DOUBLE",
	BOOLEAN: "BOOLEAN",
	DATE: "DATE",
	TIMESTAMP: "TIMESTAMP",
	BINARY: "BLOB",
};

export const connectionOf = (datasetRid: string) => {
	const source = sourceOf(datasetRid);
	if (!source) return undefined;
	return connections.find((c) => c.rid === source.connectionRid);
};

export const engineOf = (datasetRid: string) =>
	connectionOf(datasetRid)?.rid ?? LOCAL;

export const dialectOf = (connection: Connection | undefined): Dialect => {
	if (connection?.type === "clickhouse") return "clickhouse";
	if (connection?.type === "postgres") return "postgres";
	if (connection?.type === "sqlite") return "sqlite";
	return "duckdb";
};

export const activeFiles = (datasetRid: string, branchId = "master", sinceTxnRid?: string) => {
	const committed = txnsOf(datasetRid).filter(
		(t) => t.branchId === branchId && t.status === "COMMITTED",
	);
	
	let startIndex = 0;
	if (sinceTxnRid) {
		const idx = committed.findIndex(t => t.rid === sinceTxnRid);
		if (idx >= 0) {
			startIndex = idx + 1;
		}
	} else {
		const snapshot = committed.findLastIndex((t) => t.type === "SNAPSHOT");
		startIndex = Math.max(0, snapshot);
	}
	
	const active = new Set(
		committed.slice(startIndex).map((t) => t.rid),
	);
	return [
		...new Map(
			filesOf(datasetRid)
				.filter((f) => active.has(f.transactionRid))
				.map((f) => [f.path, f]),
		).values(),
	];
};

export const liveStreamFile = (viewRid: string) => {
	const target = join(dataDir, "stream-live", `${viewRid}.ndjson`);
	const key = JSON.stringify([
		startOffsets(viewRid),
		endOffsets(viewRid),
	]);
	const cached = liveViewKeys.get(viewRid);
	const fresh = cached?.key === key && existsSync(target);
	if (!fresh) {
		const records = partitionIds(viewRid)
			.flatMap((partition) =>
				readRecords(viewRid, partition, 0, LIVE_STREAM_ROWS),
			)
			.slice(-LIVE_STREAM_ROWS);
		if (records.length) {
			mkdirSync(dirname(target), { recursive: true });
			writeFileSync(
				target,
				`${records.map((record) => JSON.stringify(record.value)).join("\n")}\n`,
			);
		} else rmSync(target, { force: true });
		liveViewKeys.set(viewRid, { key, rows: records.length });
		liveViewWrites.count++;
	}
	return { target, rows: liveViewKeys.get(viewRid)?.rows ?? 0 };
};

const rawMaterializedSource = (
	datasetRid: string,
	branchId = "master",
	sinceTxnRid?: string,
) => {
	const fields = schemaOf(datasetRid, branchId)?.fields ?? [];
	const ident = (name: string) => quoteIdent("duckdb", name);
	const backing = unionInputsOf(datasetRid, branchId);
	if (backing?.length) {
		const inputs = backing.map(input => `SELECT * FROM ${materializedSource(input.datasetRid, input.branch ?? "master")}`);
		return `(${inputs.join(" UNION ALL BY NAME ")}) AS ${ident("src")}`;
	}
	const stream = sinceTxnRid ? undefined : latestStream(datasetRid, branchId);
	if (stream) {
		const { target, rows } = liveStreamFile(stream.viewRid);
		if (rows) {
			const path = quoteString("duckdb", target);
			if (!fields.length)
				return `(SELECT * FROM read_json(${path}, format = 'newline_delimited')) AS ${ident("src")}`;
			const shape = fields
				.map((f) => `${quoteString("duckdb", f.name)}: 'VARCHAR'`)
				.join(", ");
			const columns = fields
				.map((f) => {
					const type = duckTypes[f.type.toUpperCase()];
					const raw = `NULLIF(${ident(f.name)}, '')`;
					return `${type ? `TRY_CAST(${raw} AS ${type})` : raw} AS ${ident(f.name)}`;
				})
				.join(", ");
			return `(SELECT ${columns} FROM read_json(${path}, format = 'newline_delimited', columns = {${shape}})) AS ${ident("src")}`;
		}
	}
	const csv = (backing ? [] : activeFiles(datasetRid, branchId, sinceTxnRid)).filter((f) => {
		if (!/\.csv$/i.test(f.path)) return false;
		if (stream && f.path.startsWith("stream-archive/")) return false;
		const rel = f.location || fileLocation(f);
		if (!f.location) f.location = rel;
		const target = join(dataDir, rel);
		if (existsSync(target)) return true;
		if (rel && typeof f.content === "string" && f.content.length > 0) {
			mkdirSync(dirname(target), { recursive: true });
			writeFileSync(target, f.content);
			return true;
		}
		console.warn(
			`[query] skipping missing dataset file ${rel} of ${datasetRid}`,
		);
		return false;
	});
	if (!csv.length) {
		const columns = fields.length
			? fields
					.map(
						(f) =>
							`CAST(NULL AS ${duckTypes[f.type.toUpperCase()] ?? "VARCHAR"}) AS ${ident(f.name)}`,
					)
					.join(", ")
			: `CAST(NULL AS VARCHAR) AS ${ident("_empty")}`;
		return `(SELECT ${columns} LIMIT 0) AS ${ident("src")}`;
	}
	const paths = csv
		.map((f) => quoteString("duckdb", join(dataDir, f.location ?? "")))
		.join(", ");
	const reader = `read_csv([${paths}], header = true, all_varchar = true, union_by_name = true, auto_detect = true)`;
	if (!fields.length) return `(SELECT * FROM ${reader}) AS ${ident("src")}`;
	const columns = fields
		.map((f) => {
			const type = duckTypes[f.type.toUpperCase()];
			const raw = `NULLIF(${ident(f.name)}, '')`;
			return `${type ? `TRY_CAST(${raw} AS ${type})` : raw} AS ${ident(f.name)}`;
		})
		.join(", ");
	return `(SELECT ${columns} FROM ${reader}) AS ${ident("src")}`;
};

const inlineValue = (dialect: Dialect, value: unknown) => {
	if (value === null || value === undefined) return "NULL";
	if (typeof value === "number") return String(value);
	if (typeof value === "boolean")
		return dialect === "sqlite" || dialect === "clickhouse"
			? String(Number(value))
			: value
				? "TRUE"
				: "FALSE";
	return quoteString(dialect, String(value));
};

const inlineParams = (
	sql: string,
	params: unknown[] | Record<string, unknown>,
	dialect: Dialect,
) =>
	Array.isArray(params)
		? sql.replace(/[$?](\d+)/g, (_, index) =>
				inlineValue(dialect, params[Number(index) - 1]),
			)
		: sql.replace(/\{(p\d+):[A-Za-z0-9]+\}/g, (_, name) =>
				inlineValue(dialect, params[name]),
			);

export const guardedSource = (
	datasetRid: string,
	base: string,
	dialect: Dialect = "duckdb",
	branchId = "master",
	sinceTxnRid?: string,
	alias = "src",
) => {
	const guarded = guard(scan(datasetRid, sinceTxnRid, branchId));
	if (guarded.kind === "scan") return base;
	const marker = "__fossantir_source__";
	const { sql, params } = translate(guarded, dialect, () => marker);
	return `(${inlineParams(sql, params, dialect).replace(marker, () => base)}) AS ${quoteIdent(dialect, alias)}`;
};

export const materializedSource = (
	datasetRid: string,
	branchId = "master",
	sinceTxnRid?: string,
) =>
	guardedSource(
		datasetRid,
		rawMaterializedSource(datasetRid, branchId, sinceTxnRid),
		"duckdb",
		branchId,
		sinceTxnRid,
	);

const remoteSource = (datasetRid: string, dialect: Dialect) => {
	const source = sourceOf(datasetRid);
	if (!source) throw new Error(`dataset ${datasetRid} has no source`);
	if (source.tableRef) return quoteTable(dialect, source.tableRef);
	return `(${source.query}) AS ${quoteIdent(dialect, "src")}`;
};

const bounded = (plan: Plan, maxRows = DEFAULT_LIMIT): Plan => {
	if (maxRows <= 0) return plan;
	if (plan.kind === "limit") return plan;
	if (plan.kind === "aggregate" && !plan.groupBy.length) return plan;
	return { kind: "limit", input: plan, limit: maxRows };
};

export type CustomEngine = {
	dialect: Dialect;
	source: (node: Extract<Plan, { kind: "scan" }>) => string;
	run: (sql: string, params: unknown[]) => Promise<ResultSet>;
};

const customEngines = new Map<string, CustomEngine>();

export const registerEngine = (name: string, engine: CustomEngine) =>
	customEngines.set(name, engine);

export const engineOfPlan = (plan: Plan) => {
	const engines = [
		...new Set(
			scanNodesOf(plan).map((node) =>
				node.engine && customEngines.has(node.engine.split(":")[0])
					? node.engine.split(":")[0]
					: engineOf(node.dataset),
			),
		),
	];
	return engines.length === 1 ? engines[0] : undefined;
};

const inlineExpr = async (expr: Expr, engine: string): Promise<Expr> => {
	if (expr.op === "inPlan") {
		if (engineOfPlan(expr.plan) === engine)
			return { ...expr, plan: await inlinePlan(expr.plan, engine) };
		const result = await execute({
			kind: "limit",
			input: expr.plan,
			limit: SEMI_JOIN_LIMIT,
		});
		return {
			op: "in",
			arg: expr.arg,
			values: [
				...new Set(
					result.rows
						.map((row) => row[0])
						.filter(
							(v): v is string | number | boolean =>
								v !== null && v !== undefined,
						),
				),
			],
		};
	}
	if (
		expr.op === "and" ||
		expr.op === "or" ||
		expr.op === "concatWs" ||
		expr.op === "func" ||
		expr.op === "over"
	)
		return {
			...expr,
			args: await Promise.all(expr.args.map((arg) => inlineExpr(arg, engine))),
		};
	if (expr.op === "not")
		return { ...expr, arg: await inlineExpr(expr.arg, engine) };
	return expr;
};

const inlinePlan = async (plan: Plan, engine: string): Promise<Plan> => {
	if (plan.kind === "scan") return plan;
	if (plan.kind === "join" || plan.kind === "setOp")
		return {
			...plan,
			left: await inlinePlan(plan.left, engine),
			right: await inlinePlan(plan.right, engine),
		};
	const input = await inlinePlan(plan.input, engine);
	if (plan.kind === "filter")
		return { ...plan, input, where: await inlineExpr(plan.where, engine) };
	return { ...plan, input } as Plan;
};

const crossJoin = async (
	plan: Plan,
	started: number,
	options?: ExecOptions,
): Promise<Executed> => {
	const dir = join(dataDir, "cache", `join-${crypto.randomUUID()}`);
	mkdirSync(dir, { recursive: true });
	const temps = new Map<string, string>();
	const stage = async (side: Plan): Promise<Plan> => {
		if (engineOfPlan(side)) {
			const result = await execute(side, options);
			const name = `__side_${temps.size}`;
			const path = join(dir, `${name}.json`);
			writeFileSync(
				path,
				result.rows
					.map((row) =>
						JSON.stringify(
							Object.fromEntries(
								result.columns.map((c, i) => [c.name, row[i]]),
							),
						),
					)
					.join("\n"),
			);
			temps.set(name, `read_json_auto(${quoteString("duckdb", path)})`);
			return { kind: "scan", dataset: name };
		}
		if (side.kind === "join" || side.kind === "setOp")
			return {
				...side,
				left: await stage(side.left),
				right: await stage(side.right),
			};
		if (side.kind === "scan") return side;
		return { ...side, input: await stage(side.input) } as Plan;
	};
	try {
		const staged = bounded(await stage(plan), options?.maxRows);
		const { sql, params, raw } = translate(staged, "duckdb", (dataset) => {
			const temp = temps.get(dataset);
			if (!temp) throw new Error(`unstaged scan ${dataset}`);
			return temp;
		});
		await assertRawExpressionsSafe(raw);
		const result = await duckdb(sql, params as unknown[]);
		return {
			...result,
			sql,
			engine: "duckdb-join",
			ms: performance.now() - started,
		};
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
};

export type ExecOptions = {
	branchId?: string;
	sinceTxnRid?: string;
	branches?: Record<string, string>;
	since?: Record<string, string>;
	maxRows?: number;
};

export const execute = async (
	unguarded: Plan,
	options?: ExecOptions,
): Promise<Executed> => {
	const started = performance.now();
	await assertPlanReadable(unguarded, options);
	const input = guard(unguarded);
	const engine = engineOfPlan(input);
	if (!engine) return crossJoin(input, started, options);
	const plan = bounded(await inlinePlan(input, engine), options?.maxRows);
	if (engine === LOCAL) {
		await flush();
		const branchId = options?.branchId ?? "master";
		const { sql, params, raw } = translate(plan, "duckdb", (dataset, node) =>
			rawMaterializedSource(
				dataset,
				node?.branch ?? options?.branches?.[dataset] ?? branchId,
				node?.sinceTxnRid ?? options?.since?.[dataset] ?? options?.sinceTxnRid,
			),
		);
		await assertRawExpressionsSafe(raw);
		const result = await duckdb(sql, params as unknown[]);
		return {
			...result,
			sql,
			engine: "duckdb",
			ms: performance.now() - started,
		};
	}
	const custom = customEngines.get(engine);
	if (custom) {
		const { sql, params, raw } = translate(plan, custom.dialect, (_, node) =>
			custom.source(node as Extract<Plan, { kind: "scan" }>),
		);
		await assertRawExpressionsSafe(raw);
		const result = await custom.run(sql, params as unknown[]);
		return { ...result, sql, engine, ms: performance.now() - started };
	}
	const connection = connections.find((c) => c.rid === engine) as Connection;
	const dialect = dialectOf(connection);
	const { sql, params, raw } = translate(plan, dialect, (dataset) =>
		remoteSource(dataset, dialect),
	);
	await assertRawExpressionsSafe(raw);
	const result = await runOn(connection, sql, params);
	const ms = performance.now() - started;
	if (process.env.FOSSANTIR_QUERY_LOG)
		console.log(`[query] ${connection.name} ${ms.toFixed(0)}ms ${sql}`);
	return { ...result, sql, engine: connection.name, ms };
};
