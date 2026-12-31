import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { AccessDeniedError, assertAccess, assertUnionInputsReadable, authorize, deniedResponse, readabilityFor, visibilityFor, WRITE } from "../lib/access";
import { commitCsv, createDatasetAt, createWritableDatasetAt, foundryTypeOfDuck, toCsv } from "../lib/dataset-write";
import { join } from "node:path";
import {
	Bool,
	Float64,
	Int32,
	Int64,
	Table,
	tableToIPC,
	Utf8,
	vectorFromArray,
} from "apache-arrow";
import { kvGet, kvWriter } from "../db";
import { currentUser, LEGACY_USER_ID } from "../lib/current-user";
import { type Compiled, compileSpark } from "../lib/spark-sql-compat";
import { assertLocalSqlSafe, assertTablesResolved } from "../lib/sql-guard";
import {
	byRid,
	dataDir,
	type Field,
	flush,
	resources,
	schemaOf,
	sourceOf,
} from "../lib/store";
import { duckdb, runOn } from "../query/connections";
import {
	connectionOf,
	DEFAULT_LIMIT,
	dialectOf,
	engineOf,
	guardedSource,
	materializedSource,
} from "../query/executor";
import { quoteIdent, quoteTable } from "../query/sql";
import { json, type Service } from "../router";

type QueryResult = {
	queryId: string;
	columns: Array<{ name: string; type: string }>;
	rows: unknown[][];
	rowCount: number;
	inputs: string[];
};

type QueryExecution = {
	query: string;
	connection: ReturnType<typeof connectionOf>;
	dialect: ReturnType<typeof dialectOf>;
	referenced: Map<string, string>;
	rewritten: string;
	limit: number;
};

type QueryRequest = {
	querySpec?: { query?: string; dialect?: string };
	query?: string;
	sql?: string;
	queryString?: string;
	queryId?: string;
	queryHandle?: { queryId?: string };
	handle?: { queryId?: string };
	executionParams?: {
		resultMode?: string;
		rowLimit?: number;
		dryRun?: boolean;
	};
};

const queryOwners = new Map<string, string>();
const queries = new Map<string, QueryResult>();
const remember = (result: QueryResult) => {
	queryOwners.set(result.queryId, currentUser().id);
	queries.set(result.queryId, result);
};
const canceledQueries = new Set<string>();
const ownQuery = (queryId: string | undefined) =>
	queryId !== undefined && queryOwners.get(queryId) === currentUser().id ? queries.get(queryId) : undefined;
const ownedQueries = () => [...queries.values()].filter((result) => queryOwners.get(result.queryId) === currentUser().id);
type HistoryEntry = { sql: string; timestamp: string; userId?: string; owner?: string };
const HISTORY_PER_USER = 500;
const history: HistoryEntry[] =
	(await kvGet<HistoryEntry[]>(
		"foundry-sql-server",
		"user-history",
	)) ?? [];
const saveHistory = kvWriter(
	"foundry-sql-server",
	"user-history",
	() => history,
);
const historyOf = (userId: string) =>
	history.filter((entry) => (entry.userId ?? entry.owner ?? LEGACY_USER_ID) === userId);
const recordHistory = (sql: string) => {
	const userId = currentUser().id;
	history.unshift({ sql, timestamp: new Date().toISOString(), userId });
	const mine = historyOf(userId);
	if (mine.length <= HISTORY_PER_USER) return;
	const drop = new Set(mine.slice(HISTORY_PER_USER));
	for (let i = history.length - 1; i >= 0; i--)
		if (drop.has(history[i])) history.splice(i, 1);
};

const newId = () => `ri.foundry-sql-server.main.query.${crypto.randomUUID()}`;

const foundryType = (field: Field | undefined, sample: unknown) => {
	if (field) return field.type.toUpperCase();
	if (typeof sample === "number")
		return Number.isInteger(sample) ? "INTEGER" : "DOUBLE";
	if (typeof sample === "boolean") return "BOOLEAN";
	return "STRING";
};

