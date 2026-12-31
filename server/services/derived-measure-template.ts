import { kvGet } from "../db";
import { compile, type Expr, parse, type Stmt } from "../lib/codex-dsl";
import { json, type Service } from "../router";

const varsOf = (formula: string) => {
	const names = new Set<string>();
	const declared = new Set<string>();
	const walk = (expr: Expr) => {
		if (expr.kind === "var" && !declared.has(expr.name)) names.add(expr.name);
		if (expr.kind === "call") expr.args.forEach(walk);
		if (expr.kind === "bin") { walk(expr.lhs); walk(expr.rhs); }
		if (expr.kind === "un") walk(expr.rhs);
		if (expr.kind === "cond") { walk(expr.cond); walk(expr.yes); walk(expr.no); }
		if (expr.kind === "if") { walk(expr.cond); expr.body.forEach(statement); expr.elseBody?.forEach(statement); }
	};
	const statement = (value: Stmt) => {
		if (value.kind === "var" || value.kind === "assign") {
			walk(value.expr);
			if (value.kind === "var") declared.add(value.name);
		}
		if (value.kind === "return" || value.kind === "expr") walk(value.expr);
	};
	parse(formula).forEach(statement);
	return [...names].sort();
};

const parseFormulaRoute: Service["handle"] = async ({ path, method, body }) => {
	if (method !== "POST" || !path.endsWith("/derived-measure-template/parse-formula")) return undefined;
	const input = await body();
	const formula = String(input?.formula ?? "");
	if (input?.rootObjectRids?.length)
		return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", errorInstanceId: crypto.randomUUID(), parameters: { message: "root-object measure resolution is not supported" } }, { status: 400 });
	let names: string[];
	try {
		names = varsOf(formula);
	} catch {
		return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", errorInstanceId: crypto.randomUUID(), parameters: { formula } }, { status: 400 });
	}
	const catalog = await kvGet<{ series?: Record<string, Record<string, unknown>> }>("time-series-catalog", "catalog");
	const series = catalog?.series ?? {};
	const resolved = names.flatMap((name) => {
		const entry = series[name] ?? Object.values(series).find((item) => item.measureName === name || item.name === name);
		if (!entry) return [];
		const kind = String(entry.valueType ?? entry.type ?? "NUMERIC").toUpperCase();
		return [[name, { type: "seriesChannelResolution", seriesChannelResolution: { seriesId: String(entry.seriesIdentifier), isEnum: kind === "ENUM" || kind === "STRING" } }]] as const;
	});
	const parameters = Object.fromEntries(resolved);
	const missingMeasures = names.filter((name) => !parameters[name]);
	const checked = compile(formula, names.map((name) => ({ name, type: parameters[name]?.seriesChannelResolution.isEnum ? "STRING" as const : "NUMBER" as const })), "NUMBER");
	if (!checked.compiled)
		return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", errorInstanceId: crypto.randomUUID(), parameters: { diagnostics: checked.diagnostics } }, { status: 400 });
	return json({ formula, missingMeasures, parameters: { type: "noRootObjects", noRootObjects: { parameters } }, returnType: checked.compiled.returnType });
};

export const opusDerivedMeasureTemplate: Service = {
	name: "opus-derived-measure-template",
	prefix: "/opus-server/api/derived-measure-template",
	handle: parseFormulaRoute,
};

export default {
	name: "derived-measure-template",
	prefix: "/ai-fde/api/derived-measure-template",
	handle: parseFormulaRoute,
} satisfies Service;
