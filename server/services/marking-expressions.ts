import { kvGet } from "../db";
import { authorize, READ } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { markingsHeldBy, markingsOf } from "../lib/markings-enforce";
import { json, type Service } from "../router";

type Expression = { disjunctiveClauses: string[][] };
const expression = (value: unknown): Expression => {
	const source = value && typeof value === "object" && "expression" in value ? (value as { expression: unknown }).expression : value;
	const clauses = source && typeof source === "object" && Array.isArray((source as Expression).disjunctiveClauses) ? (source as Expression).disjunctiveClauses : [];
	return { disjunctiveClauses: clauses.filter(Array.isArray).map((clause) => [...new Set(clause.filter((id): id is string => typeof id === "string"))].sort()) };
};
const requests = (body: unknown) => Array.isArray(body) ? body : body && typeof body === "object" && Array.isArray((body as { requests?: unknown }).requests) ? (body as { requests: unknown[] }).requests : [body];
const ids = (value: unknown) => value && typeof value === "object" && Array.isArray((value as { markingIds?: unknown }).markingIds) ? (value as { markingIds: unknown[] }).markingIds.filter((id): id is string => typeof id === "string") : [];
type MarkingState = {
	categories: { id: string; categoryType: string }[];
	markings: { id: string; categoryId: string; isDeleted: boolean }[];
};
const readMarkings = () => kvGet<MarkingState>("multipass-markings", "state");
const fromMarkings = (markingIds: string[], state: MarkingState | undefined) => {
	const grouped = new Map<string, string[]>();
	for (const id of new Set(markingIds)) {
		const marking = state?.markings.find((entry) => entry.id === id);
		if (marking?.isDeleted) continue;
		const category = state?.categories.find((entry) => entry.id === marking?.categoryId);
		const group = category?.categoryType === "DISJUNCTIVE" ? `category:${category.id}` : `marking:${id}`;
		grouped.set(group, [...(grouped.get(group) ?? []), id]);
	}
	return normalize({ disjunctiveClauses: [...grouped.values()] });
};
const normalize = (value: unknown) => {
	const clauses = expression(value).disjunctiveClauses;
	return { disjunctiveClauses: clauses.filter((clause, index) => !clauses.some((other, otherIndex) => otherIndex !== index && (other.length < clause.length || (other.length === clause.length && otherIndex < index)) && other.every((id) => clause.includes(id)))) }; 
};
const implies = (source: Expression, target: Expression) => target.disjunctiveClauses.every((required) => source.disjunctiveClauses.some((clause) => clause.every((id) => required.includes(id))));

export default {
	name: "marking-expressions",
	prefix: "/multipass/api/authz/marking-expression",
	async handle(ctx) {
		const rest = ctx.path.slice(this.prefix.length);
		if (!rest && ctx.method === "GET") {
			const held = await markingsHeldBy(currentUser().id);
			return json(fromMarkings(held.map(({ id }) => id), await readMarkings()));
		}
		if (ctx.method !== "POST") return undefined;
		const body = await ctx.body();
		if (rest === "/markings") {
			const state = await readMarkings();
			return json(requests(body).map((item) => fromMarkings(ids(item), state)));
		}
		if (rest === "/resources") {
			const resources = body?.resources;
			if (!Array.isArray(resources) || !resources.every((rid: unknown) => typeof rid === "string")) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
			const state = await readMarkings();
			const user = currentUser();
			const shown: string[] = [];
			for (const rid of resources) if (user.isAdmin || (await authorize(rid, READ, user)).allowed) shown.push(rid);
			return json({ markingExpressions: Object.fromEntries(shown.map((rid) => [rid, fromMarkings(markingsOf(rid), state)])) });
		}
		if (rest === "/flatten") return json(requests(body).map((item) => ({ markingIds: [...new Set(expression(item).disjunctiveClauses.flat())].sort() })));
		if (rest === "/implies") return json(requests(body).map((item) => {
			const pair = item as { source?: unknown; target?: unknown };
			return implies(expression(pair?.source), expression(pair?.target));
		}));
		if (rest === "/union") return json(requests(body).map((item) => {
			const value = item as { source?: unknown; target?: unknown; expressions?: unknown[] };
			const operands = value?.expressions ?? [value?.source, value?.target];
			return normalize({ disjunctiveClauses: operands.flatMap((operand) => expression(operand).disjunctiveClauses) });
		}));
		if (rest === "/difference") return json(requests(body).map((item) => {
			const value = item as { source?: unknown; target?: unknown };
			const source = expression(value?.source);
			const target = expression(value?.target);
			return normalize({ disjunctiveClauses: source.disjunctiveClauses.filter((clause) => !implies(target, { disjunctiveClauses: [clause] })) });
		}));
		return undefined;
	},
} satisfies Service;
