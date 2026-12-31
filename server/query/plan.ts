export type WindowFn = "sum" | "avg" | "min" | "max" | "stddev" | "variance";

export type Expr =
	| { op: "col"; name: string }
	| { op: "lit"; value: string | number | boolean | null }
	| { op: "true" }
	| { op: "false" }
	| {
			op: "eq" | "ne" | "lt" | "lte" | "gt" | "gte";
			left: Expr;
			right: Expr;
	  }
	| { op: "in"; arg: Expr; values: (string | number | boolean)[] }
	| { op: "inPlan"; arg: Expr; plan: Plan }
	| { op: "and" | "or"; args: Expr[] }
	| { op: "not"; arg: Expr }
	| { op: "isNull"; arg: Expr }
	| { op: "notEmpty"; arg: Expr }
	| {
			op: "contains" | "startsWith";
			arg: Expr;
			value: string;
			caseSensitive?: boolean;
	  }
	| { op: "regex"; arg: Expr; pattern: string; ignoreCase?: boolean }
	| { op: "lower"; arg: Expr }
	| { op: "when"; cond: Expr; yes: Expr; no?: Expr }
	| { op: "bucket"; arg: Expr; width: number; origin?: number }
	| { op: "geohash"; lat: Expr; lon: Expr; precision: number }
	| { op: "timeBucket"; arg: Expr; unit: TimeUnit; tz?: string }
	| { op: "timePart"; arg: Expr; part: TimePart; tz?: string }
	| { op: "epochMs" | "monthIndex"; arg: Expr }
	| {
			op: "arith";
			fn: "add" | "sub" | "mul" | "div" | "mod";
			left: Expr;
			right: Expr;
	  }
	| { op: "cast"; arg: Expr; targetType: string }
	| { op: "concatWs"; delimiter: string; args: Expr[] }
	| {
			op: "splitPart";
			arg: Expr;
			delimiter: string;
			isRegex?: boolean;
			index: number;
	  }
	| {
			op: "replace";
			arg: Expr;
			findType: string;
			pattern: string;
			replacement: string;
	  }
	| { op: "parseDate"; arg: Expr; format: string; timezone?: string }
	| { op: "parseNumber"; arg: Expr; commaDecimal?: boolean }
	| {
			op: "window";
			fn: WindowFn;
			arg: Expr;
			orderBy: Expr;
			partitionBy?: Expr;
	  }
	| { op: "func"; fn: string; args: Expr[] }
	| {
			op: "over";
			fn: OverFn;
			args: Expr[];
			partitionBy: Expr[];
			orderBy: { expr: Expr; desc?: boolean }[];
			frame?: "running" | "partition";
	  }
	| { op: "textSearch"; args: Expr[]; terms: string[] }
	| { op: "rawSql"; sql: string; refused?: string };

export type OverFn =
	| "rowNumber"
	| "rank"
	| "denseRank"
	| "percentRank"
	| "ntile"
	| "lag"
	| "lead"
	| "first"
	| "last"
	| "sum"
	| "avg"
	| "min"
	| "max"
	| "count";

export type TimeUnit =
	| "second"
	| "minute"
	| "hour"
	| "day"
	| "week"
	| "weekMonday"
	| "month"
	| "year";

export type TimePart =
	| "hourOfDay"
	| "dayOfWeek"
	| "dayOfMonth"
	| "dayOfYear"
	| "weekOfYear"
	| "monthOfYear";

export type MetricFn =
	| "count"
	| "countOf"
	| "sum"
	| "avg"
	| "min"
	| "max"
	| "distinct"
	| "countDistinct"
	| "median"
	| "stddev"
	| "variance"
	| "nullCount"
	| "percentNull";

