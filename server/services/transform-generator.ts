import { pg } from "../db";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { type Ctx, json, type Service } from "../router";

type Condition = { column: string; operator: string; value?: unknown };
type Rule = { input?: string; conditions?: Condition[]; enabled?: boolean; logic?: string };
const literal = (value: unknown): string => {
	if (value === null || value === undefined) return "None";
	if (typeof value === "boolean") return value ? "True" : "False";
	if (Array.isArray(value)) return `[${value.map(literal).join(", ")}]`;
	return JSON.stringify(value);
};
const condition = (value: Condition) => {
	const column = `F.col(${literal(value.column)})`;
	if (value.operator === "isNull") return `${column}.isNull()`;
	if (value.operator === "notNull") return `${column}.isNotNull()`;
	if (value.operator === "in" && Array.isArray(value.value))
		return `${column}.isin(${literal(value.value)})`;
	if (value.operator === "contains")
		return `F.lower(${column}).contains(${literal(String(value.value ?? "").toLowerCase())})`;
	const operator = { eq: "==", ne: "!=", lt: "<", lte: "<=", gt: ">", gte: ">=" }[value.operator];
	if (!operator) throw new Error(`unsupported operator: ${value.operator}`);
	return `${column} ${operator} ${literal(value.value)}`;
};
const ridOf = (value: any): string | undefined =>
	typeof value === "string" ? value : value?.datasetRid ?? value?.dataset?.rid ?? value?.rid;
const prefix = "/taurus/api";

export default {
	name: "transform-generator",
	prefix,
	async handle({ path, method }: Ctx) {
		const match = path.slice(prefix.length).match(/^\/([^/]+)\/transform$/);
		if (!match || method !== "GET") return undefined;
		const rid = decodeURIComponent(match[1]);
		const [row] = await pg`select workflow from taurus_workflows where rid = ${rid}`;
		if (!row) return resourceNotFound("Taurus:WorkflowNotFound", { workflowRid: rid });
		const workflow = row.workflow;
		const inputs: string[] = workflow.inputs.map(ridOf).filter(Boolean);
		const rules = (workflow.rules ?? []).filter((rule: Rule) => rule.enabled !== false) as Rule[];
		try {
			const code = ["from pyspark.sql import functions as F", "", "def compute(inputs):", "    matches = []"];
			for (const rule of rules) {
				const input = rule.input ?? inputs[0];
				if (!input) return invalidArgument("Default:InvalidArgument", { reason: "rule has no input" });
				const clauses = (rule.conditions ?? []).map((value) => `(${condition(value)})`);
				const predicate = clauses.join(rule.logic === "or" ? " | " : " & ") || (rule.logic === "or" ? "F.lit(False)" : "F.lit(True)");
				code.push(`    matches.append(inputs[${literal(input)}].filter(${predicate}))`);
			}
			code.push("    if not matches:", "        return None", "    result = matches[0]", "    for frame in matches[1:]:", "        result = result.unionByName(frame, allowMissingColumns=True)", "    return result");
			return json({ codeSnippet: `${code.join("\n")}\n` });
		} catch (error) {
			return invalidArgument("Default:InvalidArgument", { reason: String(error) });
		}
	},
} satisfies Service;
