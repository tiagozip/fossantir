import { kvGet, kvSet, pg, transaction } from "../db";
import { isAdminCaller } from "../lib/access";
import { listUsers, userSnapshot } from "../lib/accounts";
import { currentUser } from "../lib/current-user";
import { enrollmentExists } from "../lib/enrollment-store";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { json, type Service } from "../router";
import { enrollmentWorkflowIds } from "./_org-roles";

const prefix = "/control-panel/api/enrollment-permission";

type Principal =
	| { type: "user"; user: { userId: string } }
	| { type: "group"; group: { groupId: string } }
	| { type: "everyone"; everyone: Record<string, never> };

type Role = {
	id: string;
	displayName: string;
	description: string;
	inheritsFrom: string[];
	trackedWorkflows: string[];
	changeSequenceNum: number;
	isDefault: boolean;
};

type Persisted = {
	grants?: Record<string, Principal[]>;
	customRoles: Record<string, Role>;
};

const defaultRoles: Role[] = [
	{
		id: "enrollment:administrator",
		displayName: "Enrollment administrator",
		description: "Manage enrollment settings, organizations and enrollment permissions.",
		inheritsFrom: ["enrollment:view-only-user"],
		trackedWorkflows: enrollmentWorkflowIds,
		changeSequenceNum: 0,
		isDefault: true,
	},
	{
		id: "enrollment:view-only-user",
		displayName: "Enrollment viewer",
		description: "View enrollment settings without changing them.",
		inheritsFrom: [],
		trackedWorkflows: ["view-enrollment-workflow"],
		changeSequenceNum: 0,
		isDefault: true,
	},
];

const namespace = "enrollment-permissions";
const keyOf = (rid: string) => rid === enrollmentRid ? "state" : rid;
const load = async (rid: string): Promise<Persisted> =>
	(await kvGet<Persisted>(namespace, keyOf(rid))) ?? { customRoles: {} };
const save = (rid: string, state: Persisted) => kvSet(namespace, keyOf(rid), state);
const edit = <T>(rid: string, run: (state: Persisted) => Promise<T>) => transaction(async () => {
	await pg`select pg_advisory_xact_lock(hashtext(${`${namespace}/${keyOf(rid)}`}))`;
	return run(await load(rid));
});

const permissionDenied = () =>
	json(
		{
			errorCode: "PERMISSION_DENIED",
			errorName: "Default:PermissionDenied",
			errorInstanceId: crypto.randomUUID(),
			parameters: {},
		},
		{ status: 403 },
	);

const invalidArgument = (message: string) =>
	json(
		{
			errorCode: "INVALID_ARGUMENT",
			errorName: "EnrollmentPermission:InvalidArgument",
			errorInstanceId: crypto.randomUUID(),
			parameters: { message },
		},
		{ status: 400 },
	);

const notFound = () =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "EnrollmentPermission:EnrollmentNotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: {},
		},
		{ status: 404 },
	);

const allRoles = (state: Persisted) => [...defaultRoles, ...Object.values(state.customRoles)];

const principalKey = (p: Principal) =>
	p.type === "user" ? `user:${p.user.userId}` : p.type === "group" ? `group:${p.group.groupId}` : "everyone";

const asPrincipal = (value: unknown): Principal | undefined => {
	if (!value || typeof value !== "object") return undefined;
	const p = value as Record<string, unknown>;
	const user = p.user as { userId?: unknown } | undefined;
	const group = p.group as { groupId?: unknown } | undefined;
	if (p.type === "user" && typeof user?.userId === "string") return { type: "user", user: { userId: user.userId } };
	if (p.type === "group" && typeof group?.groupId === "string")
		return { type: "group", group: { groupId: group.groupId } };
	if (p.type === "everyone") return { type: "everyone", everyone: {} };
	const id = p.principalId;
	if (typeof id !== "string") return undefined;
	if (p.principalType === "USER") return { type: "user", user: { userId: id } };
	if (p.principalType === "GROUP") return { type: "group", group: { groupId: id } };
	return undefined;
};

