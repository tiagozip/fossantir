import { and, col, type Expr, filter, lit, not, or, type Plan } from "../query/plan";
import { userSnapshot } from "./accounts";
import { AccessDeniedError, organizationsOf } from "./access";
import { currentUser, hasCurrentOrganizationRole } from "./current-user";
import { persistentMap } from "./persistent-state";
import { safeRegex } from "./safe-regex";
import { byRid, type Field, principals, schemaOf } from "./store";

export const VIEW_OPERATION = "gps:view";
const DATASET_READ_OPERATION = "phonograph2:read";
export const BYPASS_MARKING = "fossantir.row-level-policy.bypass";

type Json = Record<string, any>;
type Scalar = string | number | boolean;

export type UserFacts = {
	attributes?: Record<string, string[]>;
	markings?: string[];
	classifications?: string[];
	organizationMarkingIds?: string[];
};

export type Caller = {
	userId: string;
	username: string;
	groupIds: string[];
	groupNames: string[];
	attributes: Record<string, string[]>;
	markings: string[];
	classifications: string[];
	organizationMarkingIds: string[];
	bypass: boolean;
};

type Access = { where: Expr; masks: Record<string, Expr> };

const { map: granular, save: saveGranular } = await persistentMap<string, Json>(
	"row-level-policy-service",
	"granular-policies",
);
const { map: facts, save: saveFacts } = await persistentMap<string, UserFacts>(
	"row-level-policy-service",
	"user-facts",
);

const { map: versions, save: saveVersions } = await persistentMap<string, Json>(
	"row-level-policy-service", "granular-versions",
);
export const { map: policies, save: savePolicies } = await persistentMap<string, Json>(
	"row-level-policy-service",
	"policies",
);
export const { map: policyRids, save: savePolicyRids } = await persistentMap<string, string>(
	"row-level-policy-service",
	"policy-rids",
);
export const { map: groupEnabled, save: saveGroupEnabled } = await persistentMap<string, boolean>(
	"row-level-policy-service",
	"group-enabled",
);
export const { map: datasetPolicies, save: saveDatasetPolicies } = await persistentMap<string, Json>(
	"row-level-policy-service",
	"dataset-policies",
);
const policyKey = (rid: string, operation: string) => `${rid}|${operation}`;
export const latestPolicyVersion = (rid: string) => {
	const entries = [...granular].filter(([key]) => key.startsWith(`${rid}|`));
	return entries.length ? new Bun.CryptoHasher("sha256").update(JSON.stringify(entries)).digest("hex") : null;
};
export const versionedPolicyOf = (rid: string, version: string, operation: string) =>
	version === "latest" || version === latestPolicyVersion(rid)
		? policyOf(rid, operation)
		: versions.get(`${rid}|${version}`)?.[operation];

const governanceRoles = [
	"organization-data-governance-officer",
	"organization-marking-administrator",
];

const denyWrite = (resource: string, operation: string): never => {
	throw new AccessDeniedError({
		allowed: false,
		resource,
		operation,
		reason: "role",
	} as ConstructorParameters<typeof AccessDeniedError>[0]);
};

const requireGovernance = (resource: string, operation: string) => {
	if (governanceRoles.some(hasCurrentOrganizationRole)) return;
	denyWrite(resource, operation);
};

const requirePolicyWrite = (rid: string, operation: string) => {
	if (governanceRoles.some(hasCurrentOrganizationRole)) return;
	const target = byRid(rid);
	if (target && target.createdBy === currentUser().id) return;
	denyWrite(rid, operation);
};

const saveVersion = (rid: string) => {
	const version = latestPolicyVersion(rid);
	if (version)
		versions.set(`${rid}|${version}`, Object.fromEntries([...granular]
			.filter(([key]) => key.startsWith(`${rid}|`))
			.map(([key, value]) => [key.slice(rid.length + 1), value])));
	return Promise.all([saveGranular(), saveVersions()]);
};

export const clearPolicy = (rid: string, operation: string) => {
	requirePolicyWrite(rid, `gps:${operation}`);
	granular.delete(policyKey(rid, operation));
	return saveVersion(rid);
};

