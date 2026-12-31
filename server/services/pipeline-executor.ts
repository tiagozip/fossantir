import { recordTransactionCode } from "../lib/code-builds";
import { kvGet, kvWriter } from "../db";
import { propagateDatasetMarkings } from "../lib/lineage-markings";
import {
	clientInputsOf,
	clientOutputsOf,
	isClientGraph,
	translateGraph,
} from "../lib/pbx-translate";
import {
	branches,
	files,
	isDataset,
	notifyTransactionCommit,
	now,
	schemas,
	transactions,
	txnsOf,
} from "../lib/store";
import type { Column } from "../query/connections";
import { activeFiles, type ExecOptions, execute } from "../query/executor";
import {
	col,
	type Expr,
	filter as filterPlan,
	limit as limitPlan,
	lit,
	type Plan,
	scan,
} from "../query/plan";
import { pipelineGraphs } from "./eddie";

type Operator =
	| "eq"
	| "ne"
	| "gt"
	| "gte"
	| "lt"
	| "lte"
	| "contains"
	| "isNull"
	| "notNull";

type Transform =
	| { id: string; type: "select"; input: string; columns: string[] }
	| {
			id: string;
			type: "filter";
			input: string;
			column: string;
			op: Operator;
			value?: string | number | boolean;
	  }
	| {
			id: string;
			type: "rename";
			input: string;
			renames: Record<string, string>;
	  }
	| {
			id: string;
			type: "join";
			left: string;
			right: string;
			on: [string, string][];
			joinType?: "inner" | "left";
	  };

export type WriteMode = "SNAPSHOT" | "APPEND" | "UPDATE";

type Target = {
	datasetRid: string;
	input: string;
	writeMode?: WriteMode | { type?: string } | string;
	primaryKey?: string[];
};

type Context = {
	transforms: Map<string, Transform>;
	plans: Map<string, Plan>;
	visiting: Set<string>;
	options: ExecOptions;
};

const numeric =
	/^(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT|DOUBLE|FLOAT|REAL|DECIMAL)/i;

const graphOf = (snapshot: Record<string, unknown>) => ({
	transforms: Array.isArray(snapshot.transforms)
		? (snapshot.transforms as Transform[])
		: [],
	targets: Array.isArray(snapshot.targets)
		? (snapshot.targets as Target[])
		: [],
});

const datasetRefsOf = (graph: {
	transforms: Transform[];
	targets: Target[];
}) => {
	const refs = new Set<string>();
	const transforms = new Map(graph.transforms.map((t) => [t.id, t]));
	const visit = (ref: string, seen: Set<string>) => {
		if (!transforms.has(ref)) {
			if (isDataset(ref)) refs.add(ref);
			return;
		}
		if (seen.has(ref)) return;
		seen.add(ref);
		const transform = transforms.get(ref) as Transform;
		if (transform.type === "join") {
			visit(transform.left, seen);
			visit(transform.right, seen);
			return;
		}
		visit(transform.input, seen);
	};
	for (const target of graph.targets) visit(target.input, new Set());
	return refs;
};

export const pipelineInputDatasetsOf = (datasetRid: string): string[] => {
	const inputs = new Set<string>();
	for (const { snapshot } of pipelineGraphs()) {
		if (isClientGraph(snapshot)) {
			for (const ref of clientInputsOf(snapshot, datasetRid)) inputs.add(ref);
			continue;
		}
		const graph = graphOf(snapshot);
		const targets = graph.targets.filter(
			(target) => target.datasetRid === datasetRid,
		);
		if (!targets.length) continue;
		for (const ref of datasetRefsOf({ transforms: graph.transforms, targets }))
			if (ref !== datasetRid) inputs.add(ref);
	}
	return [...inputs];
};

const committedOn = (datasetRid: string, branch: string) =>
	txnsOf(datasetRid).filter(
		(t) => t.branchId === branch && t.status === "COMMITTED",
	);

