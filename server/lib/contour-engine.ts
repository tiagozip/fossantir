import { execute } from "../query/executor";
import { guardView } from "./rlp-eval";
import {
	and,
	col,
	type Expr,
	filter,
	limit,
	lit,
	type MetricFn,
	not,
	type Plan,
	scan,
} from "../query/plan";
import { columnInfo, datasetFields, resolveBranch } from "./contour-data";
import {
	coerce,
	columnName,
	filterExpr,
	metricOf,
	needsRange,
	type Params,
	type Resolved,
	resolveColumn,
	resolveColumnInfoExpr,
	sanitizeSqlExpr,
} from "./contour-expr";
import type { Field } from "./store";

export type PlanOps = {
	root: { rid: string; branch: string; restrictedViewRid?: string };
	ops: Array<Record<string, any>>;
};

export type SetState = { plan: Plan; fields: Field[] };

export const frameColumns = (fields: Field[]) => fields.map(columnInfo);

const sortBy = (plan: Plan, names: string[], desc = false): Plan =>
	names.length
		? {
				kind: "sort",
				input: plan,
				keys: names.map((name) => ({ expr: col(name), desc })),
			}
		: plan;

type Dim = { name: string; res: Resolved };

type PivotAggregate = {
	name: string;
	fn: MetricFn;
	arg?: Expr;
	type: string;
};

const PIVOT_COMBO_LIMIT = 200;
const comboCache = new Map<string, { at: number; values: unknown[][] }>();

const pivotDims = (infos: any[], fields: Field[]): Dim[] =>
	infos.map((info) => ({
		name: `[${columnName(info)}]`,
		res: resolveColumn(info, fields),
	}));