export const attachPolicy = (rid: string, operation: string, policy: Json) => {
	requirePolicyWrite(rid, `gps:${operation}`);
	granular.set(policyKey(rid, operation), policy);
	return saveVersion(rid);
};

export const policyOf = (rid: string, operation = VIEW_OPERATION) =>
	granular.get(policyKey(rid, operation));

export const clearPolicies = (rid: string) => {
	requirePolicyWrite(rid, "gps:clear");
	for (const key of [...granular.keys()])
		if (key.startsWith(`${rid}|`)) granular.delete(key);
	for (const key of [...versions.keys()])
		if (key.startsWith(`${rid}|`)) versions.delete(key);
	return Promise.all([saveGranular(), saveVersions()]);
};

export const setUserFacts = (userId: string, next: UserFacts) => {
	requireGovernance(userId, "gps:set-user-facts");
	facts.set(userId, { ...facts.get(userId), ...next });
	return saveFacts();
};

export const userFactsOf = (userId: string) => facts.get(userId) ?? {};

const organizationMarkings = (userId: string, own?: UserFacts) => [
	...new Set([
		...(own?.organizationMarkingIds ?? []),
		...organizationsOf(userId).map((rid) => rid.split(".").pop() as string),
	]),
];

export const callerForUser = (userId: string): Caller => {
	const user = userSnapshot.find((u) => u.id === userId);
	const groupIds = user?.groups ?? [];
	const own = facts.get(userId) ?? {};
	return {
		userId, username: user?.username ?? principals.find((p) => p.id === userId)?.username ?? userId,
		groupIds, groupNames: groupIds.map((id) => principals.find((p) => p.id === id)?.username ?? id),
		attributes: own.attributes ?? {}, markings: own.markings ?? [],
		classifications: own.classifications ?? [], organizationMarkingIds: organizationMarkings(userId, own),
		bypass: Boolean(user?.isAdmin || own.markings?.includes(BYPASS_MARKING)),
	};
};

export const callerContext = (): Caller => {
	const user = currentUser();
	const groupIds = userSnapshot.find((u) => u.id === user.id)?.groups ?? [];
	const groupNames = groupIds.map(
		(id) => principals.find((p) => p.id === id)?.username ?? id,
	);
	const own = facts.get(user.id);
	const markings = own?.markings ?? [];
	return {
		userId: user.id,
		username: user.username,
		groupIds,
		groupNames,
		attributes: own?.attributes ?? {},
		markings,
		classifications: own?.classifications ?? [],
		organizationMarkingIds: organizationMarkings(user.id, own),
		bypass: user.isAdmin || markings.includes(BYPASS_MARKING),
	};
};

const numeric = new Set(["INTEGER", "LONG", "SHORT", "BYTE", "DOUBLE", "FLOAT", "DECIMAL"]);

type Operand =
	| { kind: "col"; name: string; field?: Field }
	| { kind: "known"; values: Scalar[]; list: boolean }
	| { kind: "bad" };

const operatorOf = (raw: unknown) => {
	const name = String(raw ?? "")
		.replace(/[_\s-]/g, "")
		.toLowerCase();
	const known: Record<string, string> = {
		equal: "eq",
		equals: "eq",
		eq: "eq",
		notequal: "ne",
		ne: "ne",
		greaterthan: "gt",
		gt: "gt",
		greaterthanorequal: "gte",
		gte: "gte",
		lessthan: "lt",
		lt: "lt",
		lessthanorequal: "lte",
		lte: "lte",
		intersects: "intersects",
		subsetof: "subset",
		supersetof: "superset",
		regex: "regex",
		satisfies: "satisfies",
	};
	return known[name];
};

const flipped: Record<string, string> = {
	gt: "lt",
	gte: "lte",
	lt: "gt",
	lte: "gte",
	subset: "superset",
	superset: "subset",
};