export const inputBranchOf = (datasetRid: string, branch: string) =>
	committedOn(datasetRid, branch).length ? branch : "master";

const lastTransactionOf = (datasetRid: string, branch: string) =>
	committedOn(datasetRid, branch).at(-1)?.rid;

type Watermarks = Record<string, Record<string, string>>;

const watermarks: Watermarks =
	(await kvGet<Watermarks>("pipeline-executor", "watermarks")) ?? {};

const saveWatermarks = kvWriter(
	"pipeline-executor",
	"watermarks",
	() => watermarks,
);

const watermarkKey = (datasetRid: string, branch: string) =>
	`${datasetRid}|${branch}`;

const columnsOf = async (
	plan: Plan,
	options: ExecOptions,
): Promise<Column[]> =>
	(await execute(limitPlan(plan, 0), options)).columns;

const assertColumns = (names: string[], columns: Column[], id: string) => {
	const missing = names.filter((name) => !columns.some((c) => c.name === name));
	if (missing.length)
		throw new Error(
			`transform ${id} uses unknown columns: ${missing.join(", ")}`,
		);
};

const literal = (
	value: string | number | boolean | undefined,
	type: string,
) => {
	if (value === undefined) return null;
	if (typeof value !== "string" || !numeric.test(type)) return value;
	const parsed = Number(value);
	return value.trim() && !Number.isNaN(parsed) ? parsed : value;
};

const predicate = (
	transform: Extract<Transform, { type: "filter" }>,
	type: string,
): Expr => {
	const arg = col(transform.column);
	if (transform.op === "isNull") return { op: "isNull", arg };
	if (transform.op === "notNull")
		return { op: "not", arg: { op: "isNull", arg } };
	if (transform.op === "contains")
		return {
			op: "contains",
			arg,
			value: String(transform.value ?? ""),
			caseSensitive: false,
		};
	if (transform.value === undefined)
		throw new Error(
			`transform ${transform.id} needs a value for ${transform.op}`,
		);
	return {
		op: transform.op,
		left: arg,
		right: lit(literal(transform.value, type)),
	};
};

const project = (
	input: Plan,
	names: string[],
	rename: Record<string, string> = {},
): Plan => ({
	kind: "project",
	input,
	columns: names.map((name) => ({
		name: rename[name] ?? name,
		expr: col(name),
	})),
});

const uniqueName = (name: string, taken: Set<string>) => {
	if (!taken.has(name)) return name;
	if (!taken.has(`${name}_right`)) return `${name}_right`;
	let index = 2;
	while (taken.has(`${name}_right_${index}`)) index += 1;
	return `${name}_right_${index}`;
};

const joinPlan = async (
	transform: Extract<Transform, { type: "join" }>,
	context: Context,
): Promise<Plan> => {
	const left = await planFor(transform.left, context);
	const right = await planFor(transform.right, context);
	const leftColumns = await columnsOf(left, context.options);
	const rightColumns = await columnsOf(right, context.options);
	assertColumns(
		transform.on.map(([name]) => name),
		leftColumns,
		transform.id,
	);
	assertColumns(
		transform.on.map(([, name]) => name),
		rightColumns,
		transform.id,
	);
	const taken = new Set(leftColumns.map((c) => c.name));
	const renames: Record<string, string> = {};
	for (const column of rightColumns) {
		const name = uniqueName(column.name, taken);
		taken.add(name);
		if (name !== column.name) renames[column.name] = name;
	}
	const rightNames = rightColumns.map((c) => c.name);
	return {
		kind: "join",
		left,
		right: Object.keys(renames).length
			? project(right, rightNames, renames)
			: right,
		on: transform.on.map(([a, b]) => [a, renames[b] ?? b]),
		type: transform.joinType ?? "inner",
	};
};

