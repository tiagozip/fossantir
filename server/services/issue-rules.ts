import { kvGet, kvSet } from "../db";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";
import {
	findIssue,
	issueWritable,
	setIssueStatus,
	type IssueStatus,
} from "./issues";

const prefix = "/issues/api";
type Rule = Record<string, unknown> & { rid: string; order: number };
const namespace = "issue-rules";
const statuses = new Set<IssueStatus>([
	"OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED", "SUPPORT_ACTION_REQUIRED",
	"CUSTOMER_ACTION_REQUIRED", "AWAITING_FIX", "ON_ROADMAP", "PENDING_CLOSURE",
	"ACKNOWLEDGED", "AWAITING_VERIFY", "AWAITING_TRIAGE",
]);
const read = async () => (await kvGet<Record<string, Rule>>(namespace, "state")) ?? {};
const ordered = (rules: Record<string, Rule>) => Object.values(rules).sort((a, b) => a.order - b.order);
const scopeOf = (rule: Record<string, unknown>) => {
	const scope = rule.scopeId ?? rule.scopeRid ?? (rule.scope as { rid?: string } | undefined)?.rid;
	if (typeof scope === "string") return scope;
	const typed = scope as { organizationRid?: string } | undefined;
	return typed?.organizationRid;
};

const svc: Service = {
	name: "issue-rules",
	prefix,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(prefix.length);
		if (!/^\/rules\/v2(?:\/[^/]+)?$/.test(rest)) return undefined;
		const mutatesRules =
			method === "PUT" ||
			method === "DELETE" ||
			(method === "POST" && rest !== "/rules/v2" && rest !== "/rules/v2/apply");
		if (mutatesRules && !currentUser().isAdmin)
			return json(
				{ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" },
				403,
			);
		const rules = await read();
		if (rest === "/rules/v2" && method === "GET") return json(ordered(rules));
		if (rest === "/rules/v2" && method === "POST") {
			const input = (await body()) ?? {};
			const scope = scopeOf(input);
			return json(ordered(rules).filter((rule) => !scope || scopeOf(rule) === scope));
		}
		if (rest === "/rules/v2" && method === "PUT") {
			const input = await body();
			if (!input || typeof input !== "object" || Array.isArray(input)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
			const rule: Rule = { ...input, rid: `ri.issues.main.rule.${crypto.randomUUID()}`, order: (ordered(rules).at(-1)?.order ?? -1) + 1 };
			rules[rule.rid] = rule;
			await kvSet(namespace, "state", rules);
			return json(rule);
		}
		if (rest === "/rules/v2/ordering" && method === "PUT") {
			const input = await body();
			const requested = Array.isArray(input) ? input : input?.ruleRids ?? input?.ordering ?? input?.rules;
			if (!Array.isArray(requested)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
			const ids = requested.map((item: string | { ruleRid?: string; rid?: string }) => typeof item === "string" ? item : item.ruleRid ?? item.rid).filter((id: unknown): id is string => typeof id === "string");
			const current = ordered(rules);
			const positions = new Map(current.map((rule) => [rule.rid, rule]));
			const requestedRules = [...new Set(ids)].flatMap((id) => {
				const rule = positions.get(id);
				if (!rule) return [];
				positions.delete(id);
				return [rule];
			});
			for (const [index, rule] of [...requestedRules, ...positions.values()].entries()) rule.order = index;
			await kvSet(namespace, "state", rules);
			return json(ordered(rules));
		}
		if (rest === "/rules/v2/apply" && method === "POST") {
			const input = (await body()) ?? {};
			const ids = Array.isArray(input.issueRids) ? input.issueRids : input.issueRid ? [input.issueRid] : [];
			const selected = ordered(rules).filter((rule) => rule.enabled !== false && (!input.ruleRids || input.ruleRids.includes(rule.rid)));
			const applied: { issueRid: string; ruleRid: string; status: string }[] = [];
			for (const id of ids) {
				const issue = findIssue(id);
				if (!issue || !(await issueWritable(issue))) continue;
				for (const rule of selected) {
					const scope = scopeOf(rule);
					if (scope && !issue.associatedOrganizationRids.includes(scope)) continue;
					const condition = rule.condition as { status?: string; severity?: string } | undefined;
					if (condition?.status && issue.status !== condition.status) continue;
					if (condition?.severity && issue.severity !== condition.severity) continue;
					const action = rule.action as { status?: string } | undefined;
					if (Object.keys(condition ?? {}).some((key) => !["status", "severity"].includes(key))) continue;
					if (Object.keys(action ?? {}).some((key) => key !== "status")) continue;
					if (!action?.status || !statuses.has(action.status as IssueStatus) || issue.status === action.status) continue;
					setIssueStatus(id, action.status as IssueStatus);
					applied.push({ issueRid: id, ruleRid: rule.rid, status: action.status });
				}
			}
			return json({ applied });
		}
		const id = decodeURIComponent(rest.slice("/rules/v2/".length));
		const existing = rules[id];
		if (!existing) return json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound", parameters: { ruleRid: id } }, 404);
		if (method === "DELETE") {
			delete rules[id];
			await kvSet(namespace, "state", rules);
			return new Response(null, { status: 204 });
		}
		if (method !== "POST") return undefined;
		const input = await body();
		if (!input || typeof input !== "object" || Array.isArray(input)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
		rules[id] = { ...existing, ...input, rid: id, order: existing.order };
		await kvSet(namespace, "state", rules);
		return json(rules[id]);
	},
};

export default svc;
