import { kvGet, kvWriter } from "../db";
import { authorize, governedRid } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { me, now } from "../lib/store";

export type PolicyPrincipal =
	| { type: "user"; user: string }
	| { type: "group"; group: string }
	| { type: "USER"; userId: string }
	| { type: "GROUP"; groupId: string }
	| { id?: string; type?: string; [key: string]: unknown };

export type ApprovalRequirements = {
	type?: string;
	principal?: {
		principals?: PolicyPrincipal[];
		mode?: {
			type?: string;
			minApprovals?: { minApprovals?: number };
			[key: string]: unknown;
		};
		contributorsCanApprove?: boolean;
	};
	[key: string]: unknown;
};

export type ContextParam = {
	param: string;
	values: string[];
	includeDescendants: boolean;
};

export type TaskPolicy = {
	policyRid: string;
	version: number;
	active: boolean;
	isDefault: boolean;
	name: string;
	subtaskType: string;
	contextParam: ContextParam;
	argumentFilters: unknown[];
	tags: unknown[];
	approvalRequirements: ApprovalRequirements;
	reviewerAssignmentPolicy: unknown;
	created: { time: string; user: string };
	lastModified: string;
};

const namespace = "approvals";
const stored = (await kvGet<Record<string, TaskPolicy>>(namespace, "policies")) ?? {};
const policies = new Map<string, TaskPolicy>(Object.entries(stored));
export const savePolicies = kvWriter(namespace, "policies", () =>
	Object.fromEntries(policies),
);

const stringList = (value: unknown): string[] =>
	Array.isArray(value)
		? value.filter((entry): entry is string => typeof entry === "string")
		: [];

const contextParamOf = (value: unknown): ContextParam => {
	const raw = (value ?? {}) as Record<string, unknown>;
	return {
		param: typeof raw.param === "string" ? raw.param : "resourceRid",
		values: stringList(raw.values),
		includeDescendants: raw.includeDescendants === true,
	};
};

export const principalIdOf = (entry: PolicyPrincipal): string | undefined => {
	if (typeof entry === "string") return entry;
	const raw = entry as Record<string, unknown>;
	const value =
		raw.type === "user"
			? raw.user
			: raw.type === "group"
				? raw.group
				: raw.type === "USER"
					? raw.userId
					: raw.type === "GROUP"
						? raw.groupId
						: (raw.user ?? raw.group ?? raw.id ?? raw.principalId);
	return typeof value === "string" ? value : undefined;
};

export const policyPrincipalIds = (policy: TaskPolicy): string[] => {
	const entries = policy.approvalRequirements.principal?.principals ?? [];
	return [
		...new Set(
			entries.flatMap((entry) => {
				const id = principalIdOf(entry);
				return id ? [id] : [];
			}),
		),
	];
};

export const requiredApprovals = (policy: TaskPolicy): number => {
	const ids = policyPrincipalIds(policy);
	const configured =
		policy.approvalRequirements.principal?.mode?.minApprovals?.minApprovals;
	if (typeof configured !== "number" || configured <= 0) return ids.length;
	return Math.min(configured, Math.max(ids.length, 1));
};

export const contributorsCanApprove = (policy: TaskPolicy) =>
	policy.approvalRequirements.principal?.contributorsCanApprove !== false;

const normalize = (
	body: Record<string, unknown>,
	base: Partial<TaskPolicy>,
): TaskPolicy => {
	const contextParam = contextParamOf(body.contextParam ?? base.contextParam);
	return {
		policyRid: String(base.policyRid),
		version: Number(base.version ?? 1),
		active: base.active !== false,
		isDefault: body.isDefault === true || base.isDefault === true,
		name: typeof body.name === "string" ? body.name : (base.name ?? ""),
		subtaskType: String(body.subtaskType ?? base.subtaskType ?? "unknown"),
		contextParam,
		argumentFilters: Array.isArray(body.argumentFilters)
			? body.argumentFilters
			: (base.argumentFilters ?? []),
		tags: Array.isArray(body.tags) ? body.tags : (base.tags ?? []),
		approvalRequirements:
			(body.approvalRequirements as ApprovalRequirements | undefined) ??
			base.approvalRequirements ?? { type: "principal" },
		reviewerAssignmentPolicy:
			body.reviewerAssignmentPolicy ??
			base.reviewerAssignmentPolicy ?? {
				allEligibleApprovers: {},
				type: "allEligibleApprovers",
			},
		created: base.created ?? { time: now(), user: me.id },
		lastModified: now(),
	};
};