const planOf = async (
	transform: Transform,
	context: Context,
): Promise<Plan> => {
	if (transform.type === "join") return joinPlan(transform, context);
	const input = await planFor(transform.input, context);
	const columns = await columnsOf(input, context.options);
	if (transform.type === "filter") {
		const type = columns.find((c) => c.name === transform.column)?.type;
		if (type === undefined)
			throw new Error(
				`transform ${transform.id} uses unknown columns: ${transform.column}`,
			);
		return filterPlan(input, predicate(transform, type));
	}
	if (transform.type === "select") {
		assertColumns(transform.columns, columns, transform.id);
		return project(input, transform.columns);
	}
	if (transform.type !== "rename")
		throw new Error(`unsupported transform type ${transform.type}`);
	assertColumns(Object.keys(transform.renames), columns, transform.id);
	return project(
		input,
		columns.map((c) => c.name),
		transform.renames,
	);
};

const planFor = async (ref: string, context: Context): Promise<Plan> => {
	const memo = context.plans.get(ref);
	if (memo) return memo;
	const transform = context.transforms.get(ref);
	if (!transform) {
		if (isDataset(ref)) return scan(ref);
		throw new Error(`unknown pipeline input ${ref}`);
	}
	if (context.visiting.has(ref))
		throw new Error(`pipeline cycle through ${ref}`);
	context.visiting.add(ref);
	const plan = await planOf(transform, context);
	context.visiting.delete(ref);
	context.plans.set(ref, plan);
	return plan;
};

export const foundryType = (type: string) => {
	const name = type.toUpperCase();
	if (name.endsWith("[]") || name.startsWith("ARRAY")) return "ARRAY";
	if (name.startsWith("STRUCT")) return "STRUCT";
	if (name.startsWith("MAP")) return "MAP";
	if (name === "TINYINT" || name === "UTINYINT") return "BYTE";
	if (name === "SMALLINT" || name === "USMALLINT") return "SHORT";
	if (name === "INTEGER" || name === "UINTEGER") return "INTEGER";
	if (/^(BIGINT|HUGEINT|UBIGINT)$/.test(name)) return "LONG";
	if (name === "FLOAT" || name === "REAL") return "FLOAT";
	if (name === "DOUBLE") return "DOUBLE";
	if (name.startsWith("DECIMAL") || name.startsWith("NUMERIC"))
		return "DECIMAL";
	if (name === "BOOLEAN") return "BOOLEAN";
	if (name === "DATE") return "DATE";
	if (name.startsWith("TIMESTAMP") || name === "DATETIME") return "TIMESTAMP";
	if (name === "BLOB" || name === "BYTEA") return "BINARY";
	return "STRING";
};

