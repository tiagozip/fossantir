import { conflict, invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { addNotification } from "./notifications";
import { kvGet, kvWriter } from "../db";
import { authorize, governedRid, WRITE } from "../lib/access";
import {
	asCurrent,
	changeMembers,
	createUser,
	getUser,
	updateUser,
	userSnapshot,
} from "../lib/accounts";
import { currentUser } from "../lib/current-user";
import { explicitNull } from "../lib/gql-synth";
import { me, now } from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import {
	contributorsCanApprove,
	createPolicy,
	deactivatePolicy,
	mayManagePolicy,
	defaultGroupPolicy,
	groupIdOfDefaultPolicy,
	groupIdOfResource,
	policiesMatching,
	policiesOnResource,
	policyOf,
	policyPrincipalIds,
	requiredApprovals,
	savePolicies,
	type TaskPolicy,
	updatePolicy,
} from "./_approval-policies";
import {
	addProjectImports,
	applyGrantPatches,
	grantsOf,
} from "./compass-extras";
import { managers } from "./_multipass-group-settings";
import {
	approveDeletionContext,
	linkDeletionTask,
	rejectDeletionContext,
} from "./deletion-coordinator";

type Review = {
	user: string;
	creationTime: string;
	reviewType: "APPROVE" | "DISAPPROVE";
	reason?: string;
	active: boolean;
	admin?: boolean;
};
type Subtask = {
	id: string;
	version: string;
	approvalStatus: "PENDING" | "APPROVED" | "DISAPPROVED";
	reviews: Review[];
	[key: string]: unknown;
};
export type Task = {
	taskRid: string;
	taskType: string;
	creator: string;
	creationTime: string;
	lastModified: string;
	status: string;
	title: string;
	draft: boolean;
	version: string;
	reviewers: unknown[];
	subtasks: Subtask[];
	customIndexedData: { key: string; value?: unknown; values?: unknown[] }[];
	checkpoints: unknown;
	request: unknown;
	[key: string]: unknown;
};

const prefix = "/approvals/api";
const namespace = "approvals";
const stored = (await kvGet<Record<string, Task>>(namespace, "tasks")) ?? {};
const tasks = new Map<string, Task>(Object.entries(stored));
const save = kvWriter(namespace, "tasks", () => Object.fromEntries(tasks));

type SubdomainRegistration = {
	enrollment?: string;
	taskRid: string;
	requestedBy: string;
	creationTime: string;
};
export type CidrGroup = { cidrs: string[]; comment?: string };
type IngressAllowlist = {
	allowedCidrGroups: string[];
	allowedProxyProtocolCidrGroups: string[];
	groups?: Record<string, CidrGroup>;
};

const storeOf = async <T>(key: string) =>
	new Map<string, T>(
		Object.entries((await kvGet<Record<string, T>>(namespace, key)) ?? {}),
	);
const applicationAccessStore = await storeOf<string[]>("application-access");
const saveApplicationAccess = kvWriter(namespace, "application-access", () =>
	Object.fromEntries(applicationAccessStore),
);
const subdomainStore = await storeOf<SubdomainRegistration>("subdomains");
const saveSubdomains = kvWriter(namespace, "subdomains", () =>
	Object.fromEntries(subdomainStore),
);
const ingressStore = await storeOf<IngressAllowlist>("ingress");
const saveIngress = kvWriter(namespace, "ingress", () =>
	Object.fromEntries(ingressStore),
);

export const applicationAccessOf = (application: string): string[] =>
	applicationAccessStore.get(application) ?? [];
export const canOpenApplication = (
	application: string,
	user: { id: string; isAdmin: boolean } = currentUser(),
) => {
	const granted = [
		...applicationAccessOf(application),
		...applicationAccessOf(`ri.workspace.main.application.${application}`),
	];
	if (!granted.length || user.isAdmin || granted.includes(user.id)) return true;
	const groups = userSnapshot.find((u) => u.id === user.id)?.groups ?? [];
	return groups.some((group) => granted.includes(group));
};
export const subdomainRegistrationOf = (subdomain: string) =>
	subdomainStore.get(subdomain);
export const unregisterSubdomain = async (subdomain: string) => {
	const removed = subdomainStore.delete(subdomain);
	await saveSubdomains();
	return removed;
};
export const subdomainRegistrationTasks = () =>
	[...tasks.values()].filter((task) => task.taskType === "control-panel:register-subdomain");
export const registeredSubdomains = () =>
	[...subdomainStore].map(([name, registration]) => ({
		name,
		...registration,
	}));
export const ingressAllowlistOf = (enrollment: string) =>
	ingressStore.get(enrollment);

const closedStatuses = [
	"CLOSED",
	"DISAPPROVED_AND_CLOSED",
	"APPROVED_AND_COMPLETED",
];
const identity = ["taskRid", "creator", "creationTime"];

const missing = () => resourceNotFound("TaskRequestService:TaskRequestNotFound");

const invalid = (errorName: string) => invalidArgument(errorName);

const reviewTypes = ["APPROVE", "DISAPPROVE"];

const userIdOf = (entry: unknown): string | undefined => {
	if (typeof entry === "string") return entry;
	const value = entry as Record<string, unknown> | null;
	const id = value?.userId ?? value?.principalId ?? value?.id;
	return typeof id === "string" ? id : undefined;
};

const EVERYONE_ID = "cddb1cdc-0eff-4dda-a2ff-80c7b405ac00";

const reviewRights = (task: Task, userId: string) => {
	if (task.creator === userId) return "creator" as const;
	const known = userSnapshot.find((entry) => entry.id === userId);
	const isAdmin =
		known?.isAdmin ?? (userId === currentUser().id && currentUser().isAdmin);
	const reviewers = new Set(
		task.reviewers.flatMap((entry) => {
			const id = userIdOf(entry);
			return id ? [id] : [];
		}),
	);
	for (const policy of policiesMatching(contextRidsOf(task)))
		for (const id of policyPrincipalIds(policy)) reviewers.add(id);
	for (const subtask of task.subtasks)
		for (const policy of policiesForSubtask(task, subtask))
			for (const id of policyPrincipalIds(policy)) reviewers.add(id);
	if (reviewers.size === 0) return isAdmin ? ("ok" as const) : ("none" as const);
	if (reviewers.has(userId) || reviewers.has(EVERYONE_ID)) return "ok" as const;
	if ((known?.groups ?? []).some((group) => reviewers.has(group)))
		return "ok" as const;
	return "none" as const;
};

const mayReview = (task: Task, userId: string) =>
	reviewRights(task, userId) === "ok";

const isAdminId = (userId: string) =>
	userSnapshot.find((entry) => entry.id === userId)?.isAdmin ??
	(userId === currentUser().id && currentUser().isAdmin);

const ownsOrAdmin = (task: Task) =>
	task.creator === currentUser().id || currentUser().isAdmin;

const canManage = (task: Task) =>
	ownsOrAdmin(task) || mayReview(task, currentUser().id);

export const visible = (task: Task) => canManage(task);

const refused = () =>
	json(
		{ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" },
		{ status: 403 },
	);

const approvalsOf = (task: Task) =>
	task.subtasks.flatMap((subtask) =>
		subtask.reviews.filter(
			(entry) => entry.active && entry.reviewType === "APPROVE",
		),
	);

const adminApproved = (task: Task) =>
	approvalsOf(task).some((entry) => entry.admin === true);

const handlerReady = (task: Task) =>
	!handlers.has(task.taskType) || adminApproved(task);

const serverOwned = [
	"appliedActions",
	"invocationResult",
	"versionHistory",
	"accessRequestHistory",
	"dismissalReason",
	"compassAccessRequest",
];

const reviewDenied = (task: Task, userId: string) => {
	const rights = reviewRights(task, userId);
	if (rights === "ok") return undefined;
	return json(
		{
			errorCode: "PERMISSION_DENIED",
			errorName:
				rights === "creator"
					? "Default:PermissionDenied"
					: "Default:PermissionDenied",
		},
		{ status: 403 },
	);
};

const subtaskOf = (entry: unknown): Subtask => {
	const value = (
		typeof entry === "object" && entry ? entry : { id: entry }
	) as Record<string, unknown>;
	return {
		...value,
		id: String(value.id ?? crypto.randomUUID()),
		version: String(value.version ?? ""),
		approvalStatus: "PENDING",
		reviews: [],
	};
};

const normalize = (body: Record<string, any>, base: Partial<Task>): Task => {
	const merged = { ...base, ...body } as Record<string, any>;
	for (const key of serverOwned)
		if (key in base) merged[key] = (base as Record<string, unknown>)[key];
		else delete merged[key];
	const requestTitle =
		typeof merged.request?.title === "string" ? merged.request.title : "";
	const existing = new Map(
		(base.subtasks ?? []).map((subtask) => [subtask.id, subtask]),
	);
	const subtasks: Subtask[] = (
		Array.isArray(merged.subtasks) ? merged.subtasks : []
	).map((entry: unknown) => {
		const next = subtaskOf(entry);
		return existing.get(next.id) ?? next;
	});
	return {
		...merged,
		taskRid: base.taskRid as string,
		creator: base.creator as string,
		creationTime: base.creationTime as string,
		lastModified: now(),
		status: base.status ?? "PENDING_APPROVAL",
		taskType: String(merged.taskType ?? "unknown"),
		title: typeof merged.title === "string" ? merged.title : requestTitle,
		draft: base.draft ?? merged.draft === true,
		version: String(merged.version ?? base.version ?? "1"),
		reviewers: Array.isArray(merged.reviewers) ? merged.reviewers : [],
		subtasks,
		customIndexedData: Array.isArray(merged.customIndexedData)
			? merged.customIndexedData
			: [],
		checkpoints: merged.checkpoints ?? {},
		request: merged.request ?? body,
	};
};

const create = (body: Record<string, any>, creator: string, compassAccessRequest = false) => {
	const taskRid = `ri.approvals.main.task-request.${crypto.randomUUID()}`;
	const draft = body.draft === true;
	const subtasks =
		Array.isArray(body.subtasks) && body.subtasks.length > 0
			? body.subtasks
			: [{ id: crypto.randomUUID(), version: "1" }];
	const task = normalize(
		{ ...body, subtasks },
		{
			taskRid,
			creator,
			creationTime: now(),
			status: draft ? "DRAFT" : "PENDING_APPROVAL",
			draft,
			compassAccessRequest,
		},
	);
	tasks.set(taskRid, task);
	for (const rid of deletionRidsOf(task)) linkDeletionTask(rid, taskRid);
	if (!draft) notify(task, "approvals:request-created");
	return task;
};

const matches = (matcher: any, value: string) => {
	if (matcher?.type === "equals") return value === matcher.equals;
	if (matcher?.type === "contains")
		return value.toLowerCase().includes(String(matcher.contains).toLowerCase());
	return true;
};

const reviewedBy = (task: Task, userId: string) =>
	task.subtasks.some((subtask) =>
		subtask.reviews.some((review) => review.active && review.user === userId),
	);

const matchesFilter = (task: Task, filter: any): boolean => {
	switch (filter?.type) {
		case "createdBy":
			return (filter.createdBy?.userIds ?? []).includes(task.creator);
		case "status":
			return (filter.status?.statuses ?? []).includes(task.status);
		case "taskType":
			return (filter.taskType?.taskTypes ?? []).includes(task.taskType);
		case "reviewers": {
			const ids = filter.reviewers?.userIds ?? [];
			return task.reviewers.some((entry) => ids.includes(userIdOf(entry)));
		}
		case "reviewedBy":
			return (filter.reviewedBy?.userIds ?? []).some((id: string) =>
				reviewedBy(task, id),
			);
		case "notReviewedBy":
			return !(filter.notReviewedBy?.userIds ?? []).some((id: string) =>
				reviewedBy(task, id),
			);
		case "customIndexedData": {
			const { key, value } = filter.customIndexedData ?? {};
			return task.customIndexedData.some(
				(entry) =>
					entry.key === key &&
					JSON.stringify(entry.value) === JSON.stringify(value),
			);
		}
		case "anyCustomIndexedData": {
			const { key, values } = filter.anyCustomIndexedData ?? {};
			return task.customIndexedData.some(
				(entry) =>
					entry.key === key &&
					(values ?? []).some(
						(value: unknown) =>
							JSON.stringify(value) === JSON.stringify(entry.value),
					),
			);
		}
		case "title":
			return matches(filter.title, task.title);
		case "notTitle":
			return !matches(filter.notTitle, task.title);
		case "requestContainsFilter":
			return JSON.stringify(task.request ?? {})
				.toLowerCase()
				.includes(
					String(
						filter.requestContainsFilter?.text ??
							filter.requestContainsFilter ??
							"",
					).toLowerCase(),
				);
		case "creationTime": {
			const bounds = filter.creationTime ?? {};
			const time = Date.parse(task.creationTime);
			if (bounds.type === "after") return time >= Date.parse(bounds.after);
			if (bounds.type === "before") return time <= Date.parse(bounds.before);
			return true;
		}
		default:
			return true;
	}
};

const matchesAll = (task: Task, filters: unknown) =>
	!task.draft &&
	(Array.isArray(filters) ? filters : []).every((filter) =>
		matchesFilter(task, filter),
	);

const search = (body: Record<string, any>) => {
	const descending = body.sort?.order !== "ASC";
	const found = [...tasks.values()]
		.filter((task) => visible(task))
		.filter((task) => matchesAll(task, body.filters))
		.sort(
			(a, b) =>
				(descending ? 1 : -1) *
				(Date.parse(b.creationTime) - Date.parse(a.creationTime)),
		);
	const size = Math.max(1, Math.min(Number(body.pageSizeLimit) || 100, 500));
	const offset = Math.max(0, Number(body.pageToken) || 0);
	const page = found.slice(offset, offset + size);
	return {
		requests: page,
		totalCount: found.length,
		nextPageToken: offset + size < found.length ? String(offset + size) : null,
	};
};

const counts = (body: Record<string, any>) => {
	const global = Array.isArray(body.globalFilters) ? body.globalFilters : [];
	const sub = (body.subFilters ?? {}) as Record<string, unknown[]>;
	return {
		subCounts: Object.fromEntries(
			Object.entries(sub).map(([key, filters]) => [
				key,
				[...tasks.values()].filter(
					(task) =>
						visible(task) && matchesAll(task, [...global, ...(filters ?? [])]),
				).length,
			]),
		),
	};
};

const ridsIn = (value: unknown, out: Set<string>, depth = 0) => {
	if (depth > 6) return;
	if (typeof value === "string") {
		if (value.startsWith("ri.")) out.add(value);
		return;
	}
	if (Array.isArray(value)) {
		for (const entry of value) ridsIn(entry, out, depth + 1);
		return;
	}
	if (!value || typeof value !== "object") return;
	for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
		if (key === "reviews") continue;
		if (key === "groupId" && typeof entry === "string")
			out.add(`ri.multipass..group.${entry}`);
		ridsIn(entry, out, depth + 1);
	}
};

const contextRidsOf = (task: Task) => {
	const out = new Set<string>();
	ridsIn(task.request, out);
	ridsIn(task.subtasks, out);
	out.delete(task.taskRid);
	return [...out];
};

const subtaskTypeOf = (subtask: Subtask, task: Task) => {
	const explicit = subtask.subtaskType ?? subtask.type;
	if (typeof explicit === "string") return explicit;
	if (
		typeof subtask.groupId === "string" ||
		typeof (subtask.group as Record<string, unknown> | undefined)?.id ===
			"string"
	)
		return "multipass:add-internal-realm-group-member";
	return task.taskType;
};

const groupDefaults = new Map<string, TaskPolicy>();

const groupIdOfSubtask = (subtask: Subtask) => {
	if (typeof subtask.groupId === "string") return subtask.groupId;
	const nested = (subtask.group as Record<string, unknown> | undefined)?.id;
	return typeof nested === "string" ? nested : undefined;
};

const policiesForSubtask = (task: Task, subtask: Subtask) => {
	const rids = contextRidsOf(task);
	const type = subtaskTypeOf(subtask, task);
	const typed = policiesMatching(rids, [type]);
	const found = typed.length > 0 ? typed : policiesMatching(rids);
	if (found.length > 0) return found;
	const groupId = groupIdOfSubtask(subtask);
	const fallback = groupId ? groupDefaults.get(groupId) : undefined;
	if (!fallback || fallback.subtaskType !== type) return found;
	return policyPrincipalIds(fallback).length > 0 ? [fallback] : found;
};

const approvingReviewsFor = (
	policy: TaskPolicy,
	task: Task,
	subtask: Subtask,
) => {
	const principals = new Set(policyPrincipalIds(policy));
	return subtask.reviews.filter((entry, index) => {
		if (!entry.active || entry.reviewType !== "APPROVE") return false;
		if (!contributorsCanApprove(policy) && entry.user === task.creator)
			return false;
		if (principals.size === 0) return index >= 0;
		if (principals.has(entry.user)) return true;
		const known = userSnapshot.find((user) => user.id === entry.user);
		return (known?.groups ?? []).some((group) => principals.has(group));
	});
};

export const suggestedReviewerIds = (task: Task) => {
	const out = new Set<string>();
	for (const policy of policiesMatching(contextRidsOf(task)))
		for (const id of policyPrincipalIds(policy)) out.add(id);
	for (const rid of contextRidsOf(task)) {
		if (!rid.startsWith("ri.compass.")) continue;
		for (const grant of grantsOf(rid)) {
			if (grant.role !== "compass:manage") continue;
			if (grant.principal.type === "EVERYONE") continue;
			if (grant.principal.id) out.add(grant.principal.id);
		}
	}
	out.delete(task.creator);
	for (const entry of task.reviewers) {
		const id = userIdOf(entry);
		if (id) out.delete(id);
	}
	return [...out];
};

const recompute = (task: Task) => {
	if (
		task.status === "CLOSED" ||
		task.status === "DISAPPROVED_AND_CLOSED" ||
		task.status === "APPROVED_AND_COMPLETED"
	)
		return;
	if (task.subtasks.some((subtask) => subtask.approvalStatus === "DISAPPROVED"))
		task.status = "DISAPPROVED";
	else if (
		task.subtasks.length > 0 &&
		task.subtasks.every((subtask) => subtask.approvalStatus === "APPROVED")
	)
		task.status = "APPROVED";
	else task.status = "PENDING_APPROVAL";
};

const changesOutcome = (before: Task, after: Task) =>
	before.taskType !== after.taskType ||
	!Bun.deepEquals(before.request, after.request) ||
	!Bun.deepEquals(before.subtasks, after.subtasks);

const statusOf = (task: Task, subtask: Subtask): Subtask["approvalStatus"] => {
	const active = subtask.reviews.filter((entry) => entry.active);
	if (active.some((entry) => entry.reviewType === "DISAPPROVE"))
		return "DISAPPROVED";
	const policies = policiesForSubtask(task, subtask);
	if (policies.length === 0)
		return active.length > 0 ? "APPROVED" : "PENDING";
	const met = policies.every(
		(policy) =>
			approvingReviewsFor(policy, task, subtask).length >=
			requiredApprovals(policy),
	);
	return met ? "APPROVED" : "PENDING";
};

const review = (task: Task, body: Record<string, any>, userId: string) => {
	const type: Review["reviewType"] =
		body.type === "DISAPPROVE" ? "DISAPPROVE" : "APPROVE";
	const requested: { id: string; version?: string }[] = Array.isArray(
		body.subtasks,
	)
		? body.subtasks
		: [];
	const targets = requested.flatMap((entry) => {
		const found = task.subtasks.find((subtask) => subtask.id === entry.id && (entry.version === undefined || String(entry.version) === subtask.version));
		return found ? [found] : [];
	});
	for (const subtask of targets) {
		for (const previous of subtask.reviews)
			if (previous.user === userId) previous.active = false;
		subtask.reviews.push({
			user: userId,
			creationTime: now(),
			reviewType: type,
			reason: body.reason,
			active: true,
			admin: isAdminId(userId),
		});
		subtask.approvalStatus = statusOf(task, subtask);
	}
	recompute(task);
	if (
		task.status === "APPROVED" &&
		task.invokeWhenReady === true &&
		handlers.has(task.taskType) &&
		handlerReady(task)
	)
		invokeTask(task);
	return targets;
};

const close = (task: Task) => {
	if (
		task.status === "CLOSED" ||
		task.status === "DISAPPROVED_AND_CLOSED" ||
		task.status === "APPROVED_AND_COMPLETED"
	)
		return;
	task.status =
		task.status === "DISAPPROVED" ? "DISAPPROVED_AND_CLOSED" : "CLOSED";
	task.lastModified = now();
	for (const rid of deletionRidsOf(task))
		rejectDeletionContext(rid, `approvals task ${task.taskRid} closed`);
};

const ridsOf = (body: unknown): string[] => {
	const value = body as Record<string, unknown> | unknown[];
	const rids = Array.isArray(value)
		? value
		: (value?.taskRids ?? value?.taskRequestRids ?? []);
	return Array.isArray(rids) ? rids.map(String) : [];
};

const minimalOf = (task: Task) => {
	const { request, ...rest } = task;
	return rest;
};

type Action =
	| { type: "groupAddition"; groupId: string; principalId: string }
	| { type: "roleGrant"; rid: string; principalId: string; roles: string[] }
	| { type: "deletion"; deletionContextRid: string }
	| { type: "import"; projectRid: string; resourceRid: string }
	| { type: "applicationAccess"; application: string; principalId: string }
	| {
			type: "userIntake";
			username: string;
			displayName?: string;
			email?: string;
	  }
	| { type: "subdomain"; subdomain: string; enrollment?: string }
	| {
			type: "ingress";
			enrollment: string;
			cidr: Change;
			proxy: Change;
			groups: Record<string, CidrGroup>;
			updates: GroupUpdate[];
	  };

type GroupUpdate = {
	id: string;
	cidrsToAdd: string[];
	cidrsToRemove: string[];
	comment?: string;
};

const cidrsOf = (value: unknown): string[] =>
	Array.isArray(value)
		? value.flatMap((entry) => {
				const cidr =
					typeof entry === "string" ? entry : asRecord(entry)?.cidr;
				return typeof cidr === "string" ? [cidr] : [];
			})
		: [];

const groupsOf = (...lists: unknown[]): Record<string, CidrGroup> =>
	Object.fromEntries(
		lists.flatMap((list) =>
			Array.isArray(list)
				? list.flatMap((entry) => {
						const record = asRecord(entry);
						const id = record?.id;
						if (typeof id !== "string") return [];
						const comment = textOf(record?.comment ?? record?.description);
						return [[id, { cidrs: cidrsOf(record?.cidrs), comment }]];
					})
				: [],
		),
	);

const updatesOf = (...lists: unknown[]): GroupUpdate[] =>
	lists.flatMap((list) =>
		Array.isArray(list)
			? list.flatMap((entry) => {
					const record = asRecord(entry);
					const id = record?.id;
					if (typeof id !== "string") return [];
					return [
						{
							id,
							cidrsToAdd: cidrsOf(record?.cidrsToAdd),
							cidrsToRemove: cidrsOf(record?.cidrsToRemove),
							comment: textOf(record?.updatedComment),
						},
					];
				})
			: [],
	);

type Change = { add: string[]; remove: string[] };

const textOf = (value: unknown): string | undefined =>
	typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

const idsOf = (value: unknown): string[] =>
	Array.isArray(value)
		? value.flatMap((entry) => {
				const id = idOf(entry);
				return id ? [id] : [];
			})
		: [];

const applyChange = (current: string[], change: Change) => [
	...new Set([...current.filter((id) => !change.remove.includes(id)), ...change.add]),
];

const typedActionOf = (
	task: Task,
	inner: Record<string, unknown>,
): Action | undefined => {
	if (task.taskType === "workspace:application-access") {
		const application = idOf(inner.application) ?? idOf(inner.applicationRid);
		const principalId = idOf(inner.principal) ?? idOf(inner.principalId);
		return application && principalId
			? { type: "applicationAccess", application, principalId }
			: undefined;
	}
	if (
		task.taskType === "multipass:user-intake-request" ||
		task.taskType === "multipass:user-intake-request-v2"
	) {
		const username = textOf(inner.username);
		return username
			? {
					type: "userIntake",
					username,
					displayName: textOf(inner.displayName),
					email: textOf(inner.email),
				}
			: undefined;
	}
	if (task.taskType === "control-panel:register-subdomain") {
		const subdomain = textOf(inner.subdomain);
		return subdomain
			? { type: "subdomain", subdomain, enrollment: idOf(inner.enrollment) }
			: undefined;
	}
	if (task.taskType === "control-panel:patch-ingress") {
		const enrollment = idOf(inner.enrollment);
		const cidr = {
			add: idsOf(inner.allowedCidrGroupsToAdd),
			remove: idsOf(inner.allowedCidrGroupsToRemove),
		};
		const proxy = {
			add: idsOf(inner.allowedProxyProtocolCidrGroupsToAdd),
			remove: idsOf(inner.allowedProxyProtocolCidrGroupsToRemove),
		};
		const groups = groupsOf(
			inner.allowedCidrGroupsToAdd,
			inner.allowedProxyProtocolCidrGroupsToAdd,
		);
		const updates = updatesOf(
			inner.allowedCidrGroupsToUpdate,
			inner.allowedProxyProtocolCidrGroupsToUpdate,
		);
		const changed = [...cidr.add, ...cidr.remove, ...proxy.add, ...proxy.remove];
		return enrollment && changed.length + updates.length > 0
			? { type: "ingress", enrollment, cidr, proxy, groups, updates }
			: undefined;
	}
	return undefined;
};

const asRecord = (value: unknown) =>
	value && typeof value === "object"
		? (value as Record<string, unknown>)
		: undefined;

const idOf = (value: unknown): string | undefined => {
	if (typeof value === "string") return value;
	const id = asRecord(value)?.id;
	return typeof id === "string" ? id : undefined;
};

const importActionsOf = (task: Task): Action[] => {
	if (task.taskType !== "compass:import-resource-request") return [];
	const request = asRecord(task.request);
	const projectRid = idOf(request?.project) ?? idOf(request?.projectRid);
	if (!projectRid) return [];
	const rids = new Set<string>();
	for (const subtask of task.subtasks) {
		const rid =
			asRecord(subtask.resource)?.rid ??
			idOf(subtask.resource) ??
			idOf(subtask.resourceRid);
		if (typeof rid === "string") rids.add(rid);
	}
	for (const entry of Array.isArray(request?.resourceRids)
		? request.resourceRids
		: []) {
		const rid = idOf(entry);
		if (rid) rids.add(rid);
	}
	return [...rids].map((resourceRid) => ({
		type: "import",
		projectRid,
		resourceRid,
	}));
};

const findTask = (rid: string) =>
	tasks.get(rid) ??
	[...tasks.values()].find(
		(task) =>
			task.taskType === "deletion-coordinator:delete" &&
			deletionRidsOf(task).includes(rid),
	);

const deletionRidsOf = (task: Task) =>
	actionsOf(task).flatMap((action) =>
		action.type === "deletion" ? [action.deletionContextRid] : [],
	);

const actionsOf = (task: Task): Action[] => {
	if (task.compassAccessRequest === true) return [];
	const imports = importActionsOf(task);
	if (imports.length > 0) return imports;
	const out: Action[] = [];
	const sources = [
		...task.subtasks.map((subtask) => subtask as Record<string, unknown>),
		...(asRecord(task.request) ? [asRecord(task.request) as Record<string, unknown>] : []),
	];
	for (const source of sources) {
		const nested =
			asRecord(source.subRequest) ??
			asRecord(source.internalRealmGroupAddition) ??
			asRecord(source.roleGrant) ??
			undefined;
		const entry = nested ?? source;
		const inner =
			asRecord(entry.internalRealmGroupAddition) ??
			asRecord(entry.roleGrant) ??
			entry;
		const typed = typedActionOf(task, inner);
		if (typed) {
			if (!out.some((action) => JSON.stringify(action) === JSON.stringify(typed)))
				out.push(typed);
			continue;
		}
		const groupId = idOf(inner.group) ?? idOf(inner.groupId);
		const principalId = idOf(inner.principal) ?? idOf(inner.principalId);
		if (groupId && principalId) {
			out.push({ type: "groupAddition", groupId, principalId });
			continue;
		}
		const roles = Array.isArray(inner.roles)
			? inner.roles.flatMap((role: unknown) => {
					const id = idOf(role);
					return id ? [id] : [];
				})
			: [];
		const rid =
			idOf(inner.rid) ??
			idOf(inner.resourceRid) ??
			idOf(inner.projectRid) ??
			idOf(asRecord(task.request)?.projectRid);
		if (roles.length > 0 && principalId && rid) {
			out.push({ type: "roleGrant", rid, principalId, roles });
			continue;
		}
		const deletion =
			idOf(inner.deletionContextRid) ??
			(task.taskType === "deletion-coordinator:delete"
				? idOf(inner.rid)
				: undefined);
		if (deletion?.startsWith("ri.deletion-coordinator."))
			out.push({ type: "deletion", deletionContextRid: deletion });
	}
	return out;
};

export const invocations = new Map<string, Promise<void>>();

const entitled = async (action: Action, userId: string) => {
	if (action.type === "groupAddition") {
		const { memberManagers, managerManagers } = await managers(action.groupId);
		return [...memberManagers, ...managerManagers].includes(userId);
	}
	const target =
		action.type === "roleGrant"
			? action.rid
			: action.type === "import"
				? action.projectRid
				: undefined;
	if (!target || !governedRid(target)) return false;
	const account = await getUser(userId);
	if (!account || account.status === "disabled") return false;
	return (
		await authorize(
			target,
			action.type === "roleGrant" ? "compass:change-resource-permission" : WRITE,
			asCurrent(account),
		)
	).allowed;
};

const policyApprover = (task: Task, userId: string) => {
	const groups = userSnapshot.find((entry) => entry.id === userId)?.groups ?? [];
	return task.subtasks.some((subtask) =>
		policiesForSubtask(task, subtask).some((policy) =>
			policyPrincipalIds(policy).some(
				(id) => id === userId || groups.includes(id),
			),
		),
	);
};

const approvedByAuthority = async (task: Task, actions: Action[]) => {
	if (adminApproved(task)) return true;
	const approvers = [...new Set(approvalsOf(task).map((entry) => entry.user))];
	if (approvers.some((userId) => policyApprover(task, userId))) return true;
	for (const action of actions) {
		let ok = false;
		for (const userId of approvers)
			if (await entitled(action, userId)) {
				ok = true;
				break;
			}
		if (!ok) return false;
	}
	return true;
};

const execute = async (task: Task) => {
	const applied: string[] = [];
	if (!(await approvedByAuthority(task, actionsOf(task))))
		return { applied, failed: true };
	for (const action of actionsOf(task)) {
		if (action.type === "groupAddition") {
			try {
				await changeMembers(action.groupId, [action.principalId], []);
				applied.push(`group:${action.groupId}:${action.principalId}`);
			} catch {
				return { applied, failed: true };
			}
			continue;
		}
		if (action.type === "roleGrant") {
			applyGrantPatches(
				action.rid,
				action.roles.map((role) => ({
					patchOperation: "ADD",
					roleGrant: {
						role,
						principal: { type: "USER", id: action.principalId },
					},
				})),
			);
			applied.push(`role:${action.rid}:${action.principalId}`);
			continue;
		}
		if (action.type === "import") {
			if (addProjectImports(action.projectRid, [action.resourceRid]).length === 0)
				return { applied, failed: true };
			applied.push(`import:${action.projectRid}:${action.resourceRid}`);
			continue;
		}
		if (action.type === "applicationAccess") {
			const granted = applicationAccessStore.get(action.application) ?? [];
			applicationAccessStore.set(action.application, [
				...new Set([...granted, action.principalId]),
			]);
			await saveApplicationAccess();
			applied.push(`application:${action.application}:${action.principalId}`);
			continue;
		}
		if (action.type === "userIntake") {
			try {
				const user = await createUser({
					username: action.username,
					displayName: action.displayName,
					email: action.email,
				});
				await updateUser(user.id, { status: "disabled" });
			} catch {
				return { applied, failed: true };
			}
			applied.push(`user:${action.username}`);
			continue;
		}
		if (action.type === "subdomain") {
			if (subdomainStore.has(action.subdomain))
				return { applied, failed: true };
			subdomainStore.set(action.subdomain, {
				enrollment: action.enrollment,
				taskRid: task.taskRid,
				requestedBy: task.creator,
				creationTime: now(),
			});
			await saveSubdomains();
			applied.push(`subdomain:${action.subdomain}`);
			continue;
		}
		if (action.type === "ingress") {
			const current = ingressStore.get(action.enrollment) ?? {
				allowedCidrGroups: [],
				allowedProxyProtocolCidrGroups: [],
			};
			const allowedCidrGroups = applyChange(
				current.allowedCidrGroups,
				action.cidr,
			);
			const allowedProxyProtocolCidrGroups = applyChange(
				current.allowedProxyProtocolCidrGroups,
				action.proxy,
			);
			const merged = { ...current.groups, ...action.groups };
			for (const update of action.updates) {
				const group = merged[update.id] ?? { cidrs: [] };
				merged[update.id] = {
					cidrs: [
						...new Set([
							...group.cidrs.filter((c) => !update.cidrsToRemove.includes(c)),
							...update.cidrsToAdd,
						]),
					],
					comment: update.comment ?? group.comment,
				};
			}
			const live = new Set([
				...allowedCidrGroups,
				...allowedProxyProtocolCidrGroups,
			]);
			ingressStore.set(action.enrollment, {
				allowedCidrGroups,
				allowedProxyProtocolCidrGroups,
				groups: Object.fromEntries(
					Object.entries(merged).filter(([id]) => live.has(id)),
				),
			});
			await saveIngress();
			applied.push(`ingress:${action.enrollment}`);
			continue;
		}
		if (!approveDeletionContext(action.deletionContextRid))
			return { applied, failed: true };
		applied.push(`deletion:${action.deletionContextRid}`);
	}
	return { applied, failed: false };
};

const typenames: Record<string, string> = {
	"compass:request-access-to-resource": "ResourceAccessRequest",
	"compass:import-resource-request": "ResourceProjectImportRequest",
	"multipass:user-intake-request-v2": "UserIntakeRequestV2",
	"multipass:user-intake-request": "UserIntakeRequest",
	"ontology-metadata:approvals": "OntologyChangeProposal",
	"ontology-metadata:approvals-v2": "OntologyChangeProposal",
	"workspace:application-access": "ApplicationAccessRequest",
	"third-party-application:client-installation": "ClientInstallationRequest",
	"foundry-retention:policy-v2-change-request": "RetentionPolicyChangeRequest",
	"control-panel:register-subdomain": "SubdomainRegistrationRequest",
	"control-panel:patch-ingress": "IngressConfigurationChangeRequest",
};

const requestTypename = (task: Task) => {
	const typename = typenames[task.taskType] ?? "ApprovalRequest";
	if (typename !== "OntologyChangeProposal") return typename;
	const request = task.request as { ontologyBranchRid?: unknown } | undefined;
	return typeof request?.ontologyBranchRid === "string"
		? typename
		: "ApprovalRequest";
};

type Principal = (id: string) => Record<string, unknown>;

type Lookup = (args: { rid: string }) => unknown;

export type TaskHandler = {
	invoke: (task: Task) => void;
	subRequest?: (
		task: Task,
		subtask: Subtask,
		lookup: Lookup,
	) => Record<string, unknown>;
};

const handlers = new Map<string, TaskHandler>();

export const registerTaskHandler = (taskType: string, handler: TaskHandler) => {
	handlers.set(taskType, handler);
};

export const createTask = (body: Record<string, any>, creator: string) => {
	const task = create(body, creator);
	void save();
	return task;
};

export const createPersistedTask = async (body: Record<string, unknown>, creator: string) => {
	const task = create(body, creator);
	await save();
	return task;
};

export const taskOf = (taskRid: string) => findTask(taskRid);

export const disapproveAndCloseTask = async (task: Task) => {
	if (closedStatuses.includes(task.status)) return;
	task.status = "DISAPPROVED";
	close(task);
	notify(task, "approvals:request-closed");
	await save();
};

export const tasksOfType = (taskType: string) =>
	[...tasks.values()].filter((task) => task.taskType === taskType);

export const updateTaskRequest = async (task: Task, request: Record<string, unknown>) => {
	task.request = request;
	if (typeof request.title === "string") task.title = request.title;
	task.lastModified = now();
	task.version = String(Number(task.version) + 1);
	await save();
	return task;
};

export const createCompassAccessTask = async (body: Record<string, unknown>, creator: string) => {
	const task = create(body, creator, true);
	await save();
	return task;
};

export const updateCompassAccessTask = async (task: Task, patch: { title?: string; request: unknown; subtasks: Subtask[] }) => {
	const history = Array.isArray(task.accessRequestHistory) ? task.accessRequestHistory : [];
	task.accessRequestHistory = [...history, { version: task.version, title: task.title, request: task.request, subtasks: structuredClone(task.subtasks) }];
	Object.assign(task, patch, { version: String(Number(task.version) + 1), lastModified: now() });
	await save();
	return task;
};

const invokeTask = (task: Task) => {
	task.status = "APPROVED_AND_COMPLETED";
	task.lastModified = now();
	handlers.get(task.taskType)?.invoke(task);
	notify(task, "approvals:invocation-succeeded");
};

const requestObjectFields = [
	"resource",
	"allowedCidrGroupsToAdd",
	"allowedCidrGroupsToRemove",
	"allowedCidrGroupsToUpdate",
	"allowedProxyProtocolCidrGroupsToAdd",
	"allowedProxyProtocolCidrGroupsToRemove",
	"allowedProxyProtocolCidrGroupsToUpdate",
	"enrollment",
	"currentIngressConfiguration",
	"reason",
	"networkPolicy",
	"platformAccessRestrictionChange",
	"platformAccessRestrictionBeforeClosing",
	"applicationSettingsChangesWithMetadata",
	"organization",
	"client",
	"requestedSetting",
	"settingBeforeClosing",
	"target",
	"inboundMessageListenerTarget",
	"artifactsRepository",
	"application",
];
const subRequestObjectFields = [
	"groupAdditionPrincipal",
	"group",
	"groupRoleGrant",
	"roleGrantPrincipal",
	"markingPrincipal",
	"marking",
	"resource",
	"namespace",
	"principal",
	"markingPrincipals",
];
const nulls = (keys: string[]) =>
	Object.fromEntries(keys.map((key) => [key, explicitNull]));

const blockersOf = (task: Task) => {
	const blockers: string[] = [];
	if (task.draft) blockers.push("REQUEST_IS_DRAFT");
	if (task.status === "CLOSED" || task.status === "DISAPPROVED_AND_CLOSED")
		blockers.push("REQUEST_IS_CLOSED");
	if (task.status === "APPROVED_AND_COMPLETED")
		blockers.push("REQUEST_IS_COMPLETED");
	if (task.subtasks.length === 0) blockers.push("NO_SUBTASKS");
	else if (task.status !== "APPROVED" && task.status !== "APPROVED_AND_COMPLETED")
		blockers.push("NOT_APPROVED");
	return blockers;
};

const graphqlPolicy = (
	policy: TaskPolicy,
	task: Task,
	subtask: Subtask,
	principalOf: Principal,
) => {
	const approving = approvingReviewsFor(policy, task, subtask);
	const ids = policyPrincipalIds(policy);
	return {
		__typename: "ApprovalSubRequestResolvedPolicy",
		_id: `ApprovalSubRequestResolvedPolicy:${task.taskRid}:${subtask.id}:${policy.policyRid}`,
		policyApprovalRequirementsMet: approving.length >= requiredApprovals(policy),
		resolvedResource: explicitNull,
		approvingReviews: approving.map((entry) => ({
			__typename: "ApprovalSubRequestReview",
			_id: `ApprovalSubRequestReview:${task.taskRid}:${subtask.id}:${entry.user}`,
			id: `${subtask.id}:${entry.user}`,
			active: entry.active,
			applicable: true,
			reviewType: entry.reviewType,
			onBehalfOfGroups: [],
			created: {
				__typename: "Attribution",
				time: entry.creationTime,
				user: principalOf(entry.user),
			},
		})),
		policy: {
			__typename: "SubRequestApprovalPolicyVersion",
			_id: `SubRequestApprovalPolicyVersion:${policy.policyRid}:${policy.version}`,
			rid: policy.policyRid,
			version: String(policy.version),
			isDefault: policy.isDefault,
			name: policy.name,
			requirements: {
				__typename: "PrincipalApprovalRequirements",
				_id: `PrincipalApprovalRequirements:${policy.policyRid}:${policy.version}`,
				contributorsCanApprove: contributorsCanApprove(policy),
				numPrincipals: ids.length,
				requiredApprovals: requiredApprovals(policy),
				principals: ids.map((id) => principalOf(id)),
			},
		},
	};
};

const graphqlRequest = (
	task: Task,
	principalOf: Principal,
	lookup: Lookup,
) => ({
	...nulls(requestObjectFields),
	__typename: requestTypename(task),
	_id: `ApprovalRequest:${task.taskRid}`,
	rid: task.taskRid,
	title: task.title,
	description: typeof task.description === "string" ? task.description : "",
	status: task.status,
	created: {
		__typename: "Attribution",
		time: task.creationTime,
		user: principalOf(task.creator),
	},
	permissions: {
		__typename: "ApprovalRequestPermissions",
		canEditMetadata: task.creator === me.id,
		canUpdateCheckpointInteractions: false,
	},
	permissionsForCreator: {
		__typename: "ApprovalRequestPermissionsForCreator",
		canView: true,
	},
	invokeWhenReady: task.invokeWhenReady === true,
	invocationBlockers: blockersOf(task),
	lastInvokedAt:
		task.status === "APPROVED_AND_COMPLETED" ? task.lastModified : null,
	reviewers: task.reviewers.flatMap((entry) => {
		const id = userIdOf(entry);
		return id ? [principalOf(id)] : [];
	}),
	suggestedReviewers: suggestedReviewerIds(task).map((id) => principalOf(id)),
	latestVersion: {
		__typename: "ApprovalRequestVersion",
		_id: `ApprovalRequestVersion:${task.taskRid}:${task.version}`,
		version: task.version,
		subRequests: task.subtasks.map((subtask) => ({
			__typename: "ApprovalSubRequest",
			_id: `ApprovalSubRequest:${task.taskRid}:${subtask.id}`,
			id: subtask.id,
			version: subtask.version,
			...nulls(subRequestObjectFields),
			...(handlers.get(task.taskType)?.subRequest?.(task, subtask, lookup) ??
				{}),
			status: subtask.approvalStatus,
			passesCheckpointsValidation: true,
			hasCheckpointInteraction: false,
			checkpointInteraction: null,
			applicablePolicies: policiesForSubtask(task, subtask).map((policy) =>
				graphqlPolicy(policy, task, subtask, principalOf),
			),
			permissions: {
				__typename: "ApprovalSubRequestPermissions",
				canFullyApprove: mayReview(task, me.id),
				canPartiallyApprove: mayReview(task, me.id),
			},
			reviews: subtask.reviews.map((entry, index) => ({
				__typename: "ApprovalSubRequestReview",
				_id: `ApprovalSubRequestReview:${task.taskRid}:${subtask.id}:${index}`,
				id: `${subtask.id}:${index}`,
				active: entry.active,
				applicable: true,
				reviewType: entry.reviewType,
				onBehalfOfGroups: [],
				created: {
					__typename: "Attribution",
					time: entry.creationTime,
					user: principalOf(entry.user),
				},
			})),
		})),
	},
});

const projectOf = (task: Task, lookup: Lookup) => {
	const rid =
		(task.request as Record<string, unknown> | undefined)?.projectRid ??
		task.projectRid;
	const metadata = (typeof rid === "string" ? lookup({ rid }) : undefined) as
		| Record<string, unknown>
		| undefined;
	if (!metadata) return { project: explicitNull, projectPreview: explicitNull };
	return {
		project: {
			__typename: "Project",
			rid,
			metadata: { ...metadata, alias: metadata.alias || explicitNull },
		},
		projectPreview: { __typename: "ProjectPreview", projectRid: rid },
	};
};

const found = (args: Record<string, unknown>) => {
	const rid =
		args.rid ?? args.taskRid ?? args.approvalTaskId ?? args.accessRequestRid;
	return typeof rid === "string" ? findTask(rid) : undefined;
};

export const approvalResolvers = (
	lookup: Lookup,
	user: () => Record<string, unknown>,
) => {
	const principalOf: Principal = (id) =>
		id === me.id
			? user()
			: {
					__typename: "User",
					id,
					_id: `User:${id}`,
					displayName: id,
					username: id,
				};
	const present = (task: Task | undefined) =>
		task
			? {
					...graphqlRequest(task, principalOf, lookup),
					...(typenames[task.taskType] === "ResourceAccessRequest"
						? projectOf(task, lookup)
						: {}),
				}
			: null;
	return {
		approvalRequest: async (args: Record<string, unknown>) => {
			const task = found(args);
			if (task && !visible(task)) return null;
			await primeGroupDefaults(task);
			return present(task);
		},
		reviewApprovalSubRequests: async (args: Record<string, unknown>) => {
			const task = found(args);
			if (task && !visible(task)) return null;
			await primeGroupDefaults(task);
			if (!task || closedStatuses.includes(task.status) || task.draft)
				return present(task);
			if (!mayReview(task, me.id)) return present(task);
			const type = args.reviewType === "APPROVE" ? "APPROVE" : "DISAPPROVE";
			review(
				task,
				{ type, reason: args.reason, subtasks: args.subRequestIdAndVersions },
				me.id,
			);
			task.lastModified = now();
			save();
			return present(task);
		},
		closeApprovalRequest: (args: Record<string, unknown>) => {
			const task = found(args);
			if (task && !ownsOrAdmin(task)) return null;
			if (task) {
				close(task);
				notify(task, "approvals:request-closed");
				save();
			}
			return present(task);
		},
		invokeApprovalRequest: (args: Record<string, unknown>) => {
			const task = found(args);
			if (task && !canManage(task)) return null;
			if (task?.status === "APPROVED" && handlerReady(task)) {
				task.status = "APPROVED_AND_COMPLETED";
				handlers.get(task.taskType)?.invoke(task);
				notify(task, "approvals:invocation-succeeded");
				task.lastModified = now();
				invocations.set(
					task.taskRid,
					execute(task).then(async (result) => {
						invocations.delete(task.taskRid);
						if (result.failed) task.status = "APPROVED";
						else task.appliedActions = result.applied;
						task.lastModified = now();
						await save();
					}),
				);
			}
			return present(task);
		},
		publishDraftApprovalRequest: (args: Record<string, unknown>) => {
			const task = found(args);
			if (task && !ownsOrAdmin(task)) return null;
			if (task?.draft) {
				task.draft = false;
				notify(task, "approvals:request-created");
				task.status = "PENDING_APPROVAL";
				task.lastModified = now();
				save();
			}
			return present(task);
		},
		updateApprovalRequest: (args: Record<string, unknown>) => {
			const task = found(args);
			if (!task || !ownsOrAdmin(task)) return null;
			if (typeof args.title === "string") task.title = args.title;
			if (typeof args.description === "string")
				task.description = args.description;
			task.lastModified = now();
			save();
			return present(task);
		},
		updateApprovalRequestReviewers: (args: Record<string, unknown>) => {
			const task = found(args);
			if (!task || !ownsOrAdmin(task)) return null;
			const remove = new Set(
				Array.isArray(args.principalIdsToRemove)
					? args.principalIdsToRemove
					: [],
			);
			const add: string[] = Array.isArray(args.principalIdsToAdd)
				? args.principalIdsToAdd
				: [];
			const kept = task.reviewers.filter(
				(entry) => !remove.has(userIdOf(entry)),
			);
			const keptIds = new Set(kept.map(userIdOf));
			const added = add.filter((id) => !keptIds.has(id));
			task.reviewers = [...kept, ...added];
			task.lastModified = now();
			if (!task.draft) notify(task, "approvals:added-as-reviewer", added);
			save();
			return {
				__typename: "UpdateApprovalRequestReviewersResult",
				rejectedUpdates: [],
				request: present(task),
			};
		},
	};
};

const policyMissing = () =>
	json(
		{ errorCode: "NOT_FOUND", errorName: "Approvals:TaskPolicyNotFound" },
		{ status: 404 },
	);

const groupDefault = async (groupId: string) => {
	const { memberManagers, managerManagers } = await managers(groupId);
	const policy = defaultGroupPolicy(groupId, [
		...memberManagers,
		...managerManagers,
	]);
	groupDefaults.set(groupId, policy);
	return policy;
};

const primeGroupDefaults = async (task: Task | undefined) => {
	const ids = new Set(
		(task?.subtasks ?? []).flatMap((subtask) => {
			const id = groupIdOfSubtask(subtask);
			return id ? [id] : [];
		}),
	);
	for (const id of ids) await groupDefault(id);
};

const mayShapePolicy = async (values: unknown) => {
	const user = currentUser();
	if (user.isAdmin) return true;
	const list = Array.isArray(values) ? values.filter((value) => typeof value === "string") : [];
	if (list.length === 0) return false;
	const resources: string[] = [];
	for (const value of list) {
		const groupId = groupIdOfResource(value);
		if (groupId) {
			const { memberManagers, managerManagers } = await managers(groupId);
			if (![...memberManagers, ...managerManagers].includes(user.id)) return false;
		} else {
			resources.push(value);
		}
	}
	return resources.length === 0 || (await mayManagePolicy(undefined, { contextParam: { values: resources } }));
};

const mayUpdatePolicy = async (policy: TaskPolicy, input: Record<string, unknown>) => {
	const next = (input.contextParamFilterUpdate ?? input.contextParam) as
		| { values?: unknown }
		| undefined;
	return (await mayShapePolicy(policy.contextParam.values)) &&
		(next === undefined || (await mayShapePolicy(next?.values)));
};

const handlePolicies = async (ctx: Ctx, path: string) => {
	if (ctx.method === "POST" && path === "/policy/task/create") {
		const input = (await ctx.body()) ?? {};
		if (!(await mayShapePolicy(input.contextParam?.values))) return permissionDenied();
		const policy = createPolicy(input);
		await savePolicies();
		return json(policy);
	}
	if (ctx.method === "POST" && path === "/policy/tasks/update") {
		const body = (await ctx.body()) ?? {};
		const updates = Array.isArray(body)
			? body
			: Array.isArray(body.updates)
				? body.updates
				: Object.entries(body).map(([policyRid, update]) => ({
						policyRid,
						...(update as Record<string, unknown>),
					}));
		for (const entry of updates as Record<string, unknown>[]) {
			const current = policyOf(String(entry.policyRid ?? entry.rid ?? ""));
			if (!current) return policyMissing();
			if (current.isDefault) return conflict("Approvals:CannotModifyDefaultPolicy");
			if (!current.active) return conflict("Approvals:PolicyNotActive");
			if (!(await mayUpdatePolicy(current, entry))) return permissionDenied();
		}
		const updated = updates.flatMap((entry: Record<string, unknown>) => {
			const next = updatePolicy(String(entry.policyRid ?? entry.rid ?? ""), entry);
			return next ? [next] : [];
		});
		await savePolicies();
		return json(updated);
	}
	const resource = path.match(/^\/policy\/task\/resource\/(.+)$/);
	if (ctx.method === "GET" && resource) {
		const includeInactive =
			ctx.url.searchParams.get("includeInactive") === "true";
		const resourceRid = decodeURIComponent(resource[1]);
		const found = policiesOnResource(resourceRid, includeInactive);
		const groupId = groupIdOfResource(resourceRid);
		if (!groupId || found.some((policy) => policy.isDefault))
			return json(found);
		return json([await groupDefault(groupId), ...found]);
	}
	const update = path.match(/^\/policy\/task\/update\/(.+)$/);
	if (ctx.method === "POST" && update) {
		const policyRid = decodeURIComponent(update[1]);
		if (groupIdOfDefaultPolicy(policyRid))
			return conflict("Approvals:CannotModifyDefaultPolicy");
		const current = policyOf(policyRid);
		if (!current) return policyMissing();
		if (current.isDefault) return conflict("Approvals:CannotModifyDefaultPolicy");
		if (!current.active) return conflict("Approvals:PolicyNotActive");
		const input = (await ctx.body()) ?? {};
		if (!(await mayUpdatePolicy(current, input))) return permissionDenied();
		const expected = ctx.url.searchParams.get("policyVersion");
		if (expected !== null && expected !== String(current.version))
			return conflict("Approvals:PolicyVersionPreconditionFailed");
		const next = updatePolicy(policyRid, input);
		await savePolicies();
		return json(next);
	}
	const remove = path.match(/^\/policy\/task\/delete\/(.+)$/);
	if (ctx.method === "DELETE" && remove) {
		const policyRid = decodeURIComponent(remove[1]);
		if (groupIdOfDefaultPolicy(policyRid))
			return conflict("Approvals:CannotModifyDefaultPolicy");
		const current = policyOf(policyRid);
		if (!current) return policyMissing();
		if (current.isDefault) return conflict("Approvals:CannotModifyDefaultPolicy");
		if (!(await mayShapePolicy(current.contextParam.values))) return permissionDenied();
		deactivatePolicy(policyRid);
		await savePolicies();
		return new Response(null, { status: 204 });
	}
	const single = path.match(/^\/policy\/task\/([^/]+)$/);
	if (ctx.method === "GET" && single) {
		const policyRid = decodeURIComponent(single[1]);
		const policy = policyOf(policyRid);
		if (policy) return json(policy);
		const groupId = groupIdOfDefaultPolicy(policyRid);
		return groupId ? json(await groupDefault(groupId)) : policyMissing();
	}
	return undefined;
};

export default {
	name: "approvals",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		if (path.startsWith("/policy/") || path.startsWith("/policies")) {
			const policyResponse = await handlePolicies(ctx, path);
			if (policyResponse) return policyResponse;
		}
		if (ctx.method === "PUT" && path === "/search/task-requests")
			return json(search(await ctx.body()));
		if (ctx.method === "PUT" && path === "/search/task-requests/counts")
			return json(counts(await ctx.body()));
		if (
			ctx.method === "POST" &&
			(path === "/task-requests/create" ||
				path === "/task-requests/create-on-behalf-of")
		) {
			const delegated = path.endsWith("/create-on-behalf-of")
				? ctx.req.headers.get("on-behalf-of")
				: undefined;
			if (delegated && !currentUser().isAdmin)
				return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
			const task = create(await ctx.body(), delegated || me.id);
			await save();
			return json(task);
		}
		if (
			ctx.method === "PUT" &&
			path === "/task-requests/batch/create-on-behalf-of"
		) {
			const body = await ctx.body();
			const list: Record<string, any>[] = Array.isArray(body)
				? body
				: (body.requests ?? body.taskRequests ?? []);
			if (list.some((entry) => entry.onBehalfOf && entry.onBehalfOf !== me.id) && !currentUser().isAdmin)
				return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
			const created = list.map((entry) =>
				create(entry.taskRequest ?? (entry.taskType ? entry : entry.request ?? entry), entry.onBehalfOf || me.id),
			);
			await save();
			return json(created);
		}
		if (ctx.method === "PUT" && path === "/task-requests/batch/close") {
			const closed = ridsOf(await ctx.body()).flatMap((rid) => {
				const task = findTask(rid);
				if (!task || !ownsOrAdmin(task)) return [];
				close(task);
				notify(task, "approvals:request-closed");
				return [rid];
			});
			await save();
			return json(closed);
		}
		if (
			ctx.method === "PUT" &&
			[
				"/task-requests/batch/task-requests",
				"/task-requests/batch/task-requests/minimal",
			].includes(path)
		) {
			const minimal = path.endsWith("/minimal");
			return json(
				Object.fromEntries(
					ridsOf(await ctx.body()).flatMap((rid) => {
						const task = findTask(rid);
						return task && visible(task)
							? [[rid, minimal ? minimalOf(task) : task]]
							: [];
					}),
				),
			);
		}
		if (
			ctx.method === "PUT" &&
			path === "/task-requests/batch/suggested-reviewers"
		)
			return json(
				Object.fromEntries(
					ridsOf(await ctx.body()).map((rid) => {
						const task = findTask(rid);
						return [rid, task && visible(task) ? suggestedReviewerIds(task) : []];
					}),
				),
			);
		if (ctx.method === "PUT" && path === "/task-requests/batch/version")
			return json(
				Object.fromEntries(
					ridsOf(await ctx.body()).flatMap((rid) => {
						const task = findTask(rid);
						return task && visible(task)
							? [
									[
										rid,
										{
											taskRid: rid,
											version: task.version,
											subtasks: task.subtasks,
										},
									],
								]
							: [];
					}),
				),
			);
		const match = path.match(
			/^\/task-requests\/([^/]+?)(?:\/(minimal|can-creator-view|close|refresh|update-reviewers|review|review-on-behalf-of|publish-draft|invoke|notify-reviewer|dismiss-disapprovals|checkpoints|version\/create|invoke-async-callback))?$/,
		);
		if (!match) return;
		if (!["GET", "POST", "PUT"].includes(ctx.method)) return;
		const task = findTask(decodeURIComponent(match[1]));
		if (!task) return missing();
		const action = match[2];
		if (!visible(task)) return refused();
		const creatorOnly =
			action === "close" ||
			action === "publish-draft" ||
			action === "notify-reviewer" ||
			action === "update-reviewers" ||
			(!action && ctx.method === "POST");
		if (creatorOnly && !ownsOrAdmin(task)) return refused();
		if (ctx.method === "GET" && action === "can-creator-view")
			return json((await getUser(task.creator))?.status !== "disabled");
		if (ctx.method === "GET" && action === "minimal")
			return json(minimalOf(task));
		if (ctx.method === "GET" && !action) return json(task);
		if (ctx.method === "PUT" && action === "refresh") {
			await primeGroupDefaults(task);
			for (const subtask of task.subtasks)
				subtask.approvalStatus = statusOf(task, subtask);
			if (!task.draft) recompute(task);
			task.lastModified = now();
			await save();
			return json(task);
		}
		if (ctx.method === "PUT" && action === "close") {
			close(task);
				notify(task, "approvals:request-closed");
			await save();
			return new Response(null, { status: 204 });
		}
		if (ctx.method === "PUT" && action === "publish-draft") {
			if (task.draft) {
				task.draft = false;
				notify(task, "approvals:request-created");
				task.status = "PENDING_APPROVAL";
				task.lastModified = now();
				await save();
			}
			return json(task);
		}
		if (ctx.method === "PUT" && action === "invoke") {
			if (closedStatuses.includes(task.status))
				return conflict("Approvals:TaskRequestClosed");
			if (task.status !== "APPROVED")
				return conflict("Approvals:TaskRequestNotApproved");
			if (!handlerReady(task)) return conflict("Approvals:TaskRequestNotInvokable");
			const result = await execute(task);
			if (result.failed) return conflict("Approvals:TaskRequestNotInvokable");
			task.appliedActions = result.applied;
			task.status = "APPROVED_AND_COMPLETED";
			handlers.get(task.taskType)?.invoke(task);
			notify(task, "approvals:invocation-succeeded");
			task.lastModified = now();
			await save();
			return json(task);
		}
		if (ctx.method === "PUT" && action === "version/create") {
			if (closedStatuses.includes(task.status)) return conflict("Approvals:TaskRequestClosed");
			if (task.creator !== me.id && !currentUser().isAdmin)
				return json({ errorCode: "PERMISSION_DENIED", errorName: "Approvals:CreateTaskRequestVersionInsufficientPermissions" }, 403);
			const body = (await ctx.body()) ?? {};
			if (body.expectedRequestVersion !== undefined && String(body.expectedRequestVersion) !== task.version)
				return conflict("Approvals:TaskRequestVersionNotLatest");
			if (task.compassAccessRequest === true) return conflict("Approvals:TaskRequestNotInvokable");
			if (body.subtasks !== undefined && !Array.isArray(body.subtasks)) return invalid("Default:InvalidArgument");
			const history = Array.isArray(task.versionHistory) ? task.versionHistory : [];
			const incremented = Number(task.version) + 1;
			const version = Number.isSafeInteger(incremented) ? String(incremented) : crypto.randomUUID();
			const subtasks = (body.subtasks ?? task.subtasks).map((entry: unknown) => {
				const subtask = subtaskOf(entry);
				delete subtask.checkpointInteractionRid;
				return { ...subtask, version };
			});
			const updated = normalize({ ...body, version, subtasks }, { ...task, subtasks: [] });
			delete updated.invocationResult;
			updated.versionHistory = [...history, { version: task.version, request: task.request, subtasks: structuredClone(task.subtasks) }];
			updated.checkpoints = {};
			updated.compassAccessRequest = task.compassAccessRequest;
			updated.status = task.draft ? "DRAFT" : "PENDING_APPROVAL";
			tasks.set(task.taskRid, updated);
			await save();
			return json(updated);
		}
		if (ctx.method === "PUT" && action === "invoke-async-callback") {
			if (!currentUser().isAdmin)
				return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
			const body = (await ctx.body()) ?? {};
			if (typeof body.success !== "boolean") return invalid("Default:InvalidArgument");
			if (body.expectedRequestVersion !== undefined && String(body.expectedRequestVersion) !== task.version)
				return conflict("Approvals:TaskRequestVersionNotLatest");
			if (invocations.has(task.taskRid)) return conflict("Approvals:TaskRequestNotInvokable");
			if (task.status !== "APPROVED" && task.status !== "APPROVED_AND_COMPLETED")
				return conflict("Approvals:TaskRequestNotApproved");
			if (task.status === "APPROVED_AND_COMPLETED") return json(task);
			task.invocationResult = body;
			task.lastModified = now();
			if (body.success) {
				task.status = "APPROVED_AND_COMPLETED";
				notify(task, "approvals:invocation-succeeded");
			}
			await save();
			return json(task);
		}
		if (ctx.method !== "POST") return;
		if (action === "review" || action === "review-on-behalf-of") {
			if (closedStatuses.includes(task.status))
				return conflict("Approvals:TaskRequestClosed");
			if (task.draft) return conflict("Approvals:TaskRequestDraft");
			const body = await ctx.body();
			if (!reviewTypes.includes(body?.type))
				return invalid("Default:InvalidArgument");
			const onBehalf = ctx.req.headers.get("on-behalf-of");
			try {
				const delegated = action === "review-on-behalf-of" && onBehalf;
				if (delegated && !currentUser().isAdmin)
					return json(
						{
							errorCode: "PERMISSION_DENIED",
							errorName: "Default:PermissionDenied",
						},
						{ status: 403 },
					);
				const reviewer = delegated ? onBehalf : me.id;
				const denied = reviewDenied(task, reviewer);
				if (denied) return denied;
				await primeGroupDefaults(task);
				const subtasks = review(task, body, reviewer);
				if (task.status === "APPROVED" && task.invokeWhenReady === true && !handlers.has(task.taskType) && actionsOf(task).length) {
					const result = await execute(task);
					if (!result.failed) {
						task.appliedActions = result.applied;
						task.status = "APPROVED_AND_COMPLETED";
						notify(task, "approvals:invocation-succeeded");
					}
				}
				task.lastModified = now();
				await save();
				return json({ subtasks });
			} catch (err: unknown) {
				return invalid((err as Error).message);
			}
		}
		if (action === "dismiss-disapprovals") {
			if (closedStatuses.includes(task.status)) return conflict("Approvals:TaskRequestClosed");
			const body = await ctx.body();
			if (body?.expectedRequestVersion !== undefined && String(body.expectedRequestVersion) !== task.version)
				return conflict("Approvals:TaskRequestVersionNotLatest");
			await primeGroupDefaults(task);
			if (me.id !== task.creator && !currentUser().isAdmin) {
				const denied = reviewDenied(task, me.id);
				if (denied) return denied;
			}
			const ids: string[] = Array.isArray(body)
				? body
				: (body.subtaskIds ??
					body.subtasks?.map((entry: any) => entry.id) ??
					[]);
			for (const subtask of task.subtasks.filter(
				(entry) => ids.length === 0 || ids.includes(entry.id),
			)) {
				for (const entry of subtask.reviews)
					if (entry.reviewType === "DISAPPROVE") entry.active = false;
				subtask.approvalStatus = statusOf(task, subtask);
			}
			task.lastModified = now();
			task.dismissalReason = body?.reason;
			recompute(task);
			await save();
			return json(task);
		}
		if (action === "notify-reviewer") {
			notify(task, "approvals:reviewer-nudge");
			return new Response(null, { status: 204 });
		}
		if (action === "notify-reviewer-noop")
			return new Response(null, { status: 204 });
		if (action === "checkpoints") {
			if (closedStatuses.includes(task.status)) return conflict("Approvals:TaskRequestClosed");
			const body = (await ctx.body()) ?? {};
			const interactions = body.subtaskToInteractionRid;
			if (task.creator !== me.id && !currentUser().isAdmin)
				return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
			if (interactions !== undefined) {
				if (!interactions || typeof interactions !== "object" || Array.isArray(interactions) || Object.entries(interactions).some(([id, rid]) => !task.subtasks.some((subtask) => subtask.id === id) || typeof rid !== "string"))
					return invalid("Default:InvalidArgument");
				for (const subtask of task.subtasks)
					if (interactions[subtask.id] !== undefined) subtask.checkpointInteractionRid = interactions[subtask.id];
			}
			task.checkpoints = body;
			task.lastModified = now();
			await save();
			return json(task);
		}
		if (!action || action === "update-reviewers") {
			if (task.compassAccessRequest === true) return conflict("Approvals:TaskRequestNotInvokable");
			if (closedStatuses.includes(task.status))
				return conflict("Approvals:TaskRequestClosed");
			const body = await ctx.body();
			const reviewers = Array.isArray(body) ? body : body?.reviewers;
			const updated = normalize(
				action === "update-reviewers"
					? {
							...task,
							reviewers: Array.isArray(reviewers) ? reviewers : task.reviewers,
						}
					: body,
				task,
			);
			for (const key of identity)
				(updated as Record<string, unknown>)[key] = task[key];
			updated.status = task.status;
			updated.compassAccessRequest = task.compassAccessRequest;
			if (!action && changesOutcome(task, updated)) {
				for (const subtask of updated.subtasks) {
					for (const entry of subtask.reviews) entry.active = false;
					subtask.approvalStatus = "PENDING";
				}
				if (!updated.draft) recompute(updated);
			}
			tasks.set(task.taskRid, updated);
			if (action === "update-reviewers" && !updated.draft) {
				const before = new Set(task.reviewers.map(userIdOf));
				notify(
					updated,
					"approvals:added-as-reviewer",
					updated.reviewers.flatMap((entry) => {
						const id = userIdOf(entry);
						return id && !before.has(id) ? [id] : [];
					}),
				);
			}
			await save();
			return json(updated);
		}
	},
} satisfies Service;

