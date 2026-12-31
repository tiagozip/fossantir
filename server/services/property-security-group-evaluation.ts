import { can } from "../lib/authz";
import { conjureErrorResponse, invalidArgument } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { callerForUser, evaluatePolicy, type Caller } from "../lib/rlp-eval";
import { json, type Service } from "../router";

type Json = Record<string, any>;
const outcome = (type: string, error?: string) => ({
	type,
	[type]: error ? { error: { type: error, [error]: {} } } : {},
});
const markingsPass = (required: string[], caller: Caller) => {
	const held = new Set([...caller.markings, ...caller.classifications, ...caller.organizationMarkingIds]);
	return required.every((marking) => held.has(marking));
};
const propertyValue = (raw: Json | undefined) => {
	const wrapped = raw?.type === "viewable" ? raw.viewable : undefined;
	if (wrapped?.type !== "propertyValueUsableInGps") return undefined;
	const value = wrapped.propertyValueUsableInGps;
	return value?.[value.type];
};
const evaluate = (condition: Json, values: Json, caller: Caller): boolean | undefined => {
	if (condition.type === "and" || condition.type === "or") {
		const results = (condition[condition.type]?.conditions ?? []).map((child: Json) => evaluate(child, values, caller));
		if (condition.type === "and") return results.includes(false) ? false : results.includes(undefined) ? undefined : true;
		return results.includes(true) ? true : results.includes(undefined) ? undefined : false;
	}
	if (condition.type === "not") {
		const result = evaluate(condition.not?.condition ?? {}, values, caller);
		return result === undefined ? undefined : !result;
	}
	if (condition.type === "constantMarkings") return markingsPass(condition.constantMarkings?.markings ?? [], caller);
	if (condition.type === "markings") {
		const value = propertyValue(values[condition.markings?.property]);
		return Array.isArray(value) ? markingsPass(value, caller) : undefined;
	}
	if (condition.type === "true") return true;
	if (condition.type !== "comparison") return undefined;
	const comparison = condition.comparison ?? {};
	for (const operand of [comparison.left, comparison.right]) {
		if (operand?.type === "property" && propertyValue(values[operand.property]) === undefined) return undefined;
	}
	const mappings = Object.entries(values).flatMap(([name, raw]) => {
		const value = propertyValue(raw as Json);
		return value === undefined ? [] : [{ field: { fieldName: name }, constant: { type: typeof value === "boolean" ? "boolean" : Array.isArray(value) ? "strings" : "string", [typeof value === "boolean" ? "boolean" : Array.isArray(value) ? "strings" : "string"]: value } }];
	});
	return evaluatePolicy({ condition }, caller, mappings);
};

const service = (base: string): Service => ({
	name: `property-security-group-evaluation-${base.split("/")[1]}`,
	prefix: `${base}/psg-evaluation`,
	handle: async ({ path, method, body }) => {
		if (method !== "POST" || ![`${base}/psg-evaluation/eval`, `${base}/psg-evaluation/evalV2`].includes(path)) return undefined;
		const input = await body();
		if (!Array.isArray(input.objectInstances) || !Array.isArray(input.psgConfiguration)) return invalidArgument(undefined, { message: "objectInstances and psgConfiguration must be arrays" });
		const requested = input.userId ?? currentUser().id;
		if (typeof requested !== "string") return invalidArgument(undefined, { message: "userId must be a string" });
		if (requested !== currentUser().id && !(await can(currentUser().id, "ri.fossantir.main.organization", "gatekeeper:administer-marking", true))) return conjureErrorResponse("PERMISSION_DENIED");
		const caller = callerForUser(requested);
		return json({ results: input.objectInstances.map((instance: Json) => ({
			id: instance.id,
			psgEvaluationResults: input.psgConfiguration.map((group: Json) => {
				const security = group.security ?? {};
				const mandatory = security.type === "mandatoryOnly" ? security.mandatoryOnly?.policy : security.granular?.viewPolicy?.additionalMandatory;
				const required = mandatory?.markings ?? [];
				const condition = security.granular?.viewPolicy?.granularPolicyCondition;
				const result = security.type === "mandatoryOnly" ? true : condition ? evaluate(condition, instance.propertyValues ?? {}, caller) : undefined;
				return { id: group.id, evaluationResult: !markingsPass(required, caller)
					? outcome("failure", "mandatoryPolicyNotPassed")
					: result === undefined ? outcome("indeterminate") : result ? outcome("success") : outcome("failure", "granularPolicyNotPassed") };
			}),
		})) });
	},
});

export const ontologyEvaluation = service("/ontology-metadata/api");
export const aiFdeEvaluation = service("/ai-fde/api");