const grants = async (rid: string, state: Persisted): Promise<Record<string, Principal[]>> => {
	if (state.grants) return state.grants;
	if (rid !== enrollmentRid) return {};
	const admins = (await listUsers()).filter((u) => u.directAdmin && u.status === "active");
	return {
		"enrollment:administrator": admins.map((u): Principal => ({ type: "user", user: { userId: u.id } })),
	};
};

export const enrollmentAccessForUsers = async (
	rid: string,
	users: Array<{ id: string; isAdmin: boolean; groups?: string[] }>,
) => {
	const exists = await enrollmentExists(rid);
	const state = await load(rid);
	const assigned = exists ? await grants(rid, state) : {};
	const roles = allRoles(state);
	return Object.fromEntries(users.map((user) => {
		const matches = (p: Principal) => p.type === "everyone" ||
			(p.type === "user" && p.user.userId === user.id) ||
			(p.type === "group" && Boolean(user.groups?.includes(p.group.groupId)));
		const active = new Set(Object.entries(assigned).filter(([, principals]) => principals.some(matches)).map(([id]) => id));
		const expand = (id: string) => {
			for (const parent of roles.find((role) => role.id === id)?.inheritsFrom ?? []) {
				if (active.has(parent)) continue;
				active.add(parent);
				expand(parent);
			}
		};
		for (const id of [...active]) expand(id);
		const canEdit = exists && (user.isAdmin || active.has("enrollment:administrator"));
		const canView = canEdit || (exists && roles.some((role) => active.has(role.id) && role.trackedWorkflows.includes("view-enrollment-workflow")));
		return [user.id, { canView, canEdit }];
	}));
};

export const currentEnrollmentAccess = async (rid: string) => {
	if (isAdminCaller()) return { canView: true, canEdit: true };
	const { id } = currentUser();
	const groups = userSnapshot.find((user) => user.id === id)?.groups;
	return (await enrollmentAccessForUsers(rid, [{ id, isAdmin: false, groups }]))[id];
};

const v1Grants = (all: Record<string, Principal[]>) =>
	Object.fromEntries(
		Object.entries(all).map(([roleId, principals]) => [
			roleId,
			principals.flatMap((p) =>
				p.type === "user"
					? [{ principalId: p.user.userId, principalType: "USER" }]
					: p.type === "group"
						? [{ principalId: p.group.groupId, principalType: "GROUP" }]
						: [],
			),
		]),
	);

const applyChanges = async (rid: string, state: Persisted, changes: unknown) => {
	if (!changes || typeof changes !== "object" || Array.isArray(changes)) return invalidArgument("changes must be an object");
	const known = new Set(allRoles(state).map((r) => r.id));
	const next = { ...(await grants(rid, state)) };
	for (const [roleId, change] of Object.entries(changes as Record<string, unknown>)) {
		if (!known.has(roleId)) return invalidArgument(`unknown role ${roleId}`);
		const { principalsToAdd, principalsToRemove } = (change ?? {}) as Record<string, unknown>;
		const add = (Array.isArray(principalsToAdd) ? principalsToAdd : []).map(asPrincipal);
		const remove = (Array.isArray(principalsToRemove) ? principalsToRemove : []).map(asPrincipal);
		if (add.some((p) => !p) || remove.some((p) => !p)) return invalidArgument("invalid principal");
		const removed = new Set((remove as Principal[]).map(principalKey));
		const kept = (next[roleId] ?? []).filter((p) => !removed.has(principalKey(p)));
		const keys = new Set(kept.map(principalKey));
		for (const p of add as Principal[]) {
			if (keys.has(principalKey(p))) continue;
			keys.add(principalKey(p));
			kept.push(p);
		}
		next[roleId] = kept;
	}
	state.grants = next;
	await save(rid, state);
	return undefined;
};