export const parseCsv = (text: string) => {
	const rows: string[][] = [];
	let field = "";
	let row: string[] = [];
	let quoted = false;
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (quoted) {
			if (c === '"') {
				if (text[i + 1] === '"') {
					field += '"';
					i++;
					continue;
				}
				quoted = false;
				continue;
			}
			field += c;
			continue;
		}
		if (c === '"') {
			quoted = true;
			continue;
		}
		if (c === ",") {
			row.push(field);
			field = "";
			continue;
		}
		if (c === "\n" || c === "\r") {
			if (c === "\r" && text[i + 1] === "\n") i++;
			row.push(field);
			field = "";
			if (row.length > 1 || row[0] !== "") rows.push(row);
			row = [];
			continue;
		}
		field += c;
	}
	if (field !== "" || row.length) {
		row.push(field);
		if (row.length > 1 || row[0] !== "") rows.push(row);
	}
	return rows;
};

const pathOf = (rid: string) => {
	const names: string[] = [];
	for (let at = byRid(rid); at; at = at.parent ? byRid(at.parent) : undefined)
		names.unshift(at.name);
	return names;
};

const resolveDatasetRid = (token: string) => {
	if (byRid(token)?.type === "dataset") return token;
	const datasets = resources.filter((x) => x.type === "dataset");
	const byName = datasets.find((x) => x.name === token);
	if (byName) return byName.rid;
	if (!token.includes("/")) return undefined;
	const wanted = token.replace(/^\/+|\/+$/g, "");
	return datasets.find((x) => {
		const names = pathOf(x.rid);
		return names.join("/") === wanted || names.slice(1).join("/") === wanted;
	})?.rid;
};

const tokenPattern =
	/'(?:''|[^'])*'|--[^\n]*|\/\*[\s\S]*?\*\/|"(?:""|[^"])*"|`(?:``|[^`])*`|\[[^\]]*\]|ri\.[A-Za-z0-9._-]*dataset\.[A-Za-z0-9._-]+|[A-Za-z_][A-Za-z0-9_]*/g;

const numericDuck =
	/^(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT|UTINYINT|USMALLINT|UINTEGER|UBIGINT|FLOAT|DOUBLE|DECIMAL.*)$/;
const numericClickhouse = /^(Nullable\()?(U?Int\d+|Float\d+|Decimal.*)\)?$/;

const remoteTableSql = (rid: string) => {
	const connection = connectionOf(rid);
	if (!connection) throw new Error(`dataset ${rid} is local`);
	const dialect = dialectOf(connection);
	const source = sourceOf(rid);
	if (!source) throw new Error(`dataset ${rid} has no source`);
	const alias = `src_${rid.replace(/[^A-Za-z0-9]/g, "_")}`;
	const base = source.tableRef
		? quoteTable(dialect, source.tableRef)
		: `(${source.query}) AS ${quoteIdent(dialect, alias)}`;
	return guardedSource(rid, base, dialect, "master", undefined, alias);
};

const stageMixedSources = async (
	referenced: Map<string, string>,
	limit: number,
) => {
	const parent = join(dataDir, "cache");
	mkdirSync(parent, { recursive: true });
	const dir = mkdtempSync(join(parent, "sql-"));
	const views: string[] = [];
	try {
		for (const [identifier, rid] of referenced) {
			const connection = connectionOf(rid);
			const table = quoteIdent("duckdb", identifier);
			if (!connection) {
				views.push(
					`CREATE TEMP VIEW ${table} AS SELECT * FROM ${materializedSource(rid)}`,
				);
				continue;
			}
			const dialect = dialectOf(connection);
			const result = await runOn(
				connection,
				`SELECT * FROM ${remoteTableSql(rid)} LIMIT ${limit}`,
				dialect === "clickhouse" ? {} : [],
			);
			const path = join(dir, `${crypto.randomUUID()}.json`);
			writeFileSync(
				path,
				result.rows
					.map((row) =>
						JSON.stringify(
							Object.fromEntries(
								result.columns.map((column, i) => [column.name, row[i] ?? null]),
							),
						),
					)
					.join("\n"),
			);
			views.push(
				`CREATE TEMP VIEW ${table} AS SELECT * FROM read_json_auto(${JSON.stringify(path)})`,
			);
		}
		return {
			views,
			cleanup: () => rmSync(dir, { recursive: true, force: true }),
		};
	} catch (error) {
		rmSync(dir, { recursive: true, force: true });
		throw error;
	}
};