const resolveUser = (node: Json, caller: Caller): Operand => {
	const raw = node.userProperty?.userProperty ?? node.userProperty;
	switch (raw?.type) {
		case "userId":
			return { kind: "known", values: [caller.userId], list: false };
		case "username":
			return { kind: "known", values: [caller.username], list: false };
		case "groupIds":
		case "authorizedGroupIds":
			return { kind: "known", values: caller.groupIds, list: true };
		case "groupNames":
			return { kind: "known", values: caller.groupNames, list: true };
		case "markings":
		case "markingIds":
			return { kind: "known", values: caller.markings, list: true };
		case "classifications":
			return { kind: "known", values: caller.classifications, list: true };
		case "organizationMarkingIds":
			return { kind: "known", values: caller.organizationMarkingIds, list: true };
		case "userAttributes": {
			const key = raw.userAttributes?.attributeKey ?? raw.attributeKey;
			return {
				kind: "known",
				values: caller.attributes[String(key)] ?? [],
				list: true,
			};
		}
		default:
			return { kind: "bad" };
	}
};

const resolveConstant = (node: Json): Operand => {
	let raw = node.constant;
	if (raw?.constant) raw = raw.constant;
	const payload = raw?.type ? raw[raw.type] : raw;
	const value = payload !== null && typeof payload === "object" && !Array.isArray(payload) ? payload.value : payload;
	if (Array.isArray(value)) return { kind: "known", values: value as Scalar[], list: true };
	if (["string", "number", "boolean"].includes(typeof value))
		return { kind: "known", values: [value as Scalar], list: false };
	return { kind: "bad" };
};

const resolve = (node: unknown, caller: Caller, fields: Field[]): Operand => {
	const item = node as Json | undefined;
	if (!item || typeof item !== "object") return { kind: "bad" };
	if (item.type === "userProperty") return resolveUser(item, caller);
	if (item.type === "constant") return resolveConstant(item);
	if (item.type === "property" || item.type === "field") {
		const raw = item.type === "field" ? item.field : item.property?.property ?? item.property;
		if (raw?.nestedField) return { kind: "bad" };
		const name = typeof raw === "string" ? raw : raw?.fieldName ?? raw?.name ?? raw?.id;
		if (typeof name !== "string") return { kind: "bad" };
		const field = fields.find((f) => f.name === name);
		if (fields.length && !field) return { kind: "bad" };
		return { kind: "col", name, field };
	}
	return { kind: "bad" };
};

const coerce = (values: Scalar[], field?: Field): Scalar[] => {
	const type = field?.type.toUpperCase() ?? "";
	if (numeric.has(type))
		return values.map((v) => (v !== "" && Number.isFinite(Number(v)) ? Number(v) : v));
	if (type === "BOOLEAN") return values.map((v) => (v === "true" ? true : v === "false" ? false : v));
	return values;
};

const compareKnown = (left: Scalar[], operator: string, right: Scalar[]) => {
	const a = left.map(String);
	const b = right.map(String);
	const has = (list: string[], value: string) => list.includes(value);
	switch (operator) {
		case "eq":
			return a.every((v) => has(b, v)) && b.every((v) => has(a, v));
		case "ne":
			return !(a.every((v) => has(b, v)) && b.every((v) => has(a, v)));
		case "intersects":
			return a.some((v) => has(b, v));
		case "subset":
			return a.every((v) => has(b, v));
		case "superset":
		case "satisfies":
			return b.every((v) => has(a, v));
		case "regex": {
			const rx = safeRegex(b[0] ?? "");
			return rx ? a.some((v) => rx.test(v)) : false;
		}
		default: {
			if (!a.length || !b.length) return false;
			const x = Number.isFinite(Number(a[0])) && Number.isFinite(Number(b[0])) ? Number(a[0]) - Number(b[0]) : a[0].localeCompare(b[0]);
			if (operator === "gt") return x > 0;
			if (operator === "gte") return x >= 0;
			if (operator === "lt") return x < 0;
			if (operator === "lte") return x <= 0;
			return false;
		}
	}
};

const membership = (name: string, values: Scalar[]): Expr =>
	values.length ? { op: "in", arg: col(name), values } : { op: "false" };