export const restoreEnrollmentAdministrator = (rid: string, principal: unknown) =>
	edit(rid, (state) => applyChanges(rid, state, {
		"enrollment:administrator": { principalsToAdd: [principal] },
	}));

const applyRoleChanges = async (rid: string, state: Persisted, changes: unknown) => {
	if (!Array.isArray(changes)) return invalidArgument("changes must be a list");
	const updated: Record<string, Role> = {};
	const deleted = new Set<string>();
	for (const entry of changes) {
		const { roleId, change } = (entry ?? {}) as { roleId?: unknown; change?: Record<string, unknown> };
		if (typeof roleId !== "string" || !change) return invalidArgument("invalid role change");
		const role = state.customRoles[roleId];
		if (!role) return invalidArgument(`unknown custom role ${roleId}`);
		const value = (change[change.type as string] ?? {}) as Record<string, unknown>;
		if (change.type === "deleteRole") {
			delete state.customRoles[roleId];
			delete updated[roleId];
			deleted.add(roleId);
			continue;
		}
		if (change.type === "updateName" && typeof value.name === "string") role.displayName = value.name;
		if (change.type === "updateDescription" && typeof value.description === "string")
			role.description = value.description;
		if (change.type === "enableWorkflow" && typeof value.id === "string" && !role.trackedWorkflows.includes(value.id))
			role.trackedWorkflows = [...role.trackedWorkflows, value.id];
		if (change.type === "disableWorkflow" && typeof value.id === "string")
			role.trackedWorkflows = role.trackedWorkflows.filter((id) => id !== value.id);
		role.changeSequenceNum += 1;
		updated[roleId] = role;
	}
	if (deleted.size && state.grants)
		for (const id of deleted) delete state.grants[id];
	await save(rid, state);
	return json({ updatedRoles: updated });
};

const svc: Service = {
	name: "enrollment-permissions",
	prefix,
	handle: async ({ path, method, body }) => {
		const match = path.slice(prefix.length).match(/^\/([^/]+)\/(role-grants|role-grants-v2|roles|custom-roles)$/);
		if (!match) return undefined;
		const [, encodedRid, resource] = match;
		const rid = decodeURIComponent(encodedRid);
		if (!(await enrollmentExists(rid))) return notFound();
		const isAdmin = currentUser().isAdmin;
		if (method === "GET" && resource === "role-grants-v2") return json({ roleGrants: await grants(rid, await load(rid)) });
		if (method === "GET" && resource === "role-grants") return json({ roleGrants: v1Grants(await grants(rid, await load(rid))) });
		if (method === "GET" && resource === "roles") return json({ roles: allRoles(await load(rid)) });
		if (!isAdmin) return permissionDenied();
		if (method === "PUT" && (resource === "role-grants-v2" || resource === "role-grants")) {
			const raw = (await body()) as { changes?: unknown };
			const error = await edit(rid, (state) => applyChanges(rid, state, raw?.changes));
			return error ?? new Response(null, { status: 204 });
		}
		if (method === "POST" && resource === "custom-roles") {
			const raw = (await body()) as { displayName?: unknown; description?: unknown };
			const displayName = typeof raw?.displayName === "string" ? raw.displayName.trim() : "";
			if (!displayName) return invalidArgument("displayName is required");
			return edit(rid, async (state) => {
			if (allRoles(state).some((r) => r.displayName === displayName)) return invalidArgument("duplicate role name");
			const role: Role = {
				id: `enrollment-custom:${crypto.randomUUID()}`,
				displayName,
				description: typeof raw.description === "string" ? raw.description : "",
				inheritsFrom: [],
				trackedWorkflows: [],
				changeSequenceNum: 0,
				isDefault: false,
			};
			state.customRoles[role.id] = role;
			await save(rid, state);
			return json({ createdRole: role });
			});
		}
		if (method === "PUT" && resource === "custom-roles") {
			const raw = (await body()) as { changes?: unknown };
			return edit(rid, (state) => applyRoleChanges(rid, state, raw?.changes));
		}
		return undefined;
	},
};

export default svc;
