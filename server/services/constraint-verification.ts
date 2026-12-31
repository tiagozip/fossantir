import { kvGet } from "../db";
import { assertAccess } from "../lib/access";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { markingsOf } from "../lib/markings-enforce";
import { byRid } from "../lib/store";
import { json, type Service } from "../router";

type Directory = {
	categories: { id: string; markingType?: string }[];
	markings: { id: string; categoryId: string; isDeleted: boolean }[];
};
type Rule = { categoryId: string; type: "ALLOWED" | "REQUIRED"; markingIds: string[] };
type Constraint = { constraints: Rule[]; defaultDeniedMarkingTypes: string[] };
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((id) => typeof id === "string");
const validConstraint = (value: Constraint | undefined): value is Constraint =>
	!!value && strings(value.defaultDeniedMarkingTypes) && Array.isArray(value.constraints) && value.constraints.every((rule) => !!rule && typeof rule.categoryId === "string" && (rule.type === "ALLOWED" || rule.type === "REQUIRED") && strings(rule.markingIds));

const accepts = (constraint: Constraint, ids: string[], categoriesByMarking: Map<string, string>, directory: Directory) => {
	const active: { id: string; categoryId: string }[] = [];
	for (const id of ids) {
		const categoryId = categoriesByMarking.get(id);
		if (categoryId === undefined) return false;
		active.push({ id, categoryId });
	}
	return constraint.constraints.every((rule) => rule.type !== "REQUIRED" || active.some((marking) => marking.categoryId === rule.categoryId && rule.markingIds.includes(marking.id))) && active.every((marking) => {
		const rules = constraint.constraints.filter((rule) => rule.categoryId === marking.categoryId);
		if (rules.length) return rules.some((rule) => rule.markingIds.includes(marking.id));
		const type = directory.categories.find((category) => category.id === marking.categoryId)?.markingType ?? "MANDATORY";
		return !constraint.defaultDeniedMarkingTypes.includes(type);
	});
};

export default {
	name: "constraint-verification",
	prefix: "/multipass/api/authz/constraint",
	async handle({ method, path, body }) {
		if (method !== "PUT") return undefined;
		const route = path.slice(this.prefix.length);
		if (!["/verify", "/verify-from-resource", "/verify-for-markings", "/verify-for-markings/v2"].includes(route)) return undefined;
		const request = await body();
		const batch = route.endsWith("/v2") || Array.isArray(request);
		if (batch && !Array.isArray(request)) return invalidArgument();
		const directory = (await kvGet<Directory>("multipass-markings", "state")) ?? { categories: [], markings: [] };
		const categoriesByMarking = new Map(directory.markings.filter((marking) => !marking.isDeleted).map((marking) => [marking.id, marking.categoryId]));
		const results: boolean[] = [];
		for (const item of batch ? request : [request]) {
			if (!validConstraint(item?.constraint)) return invalidArgument();
			if (route === "/verify-from-resource" || (route === "/verify" && item.resourceRid !== undefined)) {
				if (typeof item.resourceRid !== "string") return invalidArgument();
				if (!byRid(item.resourceRid)) return resourceNotFound();
				await assertAccess(item.resourceRid);
				results.push(accepts(item.constraint, markingsOf(item.resourceRid), categoriesByMarking, directory));
				continue;
			}
			if (!strings(item.markingIds)) return invalidArgument();
			results.push(accepts(item.constraint, item.markingIds, categoriesByMarking, directory));
		}
		return json(batch ? results : results[0]);
	},
} satisfies Service;