const csvCell = (value: unknown) => {
	if (value === null || value === undefined) return "";
	const text =
		typeof value === "object" ? JSON.stringify(value) : String(value);
	return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

export const toCsv = (names: string[], rows: unknown[][]) =>
	`${[names, ...rows].map((row) => row.map(csvCell).join(",")).join("\n")}\n`;

const writeModeOf = (target: Target): WriteMode => {
	const raw =
		typeof target.writeMode === "object" && target.writeMode
			? target.writeMode.type
			: target.writeMode;
	const name = String(raw ?? "SNAPSHOT").toUpperCase();
	if (name === "APPEND" || name === "UPDATE" || name === "SNAPSHOT")
		return name;
	throw new Error(`unsupported write mode ${name} for ${target.datasetRid}`);
};

export const fieldsOf = (result: { columns: Column[]; rows: unknown[][] }) =>
	result.columns.map((column, index) => ({
		name: column.name,
		type: foundryType(column.type),
		nullable: result.rows.some(
			(row) => row[index] === null || row[index] === "",
		),
	}));

export const commit = (
	datasetRid: string,
	branch: string,
	type: WriteMode,
	path: string,
	csv: string,
	fields: { name: string; type: string; nullable: boolean }[],
	keepSchema: boolean,
) => {
	const rid = `ri.foundry-catalog.main.transaction.${crypto.randomUUID()}`;
	const ts = now();
	transactions.push({
		rid,
		datasetRid,
		branchId: branch,
		status: "COMMITTED",
		type,
		startedAt: ts,
		closedAt: ts,
	});
	files.push({
		path,
		datasetRid,
		transactionRid: rid,
		sizeBytes: Buffer.byteLength(csv),
		content: csv,
	});
	const schema = schemas.find(
		(s) => s.datasetRid === datasetRid && s.branchId === branch,
	);
	const sameShape =
		schema &&
		schema.fields.length === fields.length &&
		schema.fields.every((field, index) => field.name === fields[index].name);
	if (schema && !(keepSchema && sameShape)) schema.fields = fields;
	else if (!schema) schemas.push({ datasetRid, branchId: branch, fields });
	notifyTransactionCommit(datasetRid);
	return rid;
};

const existingRows = async (datasetRid: string, branch: string) => {
	if (!activeFiles(datasetRid, branch).length) return undefined;
	const result = await execute(scan(datasetRid), {
		branchId: branch,
		maxRows: 0,
	});
	return {
		columns: result.columns,
		rows: result.rows as unknown[][],
	};
};

const mergeByKey = (
	previous: { columns: Column[]; rows: unknown[][] },
	next: { columns: Column[]; rows: unknown[][] },
	primaryKey: string[],
	datasetRid: string,
) => {
	const names = next.columns.map((c) => c.name);
	const indexes = primaryKey.map((key) => {
		const index = names.indexOf(key);
		if (index < 0)
			throw new Error(
				`primary key column ${key} is missing from the output of ${datasetRid}`,
			);
		return index;
	});
	const previousNames = previous.columns.map((c) => c.name);
	const previousIndexes = primaryKey.map((key) => previousNames.indexOf(key));
	if (previousIndexes.some((index) => index < 0)) return next.rows;
	const identity = (row: unknown[], positions: number[]) =>
		JSON.stringify(positions.map((index) => row[index] ?? null));
	const replaced = new Set(next.rows.map((row) => identity(row, indexes)));
	const kept = previous.rows
		.filter((row) => !replaced.has(identity(row, previousIndexes)))
		.map((row) => names.map((name) => row[previousNames.indexOf(name)] ?? null));
	return [...kept, ...next.rows];
};

const writeOutput = async (
	plan: Plan,
	target: Target,
	branch: string,
	options: ExecOptions,
	inputs: string[],
) => {
	const publish = (...args: Parameters<typeof commit>) => {
		propagateDatasetMarkings(target.datasetRid, inputs);
		return commit(...args);
	};
	const mode = writeModeOf(target);
	const datasetRid = target.datasetRid;
	const result = await execute(plan, { ...options, maxRows: 0 });
	const names = result.columns.map((c) => c.name);
	if (new Set(names).size !== names.length)
		throw new Error(`output columns are not unique: ${names.join(", ")}`);
	if (mode === "APPEND") {
		const csv = toCsv(names, result.rows as unknown[][]);
		return publish(
			datasetRid,
			branch,
			"APPEND",
			`append-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.csv`,
			csv,
			fieldsOf({ columns: result.columns, rows: result.rows as unknown[][] }),
			true,
		);
	}
	if (mode === "UPDATE") {
		const primaryKey = target.primaryKey ?? [];
		if (!primaryKey.length)
			throw new Error(
				`write mode UPDATE for ${datasetRid} needs a primaryKey on the target`,
			);
		const previous = await existingRows(datasetRid, branch);
		const rows = previous
			? mergeByKey(
					previous,
					{ columns: result.columns, rows: result.rows as unknown[][] },
					primaryKey,
					datasetRid,
				)
			: (result.rows as unknown[][]);
		return publish(
			datasetRid,
			branch,
			"UPDATE",
			"data.csv",
			toCsv(names, rows),
			fieldsOf({ columns: result.columns, rows }),
			false,
		);
	}
	return publish(
		datasetRid,
		branch,
		"SNAPSHOT",
		"data.csv",
		toCsv(names, result.rows as unknown[][]),
		fieldsOf({ columns: result.columns, rows: result.rows as unknown[][] }),
		false,
	);
};

type Match = { source: { pipelineRid: string; versionId: string } } & (
	| { kind: "local"; graph: ReturnType<typeof graphOf>; target: Target }
	| { kind: "client"; snapshot: Record<string, unknown>; target: Target }
);

const pipelineOutputFor = (
	datasetRid: string,
	branch: string,
): Match | undefined => {
	const [match] = pipelineGraphs(branch).flatMap(({ rid, versionId, snapshot }): Match[] => {
		const source = { pipelineRid: rid, versionId };
		if (isClientGraph(snapshot))
			return clientOutputsOf(snapshot)
				.filter((output) => output.datasetRid === datasetRid)
				.map((output) => ({
					source,
					kind: "client",
					snapshot,
					target: {
						datasetRid,
						input: "",
						writeMode: output.writeMode,
						primaryKey: output.primaryKey,
					},
				}));
		const graph = graphOf(snapshot);
		return graph.targets
			.filter((target) => target.datasetRid === datasetRid)
			.map((target) => ({ source, kind: "local", graph, target }));
	});
	return match;
};

export const buildHooks: ((
	datasetRid: string,
	branch: string,
) => Promise<unknown>)[] = [];

export const buildFallbacks: ((
	datasetRid: string,
	branch: string,
) => Promise<{ transactionRid?: string } | undefined>)[] = [];

export const runPipelineBuild = async (
	datasetRid: string,
	branch: string,
	runHooks = true,
) => {
	const match = pipelineOutputFor(datasetRid, branch);
	let produced: string | undefined;
	if (runHooks)
		for (const hook of buildHooks) {
			const rid = await hook(datasetRid, branch);
			if (typeof rid === "string") produced = rid;
		}
	if (produced) return { transactionRid: produced };
	if (!match) {
		for (const fallback of buildFallbacks) {
			const out = await fallback(datasetRid, branch);
			if (out) return out;
		}
		return undefined;
	}
	if (!branches.some((b) => b.datasetRid === datasetRid && b.id === branch))
		throw new Error(`dataset ${datasetRid} has no branch ${branch}`);
	const inputs = (
		match.kind === "client"
			? clientInputsOf(match.snapshot, datasetRid)
			: [
					...datasetRefsOf({
						transforms: match.graph.transforms,
						targets: [match.target],
					}),
				]
	).filter((rid) => rid !== datasetRid);
	const inputBranches = Object.fromEntries(
		inputs.map((rid) => [rid, inputBranchOf(rid, branch)]),
	);
	const mode = writeModeOf(match.target);
	const key = watermarkKey(datasetRid, branch);
	const seen = watermarks[key] ?? {};
	const since =
		mode === "SNAPSHOT"
			? {}
			: Object.fromEntries(
					inputs.flatMap((rid) =>
						seen[rid] ? [[rid, seen[rid]] as [string, string]] : [],
					),
				);
	const options: ExecOptions = {
		branchId: branch,
		branches: inputBranches,
		since,
		maxRows: 0,
	};
	const plan =
		match.kind === "client"
			? (
					await translateGraph(match.snapshot, {
						outputs: [datasetRid],
						columnsOf: async (candidate) =>
							(await columnsOf(candidate, options)).map((c) => c.name),
						rowsOf: async (candidate) =>
							(await execute(candidate, options)).rows as unknown[][],
					})
				)[0].plan
			: await planFor(match.target.input, {
					transforms: new Map(match.graph.transforms.map((t) => [t.id, t])),
					plans: new Map(),
					visiting: new Set(),
					options,
				});
	const transactionRid = await writeOutput(plan, match.target, branch, options, inputs);
	await recordTransactionCode(transactionRid, match.source);
	watermarks[key] = Object.fromEntries(
		inputs.flatMap((rid) => {
			const last = lastTransactionOf(rid, inputBranches[rid]);
			return last ? [[rid, last] as [string, string]] : [];
		}),
	);
	saveWatermarks();
	return { transactionRid };
};