const columnVersus = (column: Extract<Operand, { kind: "col" }>, operator: string, values: Scalar[]): Expr => {
	const typed = coerce(values, column.field);
	const left = col(column.name);
	switch (operator) {
		case "eq":
		case "intersects":
		case "subset":
			return membership(column.name, typed);
		case "ne":
			return typed.length ? not(membership(column.name, typed)) : { op: "true" };
		case "superset":
			if (!typed.length) return { op: "true" };
			return new Set(typed).size === 1 ? { op: "eq", left, right: lit(typed[0]) } : { op: "false" };
		case "satisfies":
			return or({ op: "isNull", arg: left }, membership(column.name, typed));
		case "regex":
			return { op: "regex", arg: left, pattern: String(values[0] ?? "") };
		case "gt":
		case "gte":
		case "lt":
		case "lte":
			return typed.length ? { op: operator, left, right: lit(typed[0]) } : { op: "false" };
		default:
			return { op: "false" };
	}
};

const comparison = (node: Json, caller: Caller, fields: Field[], unknown: Expr): Expr => {
	let operator = operatorOf(node.operator);
	if (!operator) return unknown;
	let left = resolve(node.left, caller, fields);
	let right = resolve(node.right, caller, fields);
	if (left.kind === "bad" || right.kind === "bad") return unknown;
	if (left.kind === "known" && right.kind === "col") {
		[left, right] = [right, left];
		operator = flipped[operator] ?? operator;
	}
	if (left.kind === "known" && right.kind === "known")
		return compareKnown(left.values, operator, right.values) ? { op: "true" } : { op: "false" };
	if (left.kind === "col" && right.kind === "known") return columnVersus(left, operator, right.values);
	if (left.kind === "col" && right.kind === "col") {
		const ops: Record<string, string> = { eq: "eq", ne: "ne", gt: "gt", gte: "gte", lt: "lt", lte: "lte" };
		const mapped = ops[operator];
		if (!mapped) return unknown;
		return { op: mapped, left: col(left.name), right: col(right.name) } as Expr;
	}
	return unknown;
};

const markingCondition = (node: Json, caller: Caller, fields: Field[], unknown: Expr): Expr => {
	const legacy = node.markings?.property?.property ?? node.markings?.property ?? node.markings;
	const value = node.markings?.value
		? resolve(node.markings.value, caller, fields)
		: resolve({ type: "property", property: legacy }, caller, fields);
	if (value.kind === "bad") return unknown;
	if (value.kind === "known")
		return compareKnown(caller.markings, "superset", value.values) ? { op: "true" } : { op: "false" };
	return columnVersus(value, "satisfies", caller.markings);
};

const compileNode = (condition: unknown, caller: Caller, fields: Field[], negated: boolean): Expr => {
	const unknown: Expr = negated ? { op: "true" } : { op: "false" };
	const node = condition as Json | undefined;
	if (!node || typeof node !== "object") return unknown;
	const compileAll = (conditions: unknown[]) => conditions.map((c) => compileNode(c, caller, fields, negated));
	switch (node.type) {
		case "true":
			return { op: "true" };
		case "false":
			return { op: "false" };
		case "and":
			return Array.isArray(node.and?.conditions) ? and(...compileAll(node.and.conditions)) : unknown;
		case "or":
			return Array.isArray(node.or?.conditions) ? or(...compileAll(node.or.conditions)) : unknown;
		case "not":
			return not(compileNode(node.not?.condition, caller, fields, !negated));
		case "comparison":
			return comparison(node.comparison ?? {}, caller, fields, unknown);
		case "markings":
			return markingCondition(node, caller, fields, unknown);
		default:
			return unknown;
	}
};

export const compileCondition = (condition: unknown, caller: Caller, fields: Field[]): Expr =>
	compileNode(condition, caller, fields, false);