const reviewerUserIds = (task: Task) => {
	const ids = new Set<string>();
	const principals = new Set<string>();
	for (const entry of task.reviewers) {
		const id = userIdOf(entry);
		if (id) principals.add(id);
	}
	for (const policy of policiesMatching(contextRidsOf(task)))
		for (const id of policyPrincipalIds(policy)) principals.add(id);
	for (const user of userSnapshot) {
		if (principals.has(user.id)) ids.add(user.id);
		else if ((user.groups ?? []).some((group) => principals.has(group)))
			ids.add(user.id);
	}
	for (const id of principals)
		if (!userSnapshot.some((user) => user.id === id) && id !== EVERYONE_ID)
			ids.add(id);
	ids.delete(task.creator);
	return [...ids];
};

export const participantsOf = (rid: string) => {
	const task = findTask(rid);
	if (!task || task.draft) return undefined;
	return { creator: task.creator, reviewers: reviewerUserIds(task) };
};

const send = (
	recipients: string[],
	task: Task,
	type: string,
	author = currentUser().id,
) => {
	for (const recipient of new Set(recipients))
		void addNotification(
			recipient,
			type,
			{ task: { rid: task.taskRid }, author: { id: author } },
			null,
			null,
			author,
		);
};

function notify(task: Task, type: string, only?: string[]) {
	const actor = currentUser().id;
	switch (type) {
		case "approvals:request-created":
			send([task.creator], task, type, actor);
			send(only ?? reviewerUserIds(task), task, "approvals:added-as-reviewer", actor);
			return;
		case "approvals:added-as-reviewer":
			send((only ?? reviewerUserIds(task)).filter((id) => id !== actor), task, type, actor);
			return;
		case "approvals:reviewer-nudge":
			send(
				reviewerUserIds(task).filter(
					(id) => id !== actor && !reviewedBy(task, id),
				),
				task,
				type,
				actor,
			);
			return;
		case "approvals:request-closed":
			if (task.creator !== actor) send([task.creator], task, type, actor);
			return;
		default:
			send([task.creator], task, type, actor);
	}
}