const MANAGE_POLICY = "compass:change-resource-permission";

export const mayManagePolicyOn = async (values: unknown) => {
	if (currentUser().isAdmin) return true;
	const rids = stringList(values);
	if (!rids.length) return false;
	for (const rid of rids) {
		if (!governedRid(rid)) return false;
		if (!(await authorize(rid, MANAGE_POLICY)).allowed) return false;
	}
	return true;
};

export const mayManagePolicy = async (
	policy: TaskPolicy | undefined,
	body: Record<string, unknown> = {},
) => {
	if (currentUser().isAdmin) return true;
	if (policy && !(await mayManagePolicyOn(policy.contextParam.values))) return false;
	const next = (body.contextParamFilterUpdate ?? body.contextParam) as
		| { values?: unknown }
		| undefined;
	if (next !== undefined && !(await mayManagePolicyOn(next?.values))) return false;
	return policy !== undefined || next !== undefined;
};

export const createPolicy = (body: Record<string, unknown>) => {
	const policyRid = `ri.approvals.main.task-policy.${crypto.randomUUID()}`;
	const policy = normalize(body, { policyRid, version: 1, active: true });
	policies.set(policyRid, policy);
	return policy;
};

export const policyOf = (policyRid: string) => policies.get(policyRid);

export const updatePolicy = (
	policyRid: string,
	body: Record<string, unknown>,
) => {
	const current = policies.get(policyRid);
	if (!current) return undefined;
	const update = contextParamOf(
		body.contextParamFilterUpdate ?? {
			param: current.contextParam.param,
			values: current.contextParam.values,
			includeDescendants: current.contextParam.includeDescendants,
		},
	);
	const next = normalize(
		{
			...body,
			contextParam: {
				param: current.contextParam.param,
				values: update.values,
				includeDescendants: update.includeDescendants,
			},
		},
		{ ...current, version: current.version + 1 },
	);
	policies.set(policyRid, next);
	return next;
};

export const deactivatePolicy = (policyRid: string) => {
	const current = policies.get(policyRid);
	if (!current) return undefined;
	const next = {
		...current,
		active: false,
		version: current.version + 1,
		lastModified: now(),
	};
	policies.set(policyRid, next);
	return next;
};

export const policiesOnResource = (
	resourceRid: string,
	includeInactive = false,
) =>
	[...policies.values()].filter(
		(policy) =>
			(includeInactive || policy.active) &&
			policy.contextParam.values.includes(resourceRid),
	);

export const policiesMatching = (
	resourceRids: string[],
	subtaskTypes: string[] = [],
) => {
	const rids = new Set(resourceRids);
	const types = new Set(subtaskTypes);
	return [...policies.values()].filter(
		(policy) =>
			policy.active &&
			(types.size === 0 || types.has(policy.subtaskType)) &&
			policy.contextParam.values.some((value) => rids.has(value)),
	);
};

const groupPrefix = "ri.multipass..group.";
const defaultPrefix = "ri.approvals.main.task-policy.default-group-";

export const groupIdOfDefaultPolicy = (policyRid: string) =>
	policyRid.startsWith(defaultPrefix)
		? policyRid.slice(defaultPrefix.length)
		: undefined;

export const groupIdOfResource = (resourceRid: string) =>
	resourceRid.startsWith(groupPrefix)
		? resourceRid.slice(groupPrefix.length)
		: undefined;

export const defaultGroupPolicy = (
	groupId: string,
	managerIds: string[],
): TaskPolicy => ({
	policyRid: `${defaultPrefix}${groupId}`,
	version: 1,
	active: true,
	isDefault: true,
	name: "Default group membership policy",
	subtaskType: "multipass:add-internal-realm-group-member",
	contextParam: {
		param: "groupId",
		values: [`${groupPrefix}${groupId}`],
		includeDescendants: false,
	},
	argumentFilters: [],
	tags: [],
	approvalRequirements: {
		type: "principal",
		principal: {
			principals: [...new Set(managerIds)].map((user) => ({
				type: "user",
				user,
			})),
			mode: { type: "minApprovals", minApprovals: { minApprovals: 1 } },
			contributorsCanApprove: false,
		},
	},
	reviewerAssignmentPolicy: {
		allEligibleApprovers: {},
		type: "allEligibleApprovers",
	},
	created: { time: new Date(0).toISOString(), user: me.id },
	lastModified: new Date(0).toISOString(),
});