export const compilePolicy = (policy: Json, caller: Caller, fields: Field[]): Expr => {
	if (policy.condition) return compileCondition(policy.condition, caller, fields);
	if (!Array.isArray(policy.rules)) return policy.columnPolicies ? { op: "true" } : { op: "false" };
	const rules = policy.rules as Json[];
	const allows = (rule: Json) => String(rule.result).toUpperCase() === "ALLOW";
	const allowed = or(...rules.filter(allows).map((r) => compileNode(r.condition, caller, fields, false)));
	const denied = or(...rules.filter((r) => !allows(r)).map((r) => compileNode(r.condition, caller, fields, true)));
	return and(allowed, not(denied));
};

export const evaluatePolicy = (policy: Json, caller: Caller, mappings: unknown = []) => {
	const fields = new Map<string, unknown>();
	if (Array.isArray(mappings)) {
		for (const entry of mappings) {
			if (typeof entry?.field?.fieldName === "string" && entry.constant !== undefined)
				fields.set(entry.field.fieldName, entry.constant);
		}
	}
	const bind = (value: unknown): unknown => {
		if (!value || typeof value !== "object") return value;
		if (Array.isArray(value)) return value.map(bind);
		const node = value as Json;
		const name = node.type === "field" ? node.field?.fieldName : node.type === "property"
			? (typeof node.property === "string" ? node.property : node.property?.property?.name ?? node.property?.name ?? node.property?.id) : undefined;
		if (fields.has(name)) return { type: "constant", constant: fields.get(name) };
		return Object.fromEntries(Object.entries(node).map(([key, item]) => [key, bind(item)]));
	};
	const bound = bind(policy) as Json;
	return Boolean(bound?.condition || Array.isArray(bound?.rules)) && compilePolicy(bound, caller, []).op === "true";
};

export const requiredFieldsOf = (value: unknown): string[] => {
	if (!value || typeof value !== "object") return [];
	if (Array.isArray(value)) return value.flatMap(requiredFieldsOf);
	const node = value as Json;
	if (node.type === "field" && typeof node.field?.fieldName === "string") return [node.field.fieldName];
	return Object.values(node).flatMap(requiredFieldsOf);
};

export const allowedPolicyNames = (caller: Caller) =>
	[...policies]
		.filter(([, policy]) => caller.bypass || evaluatePolicy(policy.policy ?? policy, caller))
		.map(([name]) => name);

export const datasetGroupEnabled = (group: string) => groupEnabled.get(group) ?? true;

export const datasetPolicyInfo = (rid: string) => {
	const value = datasetPolicies.get(rid) ?? {};
	const columnToPolicyMap = (value.columnToPolicyMap ?? {}) as Record<string, string>;
	const usesColumnAcls = Boolean(value.defaultColumnPolicy || Object.keys(columnToPolicyMap).length);
	const configured = Boolean(value.policyColumn || usesColumnAcls);
	const enabled = !value.aclGroup || datasetGroupEnabled(String(value.aclGroup));
	return {
		...value,
		aclGroup: value.aclGroup ?? null,
		policyColumn: value.policyColumn ?? null,
		columnToPolicyMap,
		defaultColumnPolicy: value.defaultColumnPolicy ?? null,
		nonRestrictedColumns: (value.nonRestrictedColumns ?? []) as string[],
		showPolicyColumn: value.showPolicyColumn ?? false,
		usesColumnAcls,
		datasetPolicyStatus: configured
			? enabled ? "ROW_OR_COLUMN_POLICY_ENABLED" : "ROW_OR_COLUMN_POLICY_DISABLED"
			: "NO_ROW_OR_COLUMN_POLICY",
	};
};

export const restrictedColumnsOf = (rid: string, columns: string[], caller: Caller) => {
	const info = datasetPolicyInfo(rid);
	if (caller.bypass || info.datasetPolicyStatus !== "ROW_OR_COLUMN_POLICY_ENABLED") return [];
	const allowed = new Set(allowedPolicyNames(caller));
	const open = new Set(info.nonRestrictedColumns);
	return columns.filter((name) => {
		if (open.has(name)) return false;
		const required = info.columnToPolicyMap[name] ?? info.defaultColumnPolicy;
		return required != null && !allowed.has(String(required));
	});
};