const parseExprAggregate = (
	item: any,
	fields: Field[],
): PivotAggregate => {
	const paramMap =
		item.parameterMap?.parameters &&
		typeof item.parameterMap.parameters === "object"
			? (item.parameterMap.parameters as Record<string, any>)
			: {};
	let raw = String(item.expression ?? "").trim();
	for (const param of item.parameters ?? []) {
		const id = param?.id?.id ?? param?.id;
		if (!id) continue;
		const mapped = paramMap[id];
		const colName =
			typeof mapped === "string"
				? mapped
				: typeof mapped?.name === "string"
					? mapped.name
					: typeof mapped?.identifier === "string"
						? mapped.identifier
						: param?.name;
		if (colName) raw = raw.replaceAll(`$${id}`, String(colName));
	}
	for (const [id, mapped] of Object.entries(paramMap)) {
		const colName =
			typeof mapped === "string"
				? mapped
				: typeof mapped?.name === "string"
					? mapped.name
					: mapped?.identifier;
		if (colName) raw = raw.replaceAll(`$${id}`, String(colName));
	}
	const match = raw.match(
		/^\s*([a-zA-Z_]+)\s*\(\s*(.*?)\s*\)\s*$/,
	);
	if (!match)
		throw new Error(`Unsupported pivot expression aggregate: ${raw}`);
	const fnRaw = match[1].toUpperCase();
	const fnMap: Record<string, string> = {
		MEAN: "AVG",
		AVERAGE: "AVG",
		APPROX_COUNT_DISTINCT: "COUNT_DISTINCT",
		STDDEV_SAMP: "STDDEV",
		STDDEV_POP: "STDDEV",
		MEDIAN: "EXACT_MEDIAN",
	};
	const aggType = fnMap[fnRaw] ?? fnRaw;
	const argRaw = match[2]
		.trim()
		.replace(/^["'`]|["'`]$/g, "")
		.replace(/^\$/, "");
	const input =
		!argRaw || argRaw === "*"
			? undefined
			: resolveColumn({ name: argRaw, identifier: argRaw }, fields);
	const metric = metricOf(aggType, input);
	if (!metric)
		throw new Error(`Unsupported pivot expression aggregate: ${raw}`);
	const label = String(
		item.columnName || item.expressionName || "expression",
	);
	return {
		name: `no_op_of_${label}`,
		fn: metric.fn,
		arg: input?.expr,
		type: metric.type,
	};
};

const pivotAggregates = (state: any, fields: Field[]): PivotAggregate[] =>
	(state.aggregates ?? []).flatMap((item: any) => {
		if (item["@type"] === "PivotTableAggregateInfoStateExpressionV1")
			return [parseExprAggregate(item, fields)];
		if (item["@type"] !== "PivotTableAggregateInfoV1") return [];
		const input = item.column
			? resolveColumn(item.column, fields)
			: undefined;
		const metric = metricOf(item.type, input);
		if (!metric) throw new Error(`Unsupported aggregate: ${item.type}`);
		const kind = String(item.type).toLowerCase();
		return [
			{
				name: item.column ? `${kind}_of_${columnName(item.column)}` : kind,
				fn: metric.fn,
				arg: input?.expr,
				type: metric.type,
			},
		];
	});

const combosOf = async (
	parent: SetState,
	dims: Dim[],
): Promise<unknown[][]> => {
	if (!dims.length) return [[]];
	const plan: Plan = limit(
		sortBy(
			{
				kind: "aggregate",
				input: parent.plan,
				groupBy: dims.map((dim) => ({ name: dim.name, expr: dim.res.expr })),
				metrics: [],
			},
			dims.map((dim) => dim.name),
		),
		PIVOT_COMBO_LIMIT,
	);
	const key = JSON.stringify(plan);
	const cached = comboCache.get(key);
	if (cached && Date.now() - cached.at < 30_000) return cached.values;
	const result = await execute(plan);
	const values = result.rows.map((row) =>
		row.map((value, index) => coerce(value, dims[index].res.type)),
	);
	if (comboCache.size > 100) comboCache.clear();
	comboCache.set(key, { at: Date.now(), values });
	return values;
};

const comboLabel = (value: unknown) =>
	value === null ? "null" : String(value);

const conditionOf = (dims: Dim[], combo: unknown[]): Expr =>
	and(
		...dims.map(
			(dim, index): Expr =>
				combo[index] === null
					? { op: "isNull", arg: dim.res.expr }
					: {
							op: "eq",
							left: dim.res.expr,
							right: lit(combo[index] as string | number | boolean),
						},
		),
	);

const conditionalMetric = (aggregate: PivotAggregate, cond: Expr) => {
	const when = (yes: Expr): Expr => ({ op: "when", cond, yes });
	if (aggregate.fn === "count")
		return { fn: "countOf" as MetricFn, expr: when(lit(1)) };
	if (aggregate.fn === "nullCount")
		return {
			fn: "countOf" as MetricFn,
			expr: {
				op: "when",
				cond: and(cond, { op: "isNull", arg: aggregate.arg ?? lit(null) }),
				yes: lit(1),
			} as Expr,
		};
	if (aggregate.fn === "percentNull")
		return {
			fn: "avg" as MetricFn,
			expr: when({
				op: "when",
				cond: { op: "isNull", arg: aggregate.arg ?? lit(null) },
				yes: lit(100),
				no: lit(0),
			}),
		};
	return { fn: aggregate.fn, expr: when(aggregate.arg ?? lit(1)) };
};

const buildPivot = (
	parent: SetState,
	groups: Dim[],
	aggregates: PivotAggregate[],
	columnDims: Dim[],
	combos: unknown[][] | undefined,
): SetState => {
	const metrics: {
		name: string;
		fn: MetricFn;
		expr?: Expr;
		type: string;
	}[] = [];
	if (combos) {
		for (const combo of combos)
			for (const aggregate of aggregates) {
				const metric = columnDims.length
					? conditionalMetric(aggregate, conditionOf(columnDims, combo))
					: { fn: aggregate.fn, expr: aggregate.arg };
				metrics.push({
					name: `[${[...combo.map(comboLabel), aggregate.name].join(", ")}]`,
					type: aggregate.type,
					...metric,
				});
			}
	} else
		for (const aggregate of aggregates)
			metrics.push({
				name: `[${aggregate.name}]`,
				fn: aggregate.fn,
				expr: aggregate.arg,
				type: aggregate.type,
			});
	const plan = sortBy(
		{
			kind: "aggregate",
			input: parent.plan,
			groupBy: groups.map((dim) => ({ name: dim.name, expr: dim.res.expr })),
			metrics: metrics.map(({ name, fn, expr }) => ({ name, fn, expr })),
		},
		groups.map((dim) => dim.name),
	);
	return {
		plan,
		fields: [
			...groups.map((dim) => ({
				name: dim.name,
				type: dim.res.type,
				nullable: true,
			})),
			...metrics.map((metric) => ({
				name: metric.name,
				type: metric.type,
				nullable: true,
			})),
		],
	};
};

export const pivotKeys = (state: any): string[] => {
	const rows = (state.rowAggregates ?? []).length;
	const columns = (state.columnAggregates ?? []).length;
	const percentRow = state.displayStyle === "PERCENTAGE_OF_ROW_TOTALS";
	const percentColumn = state.displayStyle === "PERCENTAGE_OF_COLUMN_TOTALS";
	const total = (state.computeGrandTotals || percentColumn) && rows > 0;
	const histogram = (state.computeRowTotals || percentRow) && columns > 0;
	const subtotals = state.computeRowSubtotals && rows > 0;
	const keys = ["main"];
	if (total) keys.push("total");
	if (histogram) {
		if (subtotals)
			for (let i = 0; i < rows - 1; i++) keys.push(`histogramSubtotals_${i}`);
		keys.push("histogram");
	}
	if (histogram && total) keys.push("histogramTotal");
	if (subtotals) for (let i = 0; i < rows - 1; i++) keys.push(`subtotals_${i}`);
	return keys;
};

export const pivotStates = async (
	parent: SetState,
	state: any,
): Promise<Record<string, SetState>> => {
	const rows = pivotDims(state.rowAggregates ?? [], parent.fields);
	const columns = pivotDims(state.columnAggregates ?? [], parent.fields);
	const aggregates = pivotAggregates(state, parent.fields);
	const combos = await combosOf(parent, columns);
	const out: Record<string, SetState> = {};
	for (const key of pivotKeys(state)) {
		const [kind, index] = key.split("_");
		const level = index === undefined ? undefined : Number(index);
		const groups =
			kind === "total" || kind === "histogramTotal"
				? []
				: level === undefined
					? rows
					: rows.slice(0, level + 1);
		const wide = kind === "main" || kind === "total" || kind === "subtotals";
		out[key] = buildPivot(
			parent,
			groups,
			aggregates,
			columns,
			wide ? combos : undefined,
		);
	}
	return out;
};

export const applyOp = async (
	state: SetState,
	op: Record<string, any>,
	params: Params,
): Promise<SetState> => {
	if (op.type === "filter") {
		const expr = filterExpr(op.state.filterGroup, state.fields, params);
		const plan = filter(state.plan, op.state.inverted ? not(expr) : expr);
		if (!op.state.selectDistinct) return { ...state, plan };
		return {
			fields: state.fields,
			plan: {
				kind: "aggregate",
				input: plan,
				groupBy: state.fields.map((field) => ({
					name: field.name,
					expr: col(field.name),
				})),
				metrics: [],
			},
		};
	}
	if (op.type === "pivot") {
		const states = await pivotStates(state, op.state);
		return states.main;
	}
	if (op.type === "remove") {
		const names = new Set(op.state.columns as string[]);
		const kept = state.fields.filter((field) => !names.has(field.name));
		const projected: SetState = {
			fields: kept,
			plan: {
				kind: "project",
				input: state.plan,
				columns: kept.map((field) => ({
					name: field.name,
					expr: col(field.name),
				})),
			},
		};
		if (!op.state.selectDistinct) return projected;
		return {
			fields: kept,
			plan: {
				kind: "aggregate",
				input: projected.plan,
				groupBy: kept.map((field) => ({
					name: field.name,
					expr: col(field.name),
				})),
				metrics: [],
			},
		};
	}
	if (op.type === "rename") {
		const fields = state.fields.map((field) =>
			field.name === op.state.column
				? { ...field, name: op.state.newName as string }
				: field,
		);
		return {
			fields,
			plan: {
				kind: "project",
				input: state.plan,
				columns: state.fields.map((field, index) => ({
					name: fields[index].name,
					expr: col(field.name),
				})),
			},
		};
	}
	if (op.type === "select") {
		const names = (op.columns ?? []) as string[];
		const fieldMap = new Map(state.fields.map((f) => [f.name, f]));
		const kept = names
			.map((n) => fieldMap.get(n))
			.filter((f): f is Field => f !== undefined);
		return {
			fields: kept,
			plan: {
				kind: "project",
				input: state.plan,
				columns: kept.map((field) => ({
					name: field.name,
					expr: col(field.name),
				})),
			},
		};
	}
	if (op.type === "selectDistinct") {
		return {
			fields: state.fields,
			plan: {
				kind: "aggregate",
				input: state.plan,
				groupBy: state.fields.map((field) => ({
					name: field.name,
					expr: col(field.name),
				})),
				metrics: [],
			},
		};
	}
	if (op.type === "sort-columns") {
		const st = op.state ?? {};
		const cols = Array.isArray(st.columnsToSort) ? st.columnsToSort : [];
		const keys = cols
			.map((item: any) => {
				const name = columnName(item.column ?? item);
				if (!name) return undefined;
				return {
					expr: col(name),
					desc: item.direction === "DESCENDING",
				};
			})
			.filter((k: any): k is { expr: Expr; desc: boolean } => k !== undefined);
		let plan = keys.length
			? ({ kind: "sort", input: state.plan, keys } as Plan)
			: state.plan;
		if (st.applyLimit && Number.isFinite(Number(st.limit)) && Number(st.limit) >= 0) {
			plan = limit(plan, Number(st.limit));
		}
		return { ...state, plan };
	}
	if (op.type === "rank-filter") {
		const st = op.state ?? {};
		const keyCol = columnName(
			st.keyColumn?.columnInfo ?? st.keyColumn ?? st.column,
		);
		if (!keyCol) return state;
		const aggColName = columnName(
			st.aggregationColumn ?? st.aggregate?.column,
		);
		const aggType = String(
			st.aggregationType ?? st.aggregate?.type ?? "COUNT",
		).toUpperCase();
		const aggInput = aggColName
			? resolveColumn({ name: aggColName, identifier: aggColName }, state.fields)
			: undefined;
		const metric = metricOf(aggType, aggInput) ?? {
			fn: "count" as MetricFn,
			type: "LONG",
		};
		const topOrBottom = String(st.topOrBottom ?? "top").toUpperCase();
		const keepOrRemove = String(st.keepOrRemove ?? "keep").toUpperCase();
		const lim = Number.isFinite(Number(st.limit)) ? Number(st.limit) : 10;
		const subPlan: Plan = limit(
			{
				kind: "project",
				input: {
					kind: "sort",
					input: {
						kind: "aggregate",
						input: state.plan,
						groupBy: [{ name: keyCol, expr: col(keyCol) }],
						metrics: [
							{
								name: "__rank_metric",
								fn: metric.fn,
								expr: aggInput?.expr,
							},
						],
					},
					keys: [
						{
							expr: col("__rank_metric"),
							desc: topOrBottom !== "BOTTOM",
						},
					],
				},
				columns: [{ name: keyCol, expr: col(keyCol) }],
			},
			lim,
		);
		const inExpr: Expr = { op: "inPlan", arg: col(keyCol), plan: subPlan };
		const where = keepOrRemove === "REMOVE" ? not(inExpr) : inExpr;
		return { ...state, plan: filter(state.plan, where) };
	}
	if (op.type === "group-by") {
		const st = op.state ?? {};
		const groupBy = (st.groupByColumns ?? []).map((c: any) => ({
			alias: columnName(c),
			columnInfo: c,
		}));
		const aggregates: Array<{ alias: string; column?: any; type: string }> = (
			st.columnAggregates ?? []
		).map((a: any) => ({
			alias: a.alias || `${String(a.aggregateType ?? "COUNT").toLowerCase()}_${columnName(a.column)}`,
			column: a.column,
			type: String(a.aggregateType ?? "COUNT").toUpperCase(),
		}));
		if (st.rowCountAggregate?.alias) {
			aggregates.push({
				alias: st.rowCountAggregate.alias,
				type: "COUNT",
			});
		}
		return aggregateState(state, { groupBy, aggregates });
	}
	if (op.type === "expression") {
		const st = op.state ?? {};
		const action = String(st.action ?? "ADD_NEW_COLUMN").toUpperCase();
		const exprs = (st.expressions ?? []).filter(
			(e: any) => typeof e?.expression === "string" && e.expression.trim().length > 0,
		);
		if (!exprs.length && !(st.groupByExpressions ?? []).length) return state;
		if (action === "FILTER") {
			const conds = exprs.map(
				(e: any) => sanitizeSqlExpr(e.expression, state.fields, params).expr,
			);
			return { ...state, plan: filter(state.plan, and(...conds)) };
		}
		if (action === "AGGREGATE") {
			const groups = (st.groupByExpressions ?? [])
				.filter((g: any) => g?.expression?.trim())
				.map((g: any) => {
					const r = sanitizeSqlExpr(g.expression, state.fields, params);
					return {
						name: g.columnName || g.expression.trim().replace(/^\$/, ""),
						expr: r.expr,
						type: r.type,
					};
				});
			const aggCols = exprs.map((e: any) => {
				const r = sanitizeSqlExpr(e.expression, state.fields, params);
				return {
					name: e.columnName || e.expression.trim(),
					expr: r.expr,
					type: r.type,
				};
			});
			if (groups.length === 0 && aggCols.length > 0) {
				const parsedMetrics: { name: string; fn: MetricFn; expr?: Expr; type: string }[] = [];
				let allSimpleMetrics = true;
				for (const item of exprs) {
					try {
						const p = parseExprAggregate(
							{
								expression: item.expression,
								columnName: item.columnName,
							},
							state.fields,
						);
						parsedMetrics.push({
							name: item.columnName || p.name,
							fn: p.fn,
							expr: p.arg,
							type: p.type,
						});
					} catch {
						allSimpleMetrics = false;
					}
				}
				if (allSimpleMetrics) {
					return {
						fields: parsedMetrics.map((m) => ({
							name: m.name,
							type: m.type,
							nullable: true,
						})),
						plan: {
							kind: "aggregate",
							input: state.plan,
							groupBy: [],
							metrics: parsedMetrics.map(({ name, fn, expr }) => ({
								name,
								fn,
								expr,
							})),
						},
					};
				}
			}
			const parsedMetrics: { name: string; fn: MetricFn; expr?: Expr; type: string }[] = [];
			for (const item of exprs) {
				try {
					const p = parseExprAggregate(
						{
							expression: item.expression,
							columnName: item.columnName,
						},
						state.fields,
					);
					parsedMetrics.push({
						name: item.columnName || p.name,
						fn: p.fn,
						expr: p.arg,
						type: p.type,
					});
				} catch {
					const r = sanitizeSqlExpr(item.expression, state.fields, params);
					parsedMetrics.push({
						name: item.columnName || item.expression.trim(),
						fn: "max",
						expr: r.expr,
						type: r.type,
					});
				}
			}
			return {
				fields: [
					...groups.map((g: any) => ({
						name: g.name,
						type: g.type,
						nullable: true,
					})),
					...parsedMetrics.map((m) => ({
						name: m.name,
						type: m.type,
						nullable: true,
					})),
				],
				plan: {
					kind: "aggregate",
					input: state.plan,
					groupBy: groups.map((g: any) => ({ name: g.name, expr: g.expr })),
					metrics: parsedMetrics.map(({ name, fn, expr }) => ({
						name,
						fn,
						expr,
					})),
				},
			};
		}
		if (action === "REPLACE_COLUMN") {
			const replacements = new Map<string, { expr: Expr; type: string }>();
			for (const e of exprs) {
				const name = e.columnName || e.identifier || e.name;
				if (!name) continue;
				replacements.set(
					name,
					sanitizeSqlExpr(e.expression, state.fields, params),
				);
			}
			const fields = state.fields.map((f) => {
				const rep = replacements.get(f.name);
				return rep ? { ...f, type: rep.type } : f;
			});
			const columns = state.fields.map((f) => {
				const rep = replacements.get(f.name);
				return {
					name: f.name,
					expr: rep ? rep.expr : col(f.name),
				};
			});
			for (const [name, rep] of replacements) {
				if (!state.fields.some((f) => f.name === name)) {
					fields.push({ name, type: rep.type, nullable: true });
					columns.push({ name, expr: rep.expr });
				}
			}
			return {
				fields,
				plan: { kind: "project", input: state.plan, columns },
			};
		}
		const addedFields: Field[] = [];
		const addedCols: { name: string; expr: Expr }[] = [];
		for (const e of exprs) {
			const name =
				e.columnName ||
				e.newColumnIdentifier ||
				e.name ||
				e.identifier ||
				"new_column";
			const res = sanitizeSqlExpr(e.expression, state.fields, params);
			addedFields.push({ name, type: res.type, nullable: true });
			addedCols.push({ name, expr: res.expr });
		}
		const keptFields = state.fields.filter(
			(f) => !addedFields.some((a) => a.name === f.name),
		);
		return {
			fields: [...keptFields, ...addedFields],
			plan: {
				kind: "project",
				input: state.plan,
				columns: [
					...keptFields.map((f) => ({ name: f.name, expr: col(f.name) })),
					...addedCols,
				],
			},
		};
	}
	if (op.type === "withAddedColumns" || op.type === "replaceColumns" || op.type === "withReplacedColumns") {
		const isReplace = op.type === "replaceColumns" || op.type === "withReplacedColumns";
		const list = op.columns ?? op.newColumns ?? op.replacedColumns ?? [];
		const replacements = new Map<string, { newName: string; expr: Expr; type: string }>();
		const additions: { name: string; expr: Expr; type: string }[] = [];
		for (const item of list) {
			const info = item.columnInfo ?? item;
			const origName = info.columnName ?? info.name ?? info.identifier;
			const newName = info.newColumnName ?? info.name ?? info.identifier ?? origName;
			const resolved = resolveColumnInfoExpr(info, state.fields, params);
			if (isReplace && state.fields.some((f) => f.name === origName)) {
				replacements.set(origName, {
					newName,
					expr: resolved.expr,
					type: resolved.type,
				});
			} else if (state.fields.some((f) => f.name === newName)) {
				replacements.set(newName, {
					newName,
					expr: resolved.expr,
					type: resolved.type,
				});
			} else {
				additions.push({
					name: newName,
					expr: resolved.expr,
					type: resolved.type,
				});
			}
		}
		const fields: Field[] = [
			...state.fields.map((f) => {
				const rep = replacements.get(f.name);
				return rep ? { name: rep.newName, type: rep.type, nullable: true } : f;
			}),
			...additions.map((a) => ({
				name: a.name,
				type: a.type,
				nullable: true,
			})),
		];
		const columns: { name: string; expr: Expr }[] = [
			...state.fields.map((f) => {
				const rep = replacements.get(f.name);
				return rep
					? { name: rep.newName, expr: rep.expr }
					: { name: f.name, expr: col(f.name) };
			}),
			...additions.map((a) => ({ name: a.name, expr: a.expr })),
		];
		return {
			fields,
			plan: { kind: "project", input: state.plan, columns },
		};
	}
	if (op.type === "convert-types") {
		const conversions = op.state?.conversions ?? [];
		if (!conversions.length) return state;
		const convMap = new Map<string, string>();
		for (const c of conversions) {
			const name = columnName(c.column ?? c);
			if (name && c.type) convMap.set(name, String(c.type).toUpperCase());
		}
		const fields = state.fields.map((f) => {
			const targetType = convMap.get(f.name);
			return targetType ? { ...f, type: targetType } : f;
		});
		const columns = state.fields.map((f) => {
			const targetType = convMap.get(f.name);
			return {
				name: f.name,
				expr: targetType
					? ({ op: "cast", arg: col(f.name), targetType } as Expr)
					: col(f.name),
			};
		});
		return {
			fields,
			plan: { kind: "project", input: state.plan, columns },
		};
	}
	if (op.type === "find-and-replace" || op.type === "findAndReplace") {
		const st = op.state ?? op;
		const targetNames = new Set<string>(
			(st.columnNames ?? (st.columns ?? []).map(columnName)).filter(Boolean),
		);
		if (!targetNames.size) return state;
		const findType = String(st.findType ?? "exactStringCaseSensitive");
		const pattern = String(st.regexToFind ?? "");
		const replacement = String(st.replacement ?? "");
		const fields = state.fields.map((f) =>
			targetNames.has(f.name) ? { ...f, type: "STRING" } : f,
		);
		const columns = state.fields.map((f) => ({
			name: f.name,
			expr: targetNames.has(f.name)
				? ({
						op: "replace",
						arg: col(f.name),
						findType,
						pattern,
						replacement,
					} as Expr)
				: col(f.name),
		}));
		return {
			fields,
			plan: { kind: "project", input: state.plan, columns },
		};
	}
	if (op.type === "parse-date") {
		const st = op.state ?? {};
		const targetNames = new Set<string>(
			(st.columns ?? []).map(columnName).filter(Boolean),
		);
		if (!targetNames.size) return state;
		const format = String(st.format ?? "yyyy-MM-dd");
		const timezone = st.timezone ?? st.timeZone;
		const fields = state.fields.map((f) =>
			targetNames.has(f.name) ? { ...f, type: "TIMESTAMP" } : f,
		);
		const columns = state.fields.map((f) => ({
			name: f.name,
			expr: targetNames.has(f.name)
				? ({
						op: "parseDate",
						arg: col(f.name),
						format,
						timezone,
					} as Expr)
				: col(f.name),
		}));
		return {
			fields,
			plan: { kind: "project", input: state.plan, columns },
		};
	}
	if (op.type === "split-column" || op.type === "splitColumn") {
		const st = op.state ?? op;
		const srcCol =
			typeof st.column === "string" ? st.column : columnName(st.column);
		if (!srcCol) return state;
		const delimiter = String(st.delimiter ?? ",");
		const isRegex = Boolean(st.isRegex);
		const removeOrig = Boolean(st.removeOriginalColumn);
		const newColsList: Array<{ index: number; name: string }> = Array.isArray(
			st.newColumns,
		)
			? st.newColumns
			: st.newColumns && typeof st.newColumns === "object"
				? Object.entries(st.newColumns).map(([k, v]) => ({
						index: Number(k),
						name: String(v),
					}))
				: [];
		const baseFields = removeOrig
			? state.fields.filter((f) => f.name !== srcCol)
			: state.fields;
		const fields: Field[] = [
			...baseFields,
			...newColsList.map((nc) => ({
				name: nc.name,
				type: "STRING",
				nullable: true,
			})),
		];
		const columns: { name: string; expr: Expr }[] = [
			...baseFields.map((f) => ({ name: f.name, expr: col(f.name) })),
			...newColsList.map((nc) => ({
				name: nc.name,
				expr: {
					op: "splitPart",
					arg: col(srcCol),
					delimiter,
					isRegex,
					index: nc.index,
				} as Expr,
			})),
		];
		return {
			fields,
			plan: { kind: "project", input: state.plan, columns },
		};
	}
	if (op.type === "combine-columns" || op.type === "combineColumns") {
		const st = op.state ?? op;
		const inputCols: string[] = (st.inputColumns ?? [])
			.map((c: any) => (typeof c === "string" ? c : columnName(c)))
			.filter(Boolean);
		const newColName = String(st.newColumn ?? st.newColumnName ?? "");
		if (!inputCols.length || !newColName) return state;
		const delimiter = String(st.delimiter ?? "");
		const removeCombined = Boolean(st.removeCombinedColumns);
		const removeSet = removeCombined ? new Set(inputCols) : new Set<string>();
		const baseFields = state.fields.filter(
			(f) => !removeSet.has(f.name) && f.name !== newColName,
		);
		const fields: Field[] = [
			...baseFields,
			{ name: newColName, type: "STRING", nullable: true },
		];
		const columns: { name: string; expr: Expr }[] = [
			...baseFields.map((f) => ({ name: f.name, expr: col(f.name) })),
			{
				name: newColName,
				expr: {
					op: "concatWs",
					delimiter,
					args: inputCols.map((c) => col(c)),
				},
			},
		];
		return {
			fields,
			plan: { kind: "project", input: state.plan, columns },
		};
	}
	if (op.type === "duplicate-columns" || op.type === "duplicated") {
		const st = op.state ?? op;
		const list = st.duplicatedColumns ?? st.columnsToDuplicate ?? [];
		const dups = list
			.map((d: any) => ({
				orig: d.originalColumnName ?? columnName(d.column),
				newName: d.newColumnName,
			}))
			.filter((d: any) => d.orig && d.newName);
		if (!dups.length) return state;
		const fields: Field[] = [
			...state.fields,
			...dups.map((d: any) => {
				const origField = state.fields.find((f) => f.name === d.orig);
				return {
					name: d.newName,
					type: origField?.type ?? "STRING",
					nullable: true,
				};
			}),
		];
		const columns: { name: string; expr: Expr }[] = [
			...state.fields.map((f) => ({ name: f.name, expr: col(f.name) })),
			...dups.map((d: any) => ({
				name: d.newName,
				expr: col(d.orig),
			})),
		];
		return {
			fields,
			plan: { kind: "project", input: state.plan, columns },
		};
	}
	if (op.type === "reorder-columns") {
		const reordered: string[] = (op.state?.reorderedColumns ?? [])
			.map((c: any) => (typeof c === "string" ? c : columnName(c)))
			.filter(Boolean);
		if (!reordered.length) return state;
		return applyOp(state, { type: "select", columns: reordered }, params);
	}
	if (op.type === "column-editor") {
		const newCols = (op.state?.newColumns ?? []).filter(
			(nc: any) => nc?.columnInfo?.name,
		);
		const withNew = newCols.length
			? await applyOp(
					state,
					{
						type: "withAddedColumns",
						columns: newCols.map((nc: any) => nc.columnInfo),
					},
					params,
				)
			: state;
		const existing = op.state?.existingColumns;
		const newNames = new Set(newCols.map((nc: any) => nc.columnInfo.name));
		const added = Array.isArray(existing)
			? await applyOp(
					withNew,
					{
						type: "select",
						columns: withNew.fields
							.map((f) => f.name)
							.filter(
								(name) =>
									newNames.has(name) ||
									existing.some((c: any) => columnName(c) === name),
							),
					},
					params,
				)
			: withNew;
		if (!op.state?.selectDistinct) return added;
		return {
			fields: added.fields,
			plan: {
				kind: "aggregate",
				input: added.plan,
				groupBy: added.fields.map((field) => ({
					name: field.name,
					expr: col(field.name),
				})),
				metrics: [],
			},
		};
	}
	if (op.type === "unpivot") {
		const st = op.state ?? {};
		const keepColumns: string[] = (st.columnsToKeep ?? [])
			.map(columnName)
			.filter(Boolean);
		const unpivotColumns: string[] = (st.columnsToUnpivot ?? [])
			.map(columnName)
			.filter(Boolean);
		const nameCol = String(st.columnForConvertedColumnNames || "metric_name");
		const valueCol = String(st.columnForConvertedValues || "metric_value");
		if (!unpivotColumns.length) return state;
		const keepFields = keepColumns
			.map((k) => state.fields.find((f) => f.name === k))
			.filter((f): f is Field => f !== undefined);
		return {
			fields: [
				...keepFields,
				{ name: nameCol, type: "STRING", nullable: true },
				{ name: valueCol, type: "STRING", nullable: true },
			],
			plan: {
				kind: "unpivot",
				input: state.plan,
				keepColumns: keepFields.map((f) => f.name),
				unpivotColumns,
				nameCol,
				valueCol,
			},
		};
	}
	if (op.type === "join" || op.type === "join-columns" || op.type === "enrichment" || op.type === "curated-join" || op.type === "link") {
		const st = op.state ?? op;
		const rightState: SetState | undefined = op.rightState;
		if (!rightState) return state;
		const rawJoinType = String(
			st.joinType ?? (st.linkType === "REMOVE_MATCHING" ? "LEFT_ANTI" : st.linkType === "KEEP_MATCHING" ? "LEFT_SEMI" : "LEFT_JOIN"),
		).toUpperCase();
		const joinTypeMap: Record<
			string,
			"inner" | "left" | "right" | "full" | "semi" | "anti"
		> = {
			INNER: "inner",
			INNER_JOIN: "inner",
			LEFT: "left",
			LEFT_JOIN: "left",
			RIGHT: "right",
			RIGHT_JOIN: "right",
			FULL: "full",
			FULL_JOIN: "full",
			FULL_OUTER: "full",
			LEFT_SEMI: "semi",
			SEMI: "semi",
			KEEP_MATCHING: "semi",
			LEFT_ANTI: "anti",
			ANTI: "anti",
			REMOVE_MATCHING: "anti",
		};
		const joinType = joinTypeMap[rawJoinType] ?? "left";
		const pairs: [string, string][] = [];
		let matchAny = false;
		if (Array.isArray(st.matchConditions)) {
			matchAny = st.matchType === "OR" || st.matchType === "ANY";
			for (const mc of st.matchConditions) {
				const lCol = columnName(mc.sourceColumn);
				const rCol = columnName(mc.joinedColumn ?? mc.targetColumn);
				if (lCol && rCol) pairs.push([lCol, rCol]);
			}
		} else if (st.matchType?.terms) {
			matchAny = st.matchType.type === "ANY" || st.matchType.type === "OR";
			for (const term of st.matchType.terms) {
				const lCol = columnName(term.sourceColumn);
				const rCol = columnName(term.targetColumn);
				if (lCol && rCol) pairs.push([lCol, rCol]);
			}
		} else if (st.condition) {
			const collectPairs = (cond: any) => {
				if (!cond) return;
				if (cond.type === "or") matchAny = true;
				if (Array.isArray(cond.conditions)) {
					for (const c of cond.conditions) collectPairs(c);
				} else if (cond.left && cond.right) {
					const lCol = columnName(cond.left);
					const rCol = columnName(cond.right);
					if (lCol && rCol) pairs.push([lCol, rCol]);
				}
			};
			collectPairs(st.condition);
		}
		if (!pairs.length && state.fields[0] && rightState.fields[0]) {
			const common = state.fields.find((lf) =>
				rightState.fields.some((rf) => rf.name === lf.name),
			);
			if (common) pairs.push([common.name, common.name]);
		}
		const excludedLeft = new Set<string>(
			(st.excludedSourceColumns ?? []).map(columnName).filter(Boolean),
		);
		const leftCols = st.leftColumns
			? (st.leftColumns as any[]).map(columnName).filter(Boolean)
			: state.fields
					.map((f) => f.name)
					.filter((n) => !excludedLeft.has(n));
		const rightColsRaw =
			st.rightColumns ?? st.joinedColumns ?? st.targetColumns;
		const rightCols: string[] =
			joinType === "semi" || joinType === "anti"
				? []
				: Array.isArray(rightColsRaw)
					? rightColsRaw.map(columnName).filter(Boolean)
					: rightState.fields.map((f) => f.name);
		const srcPrefix = st.sourcePrefix ?? st.migrationSourcePrefix ?? "";
		const tgtPrefix = st.targetPrefix ?? st.joinPrefix ?? "";
		const selectColumns: { side: "left" | "right"; col: string; alias: string }[] = [];
		const fields: Field[] = [];
		const usedNames = new Set<string>();
		for (const lName of leftCols) {
			const lf = state.fields.find((f) => f.name === lName);
			if (!lf) continue;
			const alias = srcPrefix ? `${srcPrefix}_${lName}` : lName;
			usedNames.add(alias);
			selectColumns.push({ side: "left", col: lName, alias });
			fields.push({ name: alias, type: lf.type, nullable: true });
		}
		for (const rName of rightCols) {
			const rf = rightState.fields.find((f) => f.name === rName);
			if (!rf) continue;
			let alias = tgtPrefix ? `${tgtPrefix}_${rName}` : rName;
			if (usedNames.has(alias)) alias = `${tgtPrefix || "joined"}_${rName}`;
			usedNames.add(alias);
			selectColumns.push({ side: "right", col: rName, alias });
			fields.push({ name: alias, type: rf.type, nullable: true });
		}
		let plan: Plan = {
			kind: "join",
			left: state.plan,
			right: rightState.plan,
			on: pairs,
			type: joinType,
			matchAny,
			selectColumns,
		};
		if (st.selectDistinct || st.removeDuplicates) {
			plan = {
				kind: "aggregate",
				input: plan,
				groupBy: fields.map((f) => ({ name: f.name, expr: col(f.name) })),
				metrics: [],
			};
		}
		return { fields, plan };
	}
	if (op.type === "setMath" || op.type === "crossTypeSetMath" || op.type === "join-rows" || op.type === "set-math") {
		const st = op.state ?? op;
		const rightState: SetState | undefined = op.rightState;
		if (!rightState) return state;
		const rawOp = String(st.operation ?? "UNION").toUpperCase();
		const opMap: Record<
			string,
			"UNION" | "UNION_DISTINCT" | "INTERSECT" | "SUBTRACT"
		> = {
			ADD: "UNION",
			UNION: "UNION",
			UNION_ALL: "UNION",
			UNION_DISTINCT: "UNION_DISTINCT",
			INTERSECT: "INTERSECT",
			SUBTRACT: "SUBTRACT",
			EXCEPT: "SUBTRACT",
		};
		const operation = opMap[rawOp] ?? "UNION";
		if (
			st.matchOption === "MATCH_ON" &&
			Array.isArray(st.matchType?.terms) &&
			st.matchType.terms.length > 0 &&
			(operation === "INTERSECT" || operation === "SUBTRACT")
		) {
			return applyOp(
				state,
				{
					type: "join",
					rightState,
					state: {
						joinType: operation === "INTERSECT" ? "LEFT_SEMI" : "LEFT_ANTI",
						matchType: st.matchType,
					},
				},
				params,
			);
		}
		const byName = st.mode !== "BY_COLUMN_POSITION";
		return {
			fields: state.fields,
			plan: {
				kind: "setOp",
				left: state.plan,
				right: rightState.plan,
				operation,
				byName,
			},
		};
	}
	return state;
};

export const compile = async (
	plan: PlanOps,
	params: Params,
): Promise<SetState | undefined> => {
	const fields = await datasetFields(plan.root.rid, plan.root.branch);
	if (!fields) return undefined;
	const branch = resolveBranch(plan.root.rid, plan.root.branch);
	const source = scan(plan.root.rid, undefined, branch);
	let state: SetState = {
		plan: plan.root.restrictedViewRid
			? guardView(source, plan.root.restrictedViewRid, plan.root.rid)
			: source,
		fields,
	};
	for (const op of plan.ops) state = await applyOp(state, op, params);
	return state;
};

const normalize = (value: unknown, type: string) => {
	if (value === null || value === undefined) return null;
	const upper = type.toUpperCase();
	if (
		["INTEGER", "LONG", "SHORT", "BYTE", "DOUBLE", "FLOAT", "DECIMAL"].includes(
			upper,
		)
	) {
		const number = Number(value);
		return Number.isNaN(number) ? null : number;
	}
	if (upper === "BOOLEAN") return value === true || Number(value) === 1;
	return value;
};

export const tableResult = (
	columns: string[],
	rows: unknown[][],
	types: string[],
) => ({
	"@type": "tablev2",
	columns,
	columnTypes: columns.map((_, c) => ({ type: types[c] })),
	results: columns.map((_, c) => rows.map((row) => row[c] ?? null)),
	resultSize: rows.length,
	resultQueryLimit: 1000,
	truncated: false,
});

export const runState = async (state: SetState, rowLimit?: number | null) => {
	const result = await execute(
		rowLimit == null ? state.plan : limit(state.plan, rowLimit),
		rowLimit === null ? { maxRows: 0 } : undefined,
	);
	const names = result.columns.map((column) => column.name);
	const types = names.map(
		(name, index) =>
			state.fields.find((field) => field.name === name)?.type.toUpperCase() ??
			(typeof result.rows[0]?.[index] === "number" ? "DOUBLE" : "STRING"),
	);
	return tableResult(
		names,
		result.rows.map((row) =>
			row.map((value, index) => normalize(value, types[index])),
		),
		types,
	);
};

export const runCount = async (state: SetState) =>
	runState(
		{
			fields: [{ name: "latitude_alias_count", type: "LONG", nullable: false }],
			plan: {
				kind: "aggregate",
				input: state.plan,
				groupBy: [],
				metrics: [{ name: "latitude_alias_count", fn: "count" }],
			},
		},
		1,
	);

const exactVal = (value: unknown) => ({
	type: "exactValue" as const,
	exactValue: { value: value === null || value === undefined ? "" : String(value) },
});

const numericTypes = new Set([
	"INTEGER",
	"LONG",
	"SHORT",
	"BYTE",
	"DOUBLE",
	"FLOAT",
	"DECIMAL",
	"NUMBER",
]);

const computeSingleColumnStats = (
	values: unknown[],
	colType: string,
	rowCount: number,
) => {
	const nonNull = values.filter((v) => v !== null && v !== undefined && v !== "");
	const nullCount = rowCount - nonNull.length;
	const uniqueValues = new Set(nonNull.map((v) => String(v)));
	const uniqueCount = uniqueValues.size;
	const upper = colType.toUpperCase();

	if (nonNull.length === 0) {
		return {
			type: "emptyColumnStats",
			emptyColumnStats: {
				nullCount: exactVal(nullCount),
			},
		};
	}

	if (upper === "BOOLEAN") {
		let trueCount = 0;
		let falseCount = 0;
		for (const v of nonNull) {
			if (
				v === true ||
				v === 1 ||
				String(v).toLowerCase() === "true" ||
				String(v) === "1"
			)
				trueCount++;
			else falseCount++;
		}
		return {
			type: "booleanColumnStats",
			booleanColumnStats: {
				trueCount: exactVal(trueCount),
				falseCount: exactVal(falseCount),
				nullCount: exactVal(nullCount),
			},
		};
	}

	if (numericTypes.has(upper)) {
		const nums = nonNull
			.map((v) => Number(v))
			.filter((n) => Number.isFinite(n))
			.sort((a, b) => a - b);
		if (nums.length === 0) {
			return {
				type: "emptyColumnStats",
				emptyColumnStats: { nullCount: exactVal(nullCount) },
			};
		}
		const min = nums[0];
		const max = nums[nums.length - 1];
		const sum = nums.reduce((acc, n) => acc + n, 0);
		const mean = sum / nums.length;
		const mid = Math.floor(nums.length / 2);
		const median =
			nums.length % 2 === 1 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
		const variance =
			nums.reduce((acc, n) => acc + (n - mean) ** 2, 0) / nums.length;
		const stddev = Math.sqrt(variance);
		const bucketCount = Math.min(10, Math.max(1, uniqueCount));
		const distribution: Array<{
			leftBound: number;
			rightBound: number;
			probability: number;
		}> = [];
		if (min === max) {
			distribution.push({
				leftBound: min,
				rightBound: max,
				probability: 1,
			});
		} else {
			const step = (max - min) / bucketCount;
			const counts = new Array<number>(bucketCount).fill(0);
			for (const n of nums) {
				const idx = Math.min(
					bucketCount - 1,
					Math.max(0, Math.floor((n - min) / step)),
				);
				counts[idx]++;
			}
			for (let i = 0; i < bucketCount; i++) {
				distribution.push({
					leftBound: Number((min + i * step).toFixed(4)),
					rightBound: Number((min + (i + 1) * step).toFixed(4)),
					probability: counts[i] / nums.length,
				});
			}
		}
		return {
			type: "numericColumnStats",
			numericColumnStats: {
				nullCount: exactVal(nullCount),
				uniqueCount: exactVal(uniqueCount),
				min: exactVal(min),
				max: exactVal(max),
				mean: exactVal(Number(mean.toFixed(4))),
				median: exactVal(Number(median.toFixed(4))),
				sum: exactVal(Number(sum.toFixed(4))),
				variance: exactVal(Number(variance.toFixed(4))),
				stddev: exactVal(Number(stddev.toFixed(4))),
				distribution,
			},
		};
	}

	const strs = nonNull.map((v) => String(v)).sort();
	const min = strs[0] ?? "";
	const max = strs[strs.length - 1] ?? "";

	if (upper === "DATE" || upper === "TIMESTAMP") {
		return {
			type: "dateColumnStats",
			dateColumnStats: {
				nullCount: exactVal(nullCount),
				uniqueCount: exactVal(uniqueCount),
				min: exactVal(min),
				max: exactVal(max),
			},
		};
	}

	const freqMap = new Map<string, number>();
	for (const s of strs) freqMap.set(s, (freqMap.get(s) ?? 0) + 1);
	const frequentItems = [...freqMap.entries()]
		.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
		.slice(0, 10)
		.map(([value, count]) => ({
			value,
			frequency: exactVal(count),
		}));

	return {
		type: "stringColumnStats",
		stringColumnStats: {
			nullCount: exactVal(nullCount),
			uniqueCount: exactVal(uniqueCount),
			min: exactVal(min),
			max: exactVal(max),
			frequentItems,
		},
	};
};

export const runColumnStats = async (
	state: SetState,
	requestedColumns?: string[],
) => {
	const table = await runState(state, 10_000);
	const rowCount = table.resultSize;
	const targetSet =
		Array.isArray(requestedColumns) && requestedColumns.length > 0
			? new Set(requestedColumns)
			: null;
	const columns: Record<string, unknown> = {};
	const foundryFieldSchemaByColumnIdentifier: Record<string, { type: string }> =
		{};
	for (let c = 0; c < table.columns.length; c++) {
		const name = table.columns[c];
		const colType = table.columnTypes[c]?.type ?? "STRING";
		foundryFieldSchemaByColumnIdentifier[name] = { type: colType };
		if (targetSet && !targetSet.has(name)) continue;
		const values = table.results[c] ?? [];
		columns[name] = computeSingleColumnStats(values, colType, rowCount);
	}
	return {
		"@type": "stats",
		datasetStats: {
			rowCount: exactVal(rowCount),
			columns,
		},
		foundryFieldSchemaByColumnIdentifier,
	};
};

export const runColumnEnumeration = async (
	state: SetState,
	column: string,
	rowLimit = 1000,
) => {
	const resolved = resolveColumn(
		{ identifier: column, name: column },
		state.fields,
	);
	const enumState: SetState = {
		fields: [
			{ name: column, type: resolved.type, nullable: true },
			{ name: "AGGREGATE_COLUM_0", type: "LONG", nullable: false },
		],
		plan: sortBy(
			{
				kind: "aggregate",
				input: state.plan,
				groupBy: [{ name: column, expr: resolved.expr }],
				metrics: [{ name: "AGGREGATE_COLUM_0", fn: "count" }],
			},
			[column],
		),
	};
	return runState(enumState, rowLimit > 0 ? rowLimit : 1000);
};

type AggregateRequest = {
	aggregates?: Array<{
		alias: string;
		column?: { identifier?: string } | null;
		type: string;
	}>;
	groupBy?: Array<{
		identifier?: string;
		alias?: string;
		columnInfo?: any;
		column?: any;
	}>;
	limit?: number;
};

export const aggregateState = async (
	base: SetState,
	request: AggregateRequest,
): Promise<SetState> => {
	const groups: Dim[] = [];
	for (const group of request.groupBy ?? []) {
		let info = group.columnInfo ??
			group.column ?? { identifier: group.identifier };
		if (needsRange(info)) {
			const inner = resolveColumn(info.column, base.fields);
			const range = await execute({
				kind: "aggregate",
				input: base.plan,
				groupBy: [],
				metrics: [
					{ name: "min", fn: "min", expr: inner.expr },
					{ name: "max", fn: "max", expr: inner.expr },
				],
			});
			info = {
				...info,
				min: Number(range.rows[0]?.[0] ?? 0),
				max: Number(range.rows[0]?.[1] ?? 0),
			};
		}
		groups.push({
			name: group.alias ?? group.identifier ?? columnName(info),
			res: resolveColumn(info, base.fields),
		});
	}
	const metrics: { name: string; fn: MetricFn; expr?: Expr; type: string }[] =
		[];
	for (const item of request.aggregates ?? []) {
		const input =
			item.column?.identifier && item.column.identifier !== "*"
				? resolveColumn(item.column, base.fields)
				: undefined;
		const metric = metricOf(item.type, input);
		if (!metric) throw new Error(`Unsupported aggregate: ${item.type}`);
		metrics.push({
			name: item.alias,
			fn: metric.fn,
			expr: input?.expr,
			type: metric.type,
		});
	}
	return {
		fields: [
			...groups.map((dim) => ({
				name: dim.name,
				type: dim.res.type,
				nullable: true,
			})),
			...metrics.map((metric) => ({
				name: metric.name,
				type: metric.type,
				nullable: true,
			})),
		],
		plan: sortBy(
			{
				kind: "aggregate",
				input: base.plan,
				groupBy: groups.map((dim) => ({ name: dim.name, expr: dim.res.expr })),
				metrics: metrics.map(({ name, fn, expr }) => ({ name, fn, expr })),
			},
			groups.map((dim) => dim.name),
		),
	};
};

export const runAggregate = async (
	base: SetState,
	request: AggregateRequest,
) => {
	const state = await aggregateState(base, request);
	return runState(
		state,
		request.limit && request.limit > 0 ? request.limit : 1000,
	);
};

export type RootResolver = (description: any) => Promise<SetState | undefined>;

export const evaluateDescription = async (
	parent: SetState,
	description: any,
	root: RootResolver,
	params: Params = {},
	externalSets: Record<string, any> = {},
): Promise<SetState | undefined> => {
	if (!description) return undefined;
	if (description.type === "parentPlaceholder") return parent;
	if (description.type === "external") {
		const extDesc = externalSets[description.name];
		return extDesc
			? evaluateDescription(parent, extDesc, root, params, externalSets)
			: undefined;
	}
	if (
		description.type === "fossantirPlan" ||
		description.type === "initial" ||
		description.refRid ||
		description.restrictedViewRid ||
		description.tableRid ||
		description.identifier
	)
		return root(description);
	if (description.type === "aggregate") {
		const base = await evaluateDescription(
			parent,
			description.baseSet ?? description.parent,
			root,
			params,
			externalSets,
		);
		return base && aggregateState(base, description);
	}
	if (description.type === "aggregateFilter") {
		const base = await evaluateDescription(
			parent,
			description.baseSet ?? description.parent,
			root,
			params,
			externalSets,
		);
		return (
			base &&
			applyOp(
				base,
				{
					type: "rank-filter",
					state: {
						keyColumn: description.keyColumn,
						aggregate: description.aggregate,
						limit: description.limit,
						topOrBottom: description.topOrBottom,
						keepOrRemove: description.keepOrRemove,
					},
				},
				params,
			)
		);
	}
	if (description?.type === "withReplacedColumns") {
		let base = await evaluateDescription(parent, description.parent, root);
		for (const replacement of description.replacedColumns ?? []) {
			if (base && replacement.type === "renamedColumn") {
				base = await applyOp(
					base,
					{
						type: "rename",
						state: {
							column: replacement.columnName,
							newName: replacement.newColumnName,
						},
					},
					{},
				);
			}
		}
		return base;
	}
	if (description.type === "orderBy" || description.type === "sorted") {
		const base = await evaluateDescription(
			parent,
			description.parent ?? description.baseSet,
			root,
			params,
			externalSets,
		);
		if (!base) return undefined;
		const keys =
			description.type === "sorted"
				? (description.sortedColumns ?? []).map((item: any) => ({
						expr: col(columnName(item.column ?? item)),
						desc: item.direction === "DESCENDING",
					}))
				: (description.columns ?? []).map((column: any) => ({
						expr: col(column.identifier ?? column.name),
						desc:
							description.sortDirection?.[column.identifier ?? column.name] ===
							"DESCENDING",
					}));
		return { ...base, plan: { kind: "sort", input: base.plan, keys } };
	}
	if (description.type === "limit") {
		const base = await evaluateDescription(
			parent,
			description.parent ?? description.baseSet,
			root,
			params,
			externalSets,
		);
		return (
			base && { ...base, plan: limit(base.plan, Number(description.limit)) }
		);
	}
	if (description.type === "selectColumns") {
		const base = await evaluateDescription(
			parent,
			description.origin ?? description.parent,
			root,
			params,
			externalSets,
		);
		const cols = (
			description.selectedColumns ??
			description.columns ??
			[]
		).map((column: any) => column.identifier ?? column.name ?? column);
		return base && applyOp(base, { type: "select", columns: cols }, params);
	}
	if (description.type === "selectDistinct") {
		const base = await evaluateDescription(
			parent,
			description.parent ?? description.baseSet,
			root,
			params,
			externalSets,
		);
		return base && applyOp(base, { type: "selectDistinct" }, params);
	}
	if (description.type === "filter") {
		const base = await evaluateDescription(
			parent,
			description.baseSet ?? description.parent,
			root,
			params,
			externalSets,
		);
		if (!base) return undefined;
		if (description.filterExpression?.expression) {
			const res = sanitizeSqlExpr(
				description.filterExpression.expression,
				base.fields,
				params,
			);
			return { ...base, plan: filter(base.plan, res.expr) };
		}
		if (description.filterGroup) {
			return applyOp(base, { type: "filter", state: description }, params);
		}
		return base;
	}
	if (
		description.type === "withAddedColumns" ||
		description.type === "replaceColumns" ||
		description.type === "withReplacedColumns"
	) {
		if (
			description.type === "selectColumns" ||
			(description.type === "withAddedColumns" &&
				description.parent?.type === "replaceColumns" &&
				Array.isArray(description.parent?.newColumns) &&
				String(description.parent.newColumns[0]?.expression ?? "").startsWith(
					"explode(array(struct(",
				))
		) {
			const unpivotReplace = description.parent;
			const base = await evaluateDescription(
				parent,
				unpivotReplace.parent,
				root,
				params,
				externalSets,
			);
			if (!base) return undefined;
			const rawExpr = String(unpivotReplace.newColumns[0].expression);
			const unpivotCols: string[] = [];
			for (const m of rawExpr.matchAll(/struct\('([^']*)'\s*AS\s*key/g)) {
				unpivotCols.push(m[1]);
			}
			const added = description.columns ?? [];
			const nameCol = added[0]?.name ?? "key";
			const valueCol = added[1]?.name ?? "val";
			const keepCols = base.fields
				.map((f) => f.name)
				.filter((n) => !unpivotCols.includes(n));
			return applyOp(
				base,
				{
					type: "unpivot",
					state: {
						columnsToKeep: keepCols.map((n) => ({ name: n, identifier: n })),
						columnsToUnpivot: unpivotCols.map((n) => ({
							name: n,
							identifier: n,
						})),
						columnForConvertedColumnNames: nameCol,
						columnForConvertedValues: valueCol,
					},
				},
				params,
			);
		}
		const base = await evaluateDescription(
			parent,
			description.parent ?? description.baseSet,
			root,
			params,
			externalSets,
		);
		return base && applyOp(base, description, params);
	}
	if (
		description.type === "findAndReplace" ||
		description.type === "splitColumn" ||
		description.type === "combineColumns" ||
		description.type === "duplicated"
	) {
		const base = await evaluateDescription(
			parent,
			description.parent ?? description.baseSet,
			root,
			params,
			externalSets,
		);
		return base && applyOp(base, description, params);
	}
	if (description.type === "join") {
		const left = await evaluateDescription(
			parent,
			description.left,
			root,
			params,
			externalSets,
		);
		const right = await evaluateDescription(
			parent,
			description.right,
			root,
			params,
			externalSets,
		);
		if (!left || !right) return undefined;
		return applyOp(
			left,
			{ type: "join", state: description, rightState: right },
			params,
		);
	}
	if (
		description.type === "setMath" ||
		description.type === "crossTypeSetMath"
	) {
		const left = await evaluateDescription(
			parent,
			description.left,
			root,
			params,
			externalSets,
		);
		const right = await evaluateDescription(
			parent,
			description.right,
			root,
			params,
			externalSets,
		);
		if (!left || !right) return undefined;
		return applyOp(
			left,
			{ type: description.type, state: description, rightState: right },
			params,
		);
	}
	return undefined;
};

const viewerAggregate = async (
	parent: SetState,
	groups: Array<{ alias: string; info: any }>,
	metric: { alias: string; column?: any; type?: string },
) => {
	const state = await aggregateState(parent, {
		groupBy: groups.map((group) => ({
			alias: group.alias,
			columnInfo: group.info,
		})),
		aggregates: [
			{
				alias: metric.alias,
				column: metric.column ?? null,
				type: metric.type ?? "COUNT",
			},
		],
	});
	return runState(state, 1000);
};

const totalOf = async (parent: SetState, column: any, type: string) =>
	runState(
		await aggregateState(parent, {
			groupBy: [],
			aggregates: [
				{ alias: "latitude_alias_total", column: column ?? null, type },
			],
		}),
		1,
	);

const distribution = async (parent: SetState, state: any) => {
	const inner = resolveColumn(state.bucketColumn, parent.fields);
	const range = await execute({
		kind: "aggregate",
		input: parent.plan,
		groupBy: [],
		metrics: [
			{ name: "min", fn: "min", expr: inner.expr },
			{ name: "max", fn: "max", expr: inner.expr },
		],
	});
	const low = range.rows[0]?.[0];
	const high = range.rows[0]?.[1];
	const min = low === null || low === undefined ? Number.NaN : Number(low);
	const max = high === null || high === undefined ? Number.NaN : Number(high);
	const count = Math.max(1, Number(state.numBuckets) || 100);
	const types = ["STRING", "DOUBLE"];
	if (!Number.isFinite(min) || !Number.isFinite(max))
		return tableResult(["x", "y"], [], types);
	const width = max > min ? (max - min) / count : 1;
	const last = max > min ? min + width * (count - 1) : min;
	const metric = metricOf(
		state.aggregateType ?? "COUNT",
		state.aggregateColumn
			? resolveColumn(state.aggregateColumn, parent.fields)
			: undefined,
	);
	if (!metric)
		throw new Error(`Unsupported aggregate: ${state.aggregateType}`);
	const bucket: Expr = {
		op: "when",
		cond: { op: "gte", left: inner.expr, right: lit(last) },
		yes: lit(last),
		no: { op: "bucket", arg: inner.expr, width, origin: min },
	};
	const result = await execute({
		kind: "sort",
		input: {
			kind: "aggregate",
			input: filter(parent.plan, not({ op: "isNull", arg: inner.expr })),
			groupBy: [{ name: "x", expr: bucket }],
			metrics: [
				{
					name: "y",
					fn: metric.fn,
					expr: state.aggregateColumn
						? resolveColumn(state.aggregateColumn, parent.fields).expr
						: undefined,
				},
			],
		},
		keys: [{ expr: col("x"), desc: false }],
	} as Plan);
	return tableResult(
		["x", "y"],
		result.rows.map((row) => {
			const start = Number(row[0]);
			return [
				{ lowerBound: start, upperBound: start + width },
				normalize(row[1], "DOUBLE"),
			];
		}),
		types,
	);
};

const geohashAlphabet = "0123456789bcdefghjkmnpqrstuvwxyz";

const heatmap = async (parent: SetState, state: any) => {
	const metric = metricOf(
		state.valueColumnAggregate ?? "COUNT",
		state.valueColumn ? resolveColumn(state.valueColumn, parent.fields) : undefined,
	);
	if (!metric)
		throw new Error(`Unsupported aggregate: ${state.valueColumnAggregate}`);
	const usesPoints = state.latitudeColumn && state.longitudeColumn;
	const key: Expr = usesPoints
		? {
				op: "geohash",
				lat: resolveColumn(state.latitudeColumn, parent.fields).expr,
				lon: resolveColumn(state.longitudeColumn, parent.fields).expr,
				precision: 5,
			}
		: resolveColumn(state.geohashColumn, parent.fields).expr;
	const result = await execute({
		kind: "aggregate",
		input: filter(parent.plan, not({ op: "isNull", arg: key })),
		groupBy: [{ name: "latitude_alias_geohash", expr: key }],
		metrics: [
			{
				name: "latitude_alias_value",
				fn: metric.fn,
				expr: state.valueColumn
					? resolveColumn(state.valueColumn, parent.fields).expr
					: undefined,
			},
		],
	} as Plan);
	const toNumber = (value: unknown) =>
		usesPoints
			? Number(value)
			: String(value)
					.toLowerCase()
					.split("")
					.reduce((total, char) => total * 32 + geohashAlphabet.indexOf(char), 0);
	return tableResult(
		["latitude_alias_geohash", "latitude_alias_value"],
		result.rows
			.map((row) => [toNumber(row[0]), normalize(row[1], "DOUBLE")])
			.filter(([hash]) => Number.isFinite(hash) && (hash as number) > 0)
			.slice(0, 10000),
		["LONG", "DOUBLE"],
	);
};

export const viewerResults = async (
	type: string | undefined,
	parent: SetState,
	state: any,
): Promise<Record<string, unknown> | undefined> => {
	if (!state) return undefined;
	if (type === "histogram") {
		if (!state.groupBy) return undefined;
		const aggregateType = state.aggregateType ?? "COUNT";
		const main = await viewerAggregate(
			parent,
			[{ alias: "latitude_alias_groupby", info: state.groupBy }],
			{
				alias: "latitude_alias_aggregate",
				column: state.aggregate,
				type: aggregateType,
			},
		);
		const wantsTotal =
			state.displayType === null ||
			state.displayType === undefined ||
			state.displayType === "PERCENT";
		return wantsTotal
			? { main, total: await totalOf(parent, state.aggregate, aggregateType) }
			: { main };
	}
	if (type === "timeseries") {
		if (!state.timeColumn) return undefined;
		const time = {
			alias: "latitude_alias_x",
			info: {
				timeBucket: state.timeBucket ?? "DAY",
				column: state.timeColumn,
				timeZone: state.timezone ?? "UTC",
			},
		};
		const metric = {
			alias: "latitude_alias_y",
			column: state.valueColumn,
			type: state.valueColumnAggregate ?? "COUNT",
		};
		if (state.includeOverall || !state.seriesColumn)
			return { single: await viewerAggregate(parent, [time], metric) };
		return {
			multi: await viewerAggregate(
				parent,
				[time, { alias: "latitude_alias_series", info: state.seriesColumn }],
				metric,
			),
		};
	}
	if (type === "grid") {
		if (!state.xColumn || !state.yColumn) return undefined;
		return {
			main: await viewerAggregate(
				parent,
				[
					{ alias: "latitude_alias_xcolumn", info: state.xColumn },
					{ alias: "latitude_alias_ycolumn", info: state.yColumn },
				],
				{
					alias: "latitude_alias_value",
					column: state.valueColumn,
					type: state.valueColumnAggregate ?? "COUNT",
				},
			),
		};
	}
	if (type === "heatmap") {
		const hasPoints = state.latitudeColumn && state.longitudeColumn;
		if (!hasPoints && !state.geohashColumn) return undefined;
		return { main: await heatmap(parent, state) };
	}
	if (type === "distribution") {
		if (!state.bucketColumn) return undefined;
		return { main: await distribution(parent, state) };
	}
	return undefined;
};