const describeSparkQuery = (query: string) => {
	const target = query.match(/^describe\s+(?:table\s+)?(.+)$/i)?.[1]?.trim();
	if (!target) return undefined;
	const identifier = target
		.replace(/^`|`$/g, "")
		.replace(/^"|"$/g, "")
		.replace(/^\[|\]$/g, "");
	const rid = resolveDatasetRid(identifier);
	if (!rid) throw new Error(`unknown dataset ${identifier}`);
	const schema = schemaOf(rid)?.fields ?? [];
	return {
		rows: schema.map((field) => [field.name, field.type.toLowerCase(), ""]),
		inputs: [rid],
	};
};

const showSparkQuery = async (query: string) => {
	if (!/^show\s+tables(?:\s+.*)?$/i.test(query)) return undefined;
	const canRead = await readabilityFor();
	const datasets = resources.filter(
		(resource) => resource.type === "dataset" && canRead(resource.rid),
	);
	const readable: typeof datasets = [];
	for (const dataset of datasets)
		if ((await authorize(dataset.rid)).allowed) readable.push(dataset);
	return {
		rows: readable.map((dataset) => ["default", dataset.name, false]),
		inputs: readable.map((dataset) => dataset.rid),
	};
};

const WRITE_LIMIT = 1_000_000;