const datasetAccess = (rid: string, fields: Field[], caller: Caller): Access | undefined => {
	const info = datasetPolicyInfo(rid);
	if (info.datasetPolicyStatus !== "ROW_OR_COLUMN_POLICY_ENABLED") return undefined;
	const hidden = restrictedColumnsOf(rid, fields.map((f) => f.name), caller);
	const masks: Record<string, Expr> = Object.fromEntries(hidden.map((name) => [name, { op: "false" }]));
	if (!info.policyColumn) return { where: fields.length ? { op: "true" } : { op: "false" }, masks };
	const names = allowedPolicyNames(caller);
	const held = [...names, ...names.flatMap((name) => policyRids.get(name) ?? [])];
	const known = fields.some((f) => f.name === info.policyColumn);
	return { where: known ? membership(String(info.policyColumn), held) : { op: "false" }, masks };
};

export const accessFor = (rids: string[], datasetRid: string, branchId = "master", caller = callerContext()): Access | undefined => {
	if (caller.bypass) return undefined;
	const attached = rids.flatMap((rid) =>
		[policyOf(rid), policyOf(rid, DATASET_READ_OPERATION)].filter((policy) => policy !== undefined),
	);
	const fields = schemaOf(datasetRid, branchId)?.fields ?? [];
	const configured = rids.flatMap((rid) => datasetAccess(rid, fields, caller) ?? []);
	if (!attached.length && !configured.length) return undefined;
	const masks: Record<string, Expr> = Object.assign({}, ...configured.map((access) => access.masks));
	for (const policy of attached)
		for (const [name, condition] of Object.entries((policy.columnPolicies ?? {}) as Json)) {
			if (fields.length && !fields.some((f) => f.name === name)) continue;
			const next = compileCondition(condition, caller, fields);
			masks[name] = masks[name] ? and(masks[name], next) : next;
		}
	return {
		where: and(
			...configured.map((access) => access.where),
			...attached.map((policy) => compilePolicy(policy, caller, fields)),
		),
		masks: Object.fromEntries(Object.entries(masks).filter(([, expr]) => expr.op !== "true")),
	};
};

const guarded = new WeakSet<object>();

type ScanNode = Extract<Plan, { kind: "scan" }>;

const restrict = (node: ScanNode, rids: string[], inner: ScanNode): Plan => {
	const access = accessFor(rids, node.dataset, node.branch ?? "master");
	if (!access) return inner;
	const filtered = filter(inner, access.where);
	const fields = schemaOf(node.dataset, node.branch ?? "master")?.fields ?? [];
	if (!Object.keys(access.masks).length || !fields.length) return filtered;
	return {
		kind: "project",
		input: filtered,
		columns: fields.map((f) => ({
			name: f.name,
			expr: access.masks[f.name]
				? { op: "when", cond: access.masks[f.name], yes: col(f.name), no: lit(null) }
				: col(f.name),
		})),
	};
};

const walk = (value: unknown, onScan: (node: ScanNode) => Plan): unknown => {
	if (Array.isArray(value)) return value.map((item) => walk(item, onScan));
	if (!value || typeof value !== "object") return value;
	const node = value as Json;
	if (node.kind === "scan") return guarded.has(node) ? node : onScan(node as ScanNode);
	return Object.fromEntries(Object.entries(node).map(([key, item]) => [key, walk(item, onScan)]));
};

export const hasPolicies = () => granular.size > 0 || datasetPolicies.size > 0;

export const guard = (plan: Plan): Plan => {
	if (!hasPolicies() || callerContext().bypass) return plan;
	return walk(plan, (node) => {
		const inner = { ...node };
		guarded.add(inner);
		return restrict(node, [node.dataset], inner);
	}) as Plan;
};

export const guardView = (plan: Plan, viewRid: string, datasetRid: string): Plan => {
	if (callerContext().bypass) return plan;
	return walk(plan, (node) =>
		node.dataset === datasetRid ? restrict(node, [viewRid], { ...node }) : node,
	) as Plan;
};