export type Plan =
	| {
			kind: "scan";
			dataset: string;
			sinceTxnRid?: string;
			branch?: string;
			engine?: string;
	  }
	| { kind: "filter"; input: Plan; where: Expr }
	| { kind: "project"; input: Plan; columns: { name: string; expr: Expr }[] }
	| {
			kind: "aggregate";
			input: Plan;
			groupBy: { name: string; expr: Expr }[];
			metrics: { name: string; fn: MetricFn; expr?: Expr }[];
	  }
	| { kind: "sort"; input: Plan; keys: { expr: Expr; desc?: boolean }[] }
	| { kind: "limit"; input: Plan; limit: number; offset?: number }
	| {
			kind: "join";
			left: Plan;
			right: Plan;
			on: [string, string][];
			type: "inner" | "left" | "right" | "full" | "semi" | "anti";
			matchAny?: boolean;
			selectColumns?: {
				side: "left" | "right";
				col: string;
				alias: string;
			}[];
	  }
	| {
			kind: "setOp";
			left: Plan;
			right: Plan;
			operation: "UNION" | "UNION_DISTINCT" | "INTERSECT" | "SUBTRACT";
			byName?: boolean;
	  }
	| {
			kind: "unpivot";
			input: Plan;
			keepColumns: string[];
			unpivotColumns: string[];
			nameCol: string;
			valueCol: string;
	  };

export const col = (name: string): Expr => ({ op: "col", name });
export const lit = (value: string | number | boolean | null): Expr => ({
	op: "lit",
	value,
});
export const and = (...args: Expr[]): Expr => {
	const kept = args.filter((arg) => arg.op !== "true");
	if (kept.some((arg) => arg.op === "false")) return { op: "false" };
	if (!kept.length) return { op: "true" };
	return kept.length === 1 ? kept[0] : { op: "and", args: kept };
};
export const or = (...args: Expr[]): Expr => {
	const kept = args.filter((arg) => arg.op !== "false");
	if (kept.some((arg) => arg.op === "true")) return { op: "true" };
	if (!kept.length) return { op: "false" };
	return kept.length === 1 ? kept[0] : { op: "or", args: kept };
};
export const not = (arg: Expr): Expr => {
	if (arg.op === "true") return { op: "false" };
	if (arg.op === "false") return { op: "true" };
	return { op: "not", arg };
};

export const scan = (
	dataset: string,
	sinceTxnRid?: string,
	branch?: string,
): Plan => {
	const node: Plan = { kind: "scan", dataset, sinceTxnRid };
	if (branch) node.branch = branch;
	return node;
};
export const filter = (input: Plan, where: Expr): Plan =>
	where.op === "true" ? input : { kind: "filter", input, where };

export const limit = (input: Plan, limit: number, offset?: number): Plan => ({
	kind: "limit",
	input,
	limit,
	offset,
});

export const scanNodesOf = (
	plan: Plan,
): Extract<Plan, { kind: "scan" }>[] => {
	if (plan.kind === "scan") return [plan];
	if (plan.kind === "join" || plan.kind === "setOp")
		return [...scanNodesOf(plan.left), ...scanNodesOf(plan.right)];
	return scanNodesOf(plan.input);
};

export const scansOf = (plan: Plan): string[] => {
	if (plan.kind === "scan") return [plan.dataset];
	if (plan.kind === "join" || plan.kind === "setOp")
		return [...scansOf(plan.left), ...scansOf(plan.right)];
	return scansOf(plan.input);
};

export const subPlansOf = (expr: Expr): Plan[] => {
	if (expr.op === "inPlan") return [expr.plan];
	if (expr.op === "when")
		return [
			...subPlansOf(expr.cond),
			...subPlansOf(expr.yes),
			...(expr.no ? subPlansOf(expr.no) : []),
		];
	if (
		expr.op === "and" ||
		expr.op === "or" ||
		expr.op === "concatWs" ||
		expr.op === "func" ||
		expr.op === "over"
	)
		return expr.args.flatMap(subPlansOf);
	if ("arg" in expr) return subPlansOf(expr.arg);
	if ("left" in expr)
		return [...subPlansOf(expr.left), ...subPlansOf(expr.right)];
	return [];
};