const prepareQueryExecution = (
	rawQuery: string,
	rowLimit?: number,
	cap = DEFAULT_LIMIT,
): QueryExecution => {
	const query = rawQuery.trim();
	if (!query) throw new Error("empty query");
	if (!/^(\(|select\b|with\b|values\b|show\b|describe\b|desc\b)/i.test(query))
		throw new Error("only read-only queries are supported");
	const referenced = new Map<string, string>();
	query.replace(tokenPattern, (token) => {
		if (
			token.startsWith("'") ||
			token.startsWith("--") ||
			token.startsWith("/*")
		)
			return token;
		const quoted = ['"', "`", "["].includes(token[0]);
		const identifier = quoted
			? token.slice(1, -1).replaceAll('""', '"').replaceAll("``", "`")
			: token;
		const rid = resolveDatasetRid(identifier);
		if (rid) referenced.set(identifier, rid);
		return token;
	});
	const engines = new Set([...referenced.values()].map(engineOf));
	const mixedEngines = engines.size > 1;
	const connection = mixedEngines
		? undefined
		: [...referenced.values()].map(connectionOf).find(Boolean);
	const dialect = dialectOf(connection);
	const limit =
		Number.isInteger(rowLimit) && rowLimit !== undefined && rowLimit >= 0
			? Math.min(rowLimit, cap)
			: cap;
	const rewritten = query.replace(tokenPattern, (token) => {
		if (
			token.startsWith("'") ||
			token.startsWith("--") ||
			token.startsWith("/*")
		)
			return token;
		const quoted = ['"', "`", "["].includes(token[0]);
		const identifier = quoted
			? token.slice(1, -1).replaceAll('""', '"').replaceAll("``", "`")
			: token;
		const rid = referenced.get(identifier);
		if (!rid) return token;
		if (connection) return remoteTableSql(rid);
		return quoteIdent("duckdb", identifier);
	});
	return { query, connection, dialect, referenced, rewritten, limit };
};

const sideEffectResult = (
	columns: string[],
	rows: unknown[][],
	inputs: string[],
) => {
	const queryId = newId();
	const out: QueryResult = {
		queryId,
		columns: columns.map((name) => ({ name, type: "STRING" })),
		rows,
		rowCount: rows.length,
		inputs,
	};
	remember(out);
	return out;
};

export const executeSqlQuery = async (
	rawQuery: string,
	rowLimit?: number,
): Promise<QueryResult> => {
	const compiled = compileSpark(rawQuery);
	if (compiled.kind === "empty") {
		const rid = compiled.target ? resolveDatasetRid(compiled.target) : undefined;
		return sideEffectResult(compiled.columns, [], rid ? [rid] : []);
	}
	if (compiled.kind === "showColumns") {
		const rid = resolveDatasetRid(compiled.target);
		if (!rid) throw new Error(`unknown dataset ${compiled.target}`);
		await assertAccess(rid);
		return sideEffectResult(
			["col_name"],
			(schemaOf(rid)?.fields ?? []).map((field) => [field.name]),
			[rid],
		);
	}
	if (compiled.kind === "write") return executeWrite(compiled);
	const prepared = prepareQueryExecution(compiled.sql, rowLimit);
	for (const rid of prepared.referenced.values()) await assertAccess(rid);
	const described = describeSparkQuery(prepared.query);
	if (described) {
		const queryId = newId();
		const out: QueryResult = {
			queryId,
			columns: [
				{ name: "col_name", type: "STRING" },
				{ name: "data_type", type: "STRING" },
				{ name: "comment", type: "STRING" },
			],
			rows: described.rows,
			rowCount: described.rows.length,
			inputs: described.inputs,
		};
		remember(out);
		return out;
	}
	const shown = await showSparkQuery(prepared.query);
	if (shown) {
		const queryId = newId();
		const out: QueryResult = {
			queryId,
			columns: [
				{ name: "namespace", type: "STRING" },
				{ name: "tableName", type: "STRING" },
				{ name: "isTemporary", type: "BOOLEAN" },
			],
			rows: shown.rows,
			rowCount: shown.rows.length,
			inputs: shown.inputs,
		};
		remember(out);
		return out;
	}
	return runPrepared(prepared);
};

const runPrepared = async (prepared: QueryExecution): Promise<QueryResult> => {
	for (const rid of prepared.referenced.values()) await assertUnionInputsReadable(rid);
	if (prepared.connection)
		await assertTablesResolved(prepared.query, prepared.referenced.keys());
	const bounded = `SELECT * FROM (${prepared.rewritten}) AS ${quoteIdent(prepared.dialect, "q")} LIMIT ${prepared.limit}`;
	const schemaByCol = new Map<string, Field>();
	for (const rid of prepared.referenced.values())
		for (const f of schemaOf(rid)?.fields ?? []) schemaByCol.set(f.name, f);
	const result = prepared.connection
		? await runOn(
				prepared.connection,
				bounded,
				prepared.dialect === "clickhouse" ? {} : [],
			)
		: await (async () => {
				await assertLocalSqlSafe(bounded, prepared.referenced.keys());
				await flush();
				if (new Set([...prepared.referenced.values()].map(engineOf)).size <= 1)
					return duckdb(
						bounded,
						[],
						[...prepared.referenced].map(
							([identifier, rid]) =>
								`CREATE TEMP VIEW ${quoteIdent("duckdb", identifier)} AS SELECT * FROM ${materializedSource(rid)}`,
						),
					);
				const staged = await stageMixedSources(prepared.referenced, prepared.limit);
				try {
					return await duckdb(bounded, [], staged.views);
				} finally {
					staged.cleanup();
				}
			})();
	const numericColumn = result.columns.map((c) =>
		(prepared.connection ? numericClickhouse : numericDuck).test(c.type),
	);
	const rows = result.rows.map((row) =>
		row.map((value, i) =>
			numericColumn[i] && typeof value === "string" && value !== ""
				? Number(value)
				: value,
		),
	);
	const columns = result.columns.map((c, i) => ({
		name: c.name,
		type: foundryType(
			schemaByCol.get(c.name),
			rows.find((row) => row[i] != null)?.[i],
		),
	}));
	const queryId = newId();
	const out: QueryResult = {
		queryId,
		columns,
		rows,
		rowCount: rows.length,
		inputs: [...new Set(prepared.referenced.values())],
	};
	remember(out);
	return { ...out, engineTypes: result.columns.map((c) => c.type) };
};

const executeWrite = async (
	write: Extract<Compiled, { kind: "write" }>,
	transformOutput?: string,
) => {
	const existing = transformOutput ?? resolveDatasetRid(write.target);
	const counts = ["num_affected_rows", "num_inserted_rows"];
	if (existing && write.mode === "ignore") return sideEffectResult(counts, [[0, 0]], [existing]);
	if (existing && write.mode === "create")
		throw new Error(`table ${write.target} already exists`);
	if (!existing && (write.mode === "append" || write.mode === "overwrite"))
		throw new Error(`unknown dataset ${write.target}`);
	if (existing) await assertAccess(existing, WRITE);
	const prepared = prepareQueryExecution(write.sql, WRITE_LIMIT, WRITE_LIMIT);
	for (const rid of prepared.referenced.values()) {
		if (rid === transformOutput) throw new Error("SQL transform cannot read its own output");
		await assertAccess(rid);
	}
	const result = await runPrepared(prepared);
	if (transformOutput && result.rowCount >= WRITE_LIMIT)
		throw new Error("SQL transform reached the output row limit");
	const current = existing ? (schemaOf(existing)?.fields ?? []) : [];
	const keepSchema =
		current.length > 0 && (write.mode === "append" || write.mode === "overwrite");
	const targets = keepSchema ? (write.columns ?? current.map((f) => f.name)) : [];
	if (keepSchema && targets.length !== result.columns.length)
		throw new Error(
			`${write.target} expects ${targets.length} columns but the query returns ${result.columns.length}`,
		);
	const unknown = targets.find((name) => !current.some((f) => f.name === name));
	if (unknown) throw new Error(`${write.target} has no column ${unknown}`);
	const fields: Field[] = keepSchema
		? current
		: result.columns.map((c, i) => ({
				name: c.name,
				type: prepared.connection ? c.type : foundryTypeOfDuck(result.engineTypes[i]),
				nullable: true,
			}));
	const rows = keepSchema
		? result.rows.map((row) =>
				current.map((f) => {
					const at = targets.indexOf(f.name);
					return at === -1 ? null : row[at];
				}),
			)
		: result.rows;
	const rid = existing ?? (await createWritableDatasetAt(write.target));
	const transactionRid = commitCsv(
		rid,
		"master",
		write.mode === "append" ? "APPEND" : "SNAPSHOT",
		toCsv(
			fields.map((f) => f.name),
			rows,
		),
		fields,
	);
	await flush();
	const out = sideEffectResult(counts, [[rows.length, rows.length]], [rid, ...result.inputs]);
	return { ...out, datasetRid: rid, transactionRid, referencedInputs: result.inputs };
};

export const executeRepositorySql = (
	statement: Extract<Compiled, { kind: "write" }>,
	datasetRid: string,
) => {
	if (statement.mode !== "create" && statement.mode !== "replace")
		throw new Error("SQL transforms must use CREATE TABLE AS SELECT");
	return executeWrite({ ...statement, mode: "replace" }, datasetRid);
};

export const arrowResult = (result: QueryResult) =>
	tableToIPC(
		new Table(
			Object.fromEntries(
				result.columns.map((column, i) => {
					const values = result.rows.map((row) => row[i] ?? null);
					if (column.type === "BOOLEAN")
						return [
							column.name,
							vectorFromArray(
								values.map((value) => (value === null ? null : Boolean(value))),
								new Bool(),
							),
						];
					if (["INTEGER", "LONG", "SHORT"].includes(column.type)) {
						const wide = values.some(
							(value) =>
								value !== null &&
								(Number(value) > 2147483647 || Number(value) < -2147483648),
						);
						return [
							column.name,
							wide
								? vectorFromArray(
										values.map((value) =>
											value === null ? null : BigInt(value as number),
										),
										new Int64(),
									)
								: vectorFromArray(
										values.map((value) =>
											value === null ? null : Number(value),
										),
										new Int32(),
									),
						];
					}
					if (["DOUBLE", "FLOAT", "DECIMAL"].includes(column.type))
						return [
							column.name,
							vectorFromArray(
								values.map((value) => (value === null ? null : Number(value))),
								new Float64(),
							),
						];
					return [
						column.name,
						vectorFromArray(
							values.map((value) => (value === null ? null : String(value))),
							new Utf8(),
						),
					];
				}),
			),
		),
		"stream",
	);

const queryStructure = (result: QueryResult) => ({
	inputs: Object.fromEntries(
		result.inputs.map((rid) => [
			rid,
			{ type: "tableLike", tableLike: { value: { rid, branchId: "master" } } },
		]),
	),
	outputs: {},
	metadata: { createdNewTables: false },
});

const envelope = (r: QueryResult) => ({
	status: "SUCCEEDED",
	queryId: r.queryId,
	columns: r.columns,
	rows: r.rows,
	rowCount: r.rowCount,
});

const extractQuery = (b: QueryRequest | null): string =>
	b?.querySpec?.query ?? b?.query ?? b?.sql ?? b?.queryString ?? "";

const runAndRespond = async (
	query: string,
	mode: string | undefined,
	rowLimit?: number,
	resultsOnly = false,
	dryRun = false,
) => {
	try {
		const result = await executeSqlQuery(query, rowLimit);
		if (!dryRun) {
			recordHistory(query);
			await saveHistory();
		}
		if (resultsOnly) return json(envelope(result));
		if (mode === "ASYNC" || mode === "PAGINATED") {
			return json({
				type: "async",
				async: {
					queryHandle: { queryId: result.queryId },
					queryStructure: queryStructure(result),
				},
				queryId: result.queryId,
			});
		}
		const sync = {
			...envelope(result),
			resultFormat: "ARROW",
			result: Buffer.from(arrowResult(result)).toString("base64"),
			queryStructure: queryStructure(result),
			executionMetadata: {},
		};
		return json({ type: "sync", sync, ...envelope(result) });
	} catch (e) {
		if (e instanceof AccessDeniedError) return deniedResponse(e.decision);
		return json(
			{
				status: "FAILED",
				errorCode: "INVALID_ARGUMENT",
				errorName: "SqlQueryService:SqlSyntaxError",
				errorInstanceId: crypto.randomUUID(),
				parameters: {
					userFriendlyMessage: (e as Error).message,
					startLine: 1,
					startColumn: 1,
					endLine: 1,
					endColumn: 1,
				},
				errorType: "UnknownSqlError",
				message: (e as Error).message,
				startLine: 1,
				startColumn: 1,
				endLine: 1,
				endColumn: 1,
			},
			{ status: 400 },
		);
	}
};

const svc: Service = {
	name: "foundry-sql-server",
	prefix: "/foundry-sql-server/api",
	handle: async ({ path, method, body, url }) => {
		const rest = path.slice("/foundry-sql-server/api".length);

		if (method === "GET" && rest === "/user-history") {
			const offset = Math.max(
				0,
				Number(url.searchParams.get("pageToken")) || 0,
			);
			const limit = Math.max(
				1,
				Math.min(100, Number(url.searchParams.get("limit")) || 50),
			);
			const mine = historyOf(currentUser().id);
			return json({
				history: mine.slice(offset, offset + limit).map(({ sql, timestamp }) => ({ sql, timestamp })),
				nextPageToken:
					offset + limit < mine.length ? String(offset + limit) : null,
			});
		}

		if (method === "GET" && rest.endsWith("/queries/info"))
			return json({
				dialects: ["SPARK", "ANSI"],
				defaultDialect: "SPARK",
				supportsAsync: true,
				queryCount: ownedQueries().length,
				activeQueryCount: ownedQueries().filter((result) => !canceledQueries.has(result.queryId)).length,
				resultRowCount: ownedQueries().reduce((total, result) => total + result.rowCount, 0),
			});

		if (method === "POST" && rest.endsWith("/queries/explain")) {
			const b = (await body()) as QueryRequest | null;
			const query = extractQuery(b);
			try {
				const compiled = compileSpark(query);
				if (compiled.kind !== "query") throw new Error("explain requires a read-only query");
				const prepared = prepareQueryExecution(compiled.sql);
				for (const rid of prepared.referenced.values()) {
					await assertAccess(rid);
					await assertUnionInputsReadable(rid);
				}
				if (prepared.connection)
					await assertTablesResolved(prepared.query, prepared.referenced.keys());
				else await assertLocalSqlSafe(prepared.rewritten, prepared.referenced.keys());
				await flush();
				const views = [...prepared.referenced].map(([identifier, rid]) =>
					`CREATE TEMP VIEW ${quoteIdent("duckdb", identifier)} AS SELECT * FROM ${materializedSource(rid)}`,
				);
				const mixed = new Set([...prepared.referenced.values()].map(engineOf)).size > 1;
				const staged = mixed ? await stageMixedSources(prepared.referenced, prepared.limit) : undefined;
				let plan: Awaited<ReturnType<typeof duckdb>>;
				try {
					plan = prepared.connection
						? await runOn(prepared.connection, `EXPLAIN ${prepared.rewritten}`, prepared.dialect === "clickhouse" ? {} : [])
						: await duckdb(`EXPLAIN ${prepared.rewritten}`, [], staged?.views ?? views);
				} finally {
					staged?.cleanup();
				}
				return json({ dialect: b?.querySpec?.dialect ?? "SPARK", plan: plan.rows, inputs: [...prepared.referenced.values()] });
			} catch (e) {
				if (e instanceof AccessDeniedError) return deniedResponse(e.decision);
				return json({
					errorType: "SqlSyntaxError",
					message: (e as Error).message,
					startLine: 1,
					startColumn: 1,
					endLine: 1,
					endColumn: 1,
				});
			}
		}

		if (method === "POST" && rest.endsWith("/queries/status")) {
			const b = (await body()) as QueryRequest | null;
			const queryId =
				b?.queryId ?? b?.queryHandle?.queryId ?? b?.handle?.queryId;
			const result = ownQuery(queryId);
			if (!result)
				return json({
					status: {
						type: "failed",
						failed: { errorMessage: "unknown query handle" },
					},
				});
			if (queryId && canceledQueries.has(queryId))
				return json({
					status: {
						type: "canceled",
						canceled: { queryId, errorMessage: "query was canceled" },
					},
				});
			return json({
				status: {
					type: "ready",
					ready: {
						tickets: [{ queryId: result.queryId }],
						queryId: result.queryId,
						rowCount: result.rowCount,
						columns: result.columns,
					},
				},
			});
		}

		if (method === "POST" && rest.endsWith("/queries/multi-stream")) {
			const input = await body();
			const tickets = Array.isArray(input) ? input : input?.tickets;
			if (Array.isArray(tickets)) {
				if (!tickets.length) return json({ message: "tickets must not be empty" }, { status: 400 });
				const results: QueryResult[] = [];
				for (const ticket of tickets) {
					const id = ticket?.queryId ?? ticket?.queryHandle?.queryId;
					const result = ownQuery(id);
					if (!result) return json({ message: "unknown query handle" }, { status: 404 });
					if (canceledQueries.has(id)) return json({ status: "CANCELED" }, { status: 409 });
					if (results.length && JSON.stringify(results[0].columns) !== JSON.stringify(result.columns))
						return json({ message: "ticket schemas must match" }, { status: 400 });
					results.push(result);
				}
				const rows = results.flatMap((result) => result.rows);
				return new Response(arrowResult({ ...results[0], rows, rowCount: rows.length }), {
					headers: { "content-type": "application/octet-stream" },
				});
			}
			return json({ message: "expected an array of tickets" }, { status: 400 });
		}

		if (
			method === "POST" &&
			(rest.endsWith("/queries/stream") ||
				rest.endsWith("/queries/results"))
		) {
			const b = (await body()) as QueryRequest | null;
			const queryId =
				b?.queryId ?? b?.queryHandle?.queryId ?? b?.handle?.queryId;
			const result = ownQuery(queryId);
			if (result && canceledQueries.has(result.queryId))
				return json(
					{ status: "CANCELED", message: "query was canceled" },
					{ status: 409 },
				);
			if (!result) {
				const query = extractQuery(b);
				if (!query)
					return json(
						{ status: "FAILED", message: "unknown query handle" },
						{ status: 404 },
					);
				return runAndRespond(
					query,
					undefined,
					b?.executionParams?.rowLimit,
					true,
				);
			}
			return rest.endsWith("/queries/results")
				? json(envelope(result))
				: new Response(arrowResult(result), {
						headers: { "content-type": "application/octet-stream" },
					});
		}

		if (method === "POST" && rest.endsWith("/queries/cancel")) {
			const b = (await body()) as QueryRequest | null;
			const queryId =
				b?.queryId ?? b?.queryHandle?.queryId ?? b?.handle?.queryId;
			if (!queryId || !ownQuery(queryId))
				return json(
					{
						status: {
							type: "failed",
							failed: { errorMessage: "unknown query handle" },
						},
					},
					{ status: 404 },
				);
			canceledQueries.add(queryId);
			return json({
				status: {
					type: "canceled",
					canceled: { queryId, errorMessage: "query was canceled" },
				},
			});
		}

		if (
			method === "POST" &&
			(rest === "/queries" || rest.endsWith("/queries/query"))
		) {
			const b = (await body()) as QueryRequest | null;
			const query = extractQuery(b);
			if (!query)
				return json(
					{
						status: "FAILED",
						errorType: "InvalidQuery",
						message: "no query provided",
					},
					{ status: 400 },
				);
			return runAndRespond(
				query,
				b?.executionParams?.resultMode,
				b?.executionParams?.rowLimit,
				false,
				b?.executionParams?.dryRun,
			);
		}

		return undefined;
	},
};

export default svc;
