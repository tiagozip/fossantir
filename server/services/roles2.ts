import { kvGet, kvSet } from "../db";
import { currentUser } from "../lib/current-user";
import { resolvePrincipal, resolveRoles } from "../lib/authz";
import { org } from "../lib/store";
import { json, type Service } from "../router";
import {
	defaultOrganizationRoleSet,
	organizationRoles,
	organizationRolesMap,
	workflowsById,
} from "./_org-roles";

const prefix = "/multipass/api/roles/v2";

export const compassBuiltInRoles = [
	{
		id: "compass:manage",
		name: "Owner",
		displayName: "Owner",
		description: "Can edit files and has full control over their security.",
		operations: [
			"compass:read-resource",
			"compass:write-resource",
			"compass:share-resource",
			"compass:change-resource-permission",
			"compass:delete",
		],
		includes: [] as string[],
		trackedWorkflows: [] as string[],
		canAssigns: [
			"compass:manage",
			"compass:edit",
			"compass:view",
			"compass:discover",
		],
		isDeleted: false,
		deleted: false,
		changeSequenceNum: 0,
		template: { type: "tracking", tracking: { templateId: "compass:manage" } },
	},
	{
		id: "compass:edit",
		name: "Editor",
		displayName: "Editor",
		description: "Can view and edit files.",
		operations: ["compass:read-resource", "compass:write-resource"],
		includes: [] as string[],
		trackedWorkflows: [] as string[],
		canAssigns: [] as string[],
		isDeleted: false,
		deleted: false,
		changeSequenceNum: 0,
		template: { type: "tracking", tracking: { templateId: "compass:edit" } },
	},
	{
		id: "compass:view",
		name: "Viewer",
		displayName: "Viewer",
		description: "Can view files.",
		operations: ["compass:read-resource"],
		includes: [] as string[],
		trackedWorkflows: [] as string[],
		canAssigns: [] as string[],
		isDeleted: false,
		deleted: false,
		changeSequenceNum: 0,
		template: { type: "tracking", tracking: { templateId: "compass:view" } },
	},
	{
		id: "compass:discover",
		name: "Discoverer",
		displayName: "Discoverer",
		description: "Can see that a resource exists but cannot open it.",
		operations: ["compass:discover"],
		includes: [] as string[],
		trackedWorkflows: [] as string[],
		canAssigns: [] as string[],
		isDeleted: false,
		deleted: false,
		changeSequenceNum: 0,
		template: { type: "tracking", tracking: { templateId: "compass:discover" } },
	},
];

const role = organizationRoles[0];
const roleSet = defaultOrganizationRoleSet;

type Role = (typeof organizationRoles)[number] & { template?: unknown; name?: string; deleted?: boolean };
type StoredRoleSet = {
	id: string;
	displayName: string;
	description: string;
	context: string;
	organizationRid?: string;
	roleIds: string[];
	isDeleted: boolean;
};
type Activity = { userId: string; time: string; activity: Record<string, unknown>; roleSetIds: string[]; roleIds: string[]; templateIds: string[]; category: "roles" | "templates" | "users" };
type State = { roleSets: Record<string, StoredRoleSet>; roles: Record<string, Role>; order: string[]; activities?: Activity[] }; 
type Change = { roleId: string; change: { type: string } & Record<string, { id?: string; name?: string; description?: string }> };

const NS = "multipass-roles";
const contexts = new Set([
	"ORGANIZATION",
	"ENROLLMENT",
	"PROJECT",
	"ONTOLOGY",
	"MARKETPLACE_INSTALLATION",
	"OAUTH2_CLIENT",
]);

const load = async (): Promise<State> =>
	(await kvGet<State>(NS, "state")) ?? { roleSets: {}, roles: {}, order: [] };
const save = (state: State) => kvSet(NS, "state", state);

const error = (status: number, errorCode: string, errorName: string, parameters: Record<string, unknown> = {}) =>
	json({ errorCode, errorName, errorInstanceId: crypto.randomUUID(), parameters }, { status });
const denied = () => error(403, "PERMISSION_DENIED", "Default:PermissionDenied");
const missingRoleSet = (id: unknown) => error(404, "NOT_FOUND", "Default:NotFound", { roleSetId: id });
const missingRole = (id: unknown) => error(404, "NOT_FOUND", "Default:NotFound", { roleId: id });

const view = (state: State, set: StoredRoleSet) => ({
	id: set.id,
	displayName: set.displayName,
	description: set.description,
	context: set.context,
	organizationRid: set.organizationRid,
	roles: Object.fromEntries(set.roleIds.flatMap((id) => (state.roles[id] ? [[id, state.roles[id]]] : []))),
	isDefaultRoleSet: false,
	canEditRoles: true,
	isDeleted: set.isDeleted,
});

const withTemplates = <T extends { roles: Record<string, object> }>(set: T): T => ({
	...set,
	roles: Object.fromEntries(
		Object.entries(set.roles).map(([id, item]) => [
			id,
			"template" in item ? item : { ...item, template: { type: "none", none: {} } },
		]),
	),
});

const allRoleSets = (state: State) => [
	withTemplates(roleSet),
	...Object.values(state.roleSets)
		.filter((set) => !set.isDeleted)
		.map((set) => withTemplates(view(state, set))),
];

const allRoles = (state: State, includeDeleted: boolean) => {
	const custom = Object.values(state.roles).filter((r) => includeDeleted || !r.isDeleted);
	const builtIn = [...organizationRoles, ...compassBuiltInRoles];
	return {
		roles: Object.fromEntries([...builtIn, ...custom].map((r) => [r.id, r])),
		defaultOrder: [
			...organizationRoles.map((r) => r.id),
			...compassBuiltInRoles.map((r) => r.id),
			...state.order.filter((id) => custom.some((r) => r.id === id)),
		],
	};
};

export const isKnownCustomOrBuiltInRole = async (roleId: string): Promise<boolean> => {
	if (roleId in organizationRolesMap) return true;
	const state = await load();
	return Boolean(state.roles[roleId] && !state.roles[roleId].isDeleted);
};

export const allRoleSetsForContexts = async (wanted?: string[], context?: string) => {
	const sets = allRoleSets(await load()).filter(
		(set) =>
			(!context || context === set.context) &&
			(!wanted?.length || wanted.includes(set.context)),
	);
	return Object.fromEntries(sets.map((set) => [set.id, set]));
};

const newRole = (name: string, description: string | undefined, template: unknown): Role => ({
	id: crypto.randomUUID(),
	displayName: name,
	description: description ?? "",
	operations: [],
	includes: [],
	trackedWorkflows: [],
	canAssigns: [],
	isDeleted: false,
	changeSequenceNum: 0,
	template: template ?? { type: "none", none: {} },
});

const toggle = (list: string[], id: string | undefined, on: boolean) => {
	if (!id) return list;
	const rest = list.filter((x) => x !== id);
	return on ? [...rest, id] : rest;
};

const applyChange = (target: Role, { change }: Change): Role => {
	const payload = change[change.type] ?? {};
	const updated = { ...target, changeSequenceNum: target.changeSequenceNum + 1 };
	if (change.type === "updateName") return { ...updated, displayName: payload.name ?? target.displayName };
	if (change.type === "updateDescription") return { ...updated, description: payload.description ?? "" };
	if (change.type === "addCanAssign") return { ...updated, canAssigns: toggle(target.canAssigns, payload.id, true) };
	if (change.type === "removeCanAssign") return { ...updated, canAssigns: toggle(target.canAssigns, payload.id, false) };
	if (change.type === "enableOperation") return { ...updated, operations: toggle(target.operations, payload.id, true) };
	if (change.type === "disableOperation") return { ...updated, operations: toggle(target.operations, payload.id, false) };
	if (change.type === "enableWorkflowUpdates" || change.type === "enableWorkflow")
		return { ...updated, trackedWorkflows: toggle(target.trackedWorkflows, payload.id, true) };
	if (change.type === "disableWorkflowUpdates" || change.type === "disableWorkflow")
		return { ...updated, trackedWorkflows: toggle(target.trackedWorkflows, payload.id, false) };
	if (change.type === "deleteRole") return { ...updated, isDeleted: true };
	return updated;
};

const activityType = (type: string) => (type === "deleteRole" ? "delete" : type);

const activityPayload = (type: string, payload: { id?: string; name?: string; description?: string }) => {
	if (type === "enableOperation" || type === "disableOperation") return { operation: payload.id };
	if (type === "enableWorkflowUpdates" || type === "disableWorkflowUpdates") return { workflowId: payload.id };
	if (type === "addCanAssign" || type === "removeCanAssign") return { roleId: payload.id };
	return payload;
};

const preview = (changes: Change[]) => ({
	userId: currentUser().id,
	time: new Date().toISOString(),
	activity: {
		type: "updateRoles",
		updateRoles: {
			updates: changes.map(({ roleId, change }) => ({
				roleId,
				affectedRoles: [],
				activity: {
					type: activityType(change.type),
					[activityType(change.type)]: activityPayload(change.type, change[change.type] ?? {}),
				},
			})),
		},
	},
});

const recordActivity = (state: State, roleSetIds: string[], roleIds: string[], activity: Record<string, unknown>) => {
	const templateIds = roleIds.flatMap((id) => {
		const template = state.roles[id]?.template as { tracking?: { templateId?: string } } | undefined;
		return template?.tracking?.templateId ? [template.tracking.templateId] : [];
	});
	state.activities ??= [];
	state.activities.push({ userId: currentUser().id, time: new Date().toISOString(), activity, roleSetIds, roleIds, templateIds, category: "roles" });
};

const mutate = async (rest: string, request: Record<string, unknown>) => {
	const state = await load();
	if (rest === "/roleSets/create") {
		const context = typeof request.context === "string" ? request.context : "PROJECT";
		if (!contexts.has(context)) return error(400, "INVALID_ARGUMENT", "Default:InvalidArgument", { context });
		const name = typeof request.name === "string" ? request.name.trim() : "";
		if (!name) return error(400, "INVALID_ARGUMENT", "Default:InvalidArgument");
		const source = request.copyRolesFrom ? allRoleSets(state).find((entry) => entry.id === request.copyRolesFrom) : undefined;
		if (request.copyRolesFrom && !source) return missingRoleSet(request.copyRolesFrom);
		const copies = (Object.values(source?.roles ?? {}) as Role[])
			.filter((item) => !item.isDeleted)
			.map((item) => ({ ...item, id: crypto.randomUUID(), changeSequenceNum: 0 }));
		const set: StoredRoleSet = {
			id: crypto.randomUUID(),
			displayName: name,
			description: typeof request.description === "string" ? request.description : "",
			context,
			organizationRid: typeof request.organizationRid === "string" ? request.organizationRid : undefined,
			roleIds: copies.map((r) => r.id),
			isDeleted: false,
		};
		for (const copy of copies) state.roles[copy.id] = copy;
		state.order.push(...set.roleIds);
		state.roleSets[set.id] = set;
		recordActivity(state, [set.id], set.roleIds, { type: "createRoleSet", createRoleSet: { roleSetId: set.id } });
		await save(state);
		return json({ roleSet: view(state, set) });
	}
	if (rest === "/roleSet/edit" || rest === "/roleSet/delete" || rest === "/roleSet/undelete") {
		const set = state.roleSets[request.id as string];
		if (!set) return missingRoleSet(request.id);
		if (rest === "/roleSet/edit") {
			if (typeof request.name === "string" && request.name.trim()) set.displayName = request.name.trim();
			if (typeof request.description === "string") set.description = request.description;
		}
		if (rest !== "/roleSet/edit") set.isDeleted = rest === "/roleSet/delete";
		recordActivity(state, [set.id], set.roleIds, { type: "updateRoleSet", updateRoleSet: { roleSetId: set.id, name: set.displayName } });
		await save(state);
		return json({ roleSet: view(state, set) });
	}
	if (rest === "/create") {
		let set = state.roleSets[request.roleSetId as string];
		if (!set && request.roleSetId === "organization") {
			const existing = Object.values(state.roleSets).find(
				(s) => s.context === "ORGANIZATION" && s.organizationRid === org.rid && !s.isDeleted,
			);
			if (existing) {
				set = existing;
			} else {
				set = {
					id: crypto.randomUUID(),
					displayName: "Custom organization roles",
					description: "Custom organization roles",
					context: "ORGANIZATION",
					organizationRid: org.rid,
					roleIds: [],
					isDeleted: false,
				};
				state.roleSets[set.id] = set;
			}
		}
		if (!set || set.isDeleted) return missingRoleSet(request.roleSetId);
		const name = typeof request.name === "string" ? request.name.trim() : "";
		if (!name) return error(400, "INVALID_ARGUMENT", "Default:InvalidArgument");
		const created = newRole(name, request.description as string | undefined, request.template);
		state.roles[created.id] = created;
		state.order.push(created.id);
		set.roleIds.push(created.id);
		recordActivity(state, [set.id], [created.id], { type: "createRole", createRole: { roleId: created.id, name: created.displayName } });
		await save(state);
		return json({ createdRole: created });
	}
	if (rest === "/edit/ordered" || rest === "/edit") {
		const changes = (Array.isArray(request.changes) ? request.changes : []) as Change[];
		const unknown = changes.find((c) => !state.roles[c.roleId]);
		if (unknown) return missingRole(unknown.roleId);
		for (const change of changes) state.roles[change.roleId] = applyChange(state.roles[change.roleId], change);
		const roleIds = changes.map((change) => change.roleId);
		const roleSetIds = Object.values(state.roleSets).filter((set) => set.roleIds.some((id) => roleIds.includes(id))).map((set) => set.id);
		if (changes.length) recordActivity(state, roleSetIds, roleIds, preview(changes).activity);
		await save(state);
		return json({ updatedRoles: Object.fromEntries(roleIds.map((id) => [id, state.roles[id]])) });
	}
	return undefined;
};

const projectOperations = [
	["compass:discover", "Discover resources", "See that a resource exists."],
	["compass:read-resource", "View resources", "Open and read resources."],
	["compass:write-resource", "Edit resources", "Create and modify resources."],
	["compass:share-resource", "Share resources", "Grant roles on resources to others."],
	["compass:change-resource-permission", "Change permissions", "Change the permissions of resources."],
	["compass:delete", "Delete resources", "Move resources to the trash."],
].map(([id, name, description]) => ({ id, name, description }));

const projectWorkflows = [
	["compass-view-workflow", "View project resources", ["compass:discover", "compass:read-resource"]],
	["compass-edit-workflow", "Edit project resources", ["compass:write-resource", "compass:delete"]],
	["compass-share-workflow", "Share project resources", ["compass:share-resource", "compass:change-resource-permission"]],
].map(([id, name, operations]) => ({
	id,
	name,
	contexts: ["PROJECT"],
	operations,
	conjunctiveOperations: operations,
	disjunctiveOperations: [] as string[],
	isDiscoverable: true,
	isEntitled: true,
	enablementStatus: { type: "enabled", enabled: {} },
}));

const configuration = () => {
	const workflows = { ...workflowsById(), ...Object.fromEntries(projectWorkflows.map((w) => [w.id, w])) };
	const organizationOperations = Object.values(workflowsById()).flatMap((w) => w.operations);
	const operations = Object.fromEntries([
		...organizationOperations.map((id) => [id, { id, name: id, description: "" }]),
		...projectOperations.map((op) => [op.id, op]),
	]);
	const categories = {
		project: { id: "project", name: "Project", workflows: projectWorkflows.map((w) => w.id) },
		organization: { id: "organization", name: "Organization", workflows: Object.keys(workflowsById()) },
	};
	return { workflows, operations, categories, categoryOrder: Object.keys(categories), templateRoles: {} };
};

const rolesByResource = async (resourceRids: string[]) => {
	const [state, principal] = await Promise.all([load(), resolvePrincipal(currentUser().id)]);
	const entries = resourceRids.map((rid) => {
		const roles = principal.disabled ? [] : [...new Set([...(principal.roles ?? []), ...resolveRoles(rid, principal).roles])];
		return [rid, roles.filter((id) => !state.roles[id]?.isDeleted)] as const;
	});
	return {
		rolesByResourceRid: Object.fromEntries(entries),
		resourceRoles: Object.fromEntries(entries.map(([rid, roleIds]) => [rid, { principalId: principal.id, principalType: "USER", roleIds }])),
	};
};

const arrayOfStrings = (value: unknown) => {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === "string");
	if (!value || typeof value !== "object") return [];
	const record = value as Record<string, unknown>;
	return arrayOfStrings(
		record.resourceRids ?? record.rids ?? record.resources ?? record.values,
	);
};

const svc: Service = {
	name: "roles2",
	prefix,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(prefix.length);
		if (rest === "/config" && method === "GET") {
			const state = await load();
			return json({ ...configuration(), customRoles: allRoles(state, false).roles });
		}
		if (rest === "/all" && method === "GET") return json(allRoles(await load(), false));
		if (rest === "/all-including-deleted" && method === "GET") return json(allRoles(await load(), true));
		if (rest === "/allRoleSets" && method === "PUT") {
			const request = await body();
			const wanted = request.contexts as string[] | undefined;
			const sets = allRoleSets(await load()).filter(
				(set) =>
					(!request.context || request.context === set.context) && (!wanted?.length || wanted.includes(set.context)),
			);
			return json({ roleSets: Object.fromEntries(sets.map((set) => [set.id, set])) });
		}
		if (rest === "/roleSets" && method === "PUT") {
			const request = await body();
			const ids = arrayOfStrings(request.roleSetIds ?? request.ids ?? request);
			const sets = allRoleSets(await load()).filter((set) => ids.length === 0 || ids.includes(set.id));
			return json({ roleSets: Object.fromEntries(sets.map((set) => [set.id, set])) });
		}
		if (rest === "/roles/roleSets" && method === "PUT") {
			const request = await body();
			const roleIds = arrayOfStrings(request.roleIds ?? request.ids ?? request);
			const sets = allRoleSets(await load());
			const owners = (id: string) => sets.filter((set) => id in set.roles).map((set) => set.id);
			const ids = roleIds.length ? roleIds : [role.id];
			const used = new Set(ids.flatMap(owners));
			return json({
				roleSetsByRoleId: Object.fromEntries(ids.map((id) => [id, owners(id)])),
				roleSets: Object.fromEntries(sets.filter((set) => used.has(set.id)).map((set) => [set.id, set])),
			});
		}
		if ((rest === "/edit/preview/ordered" || rest === "/edit/preview") && method === "POST") {
			const request = await body();
			const changes = (Array.isArray(request?.changes) ? request.changes : []) as Change[];
			const state = await load();
			const unknown = changes.find((change) => !state.roles[change.roleId]);
			if (unknown) return missingRole(unknown.roleId);
			const proposed = new Map<string, Role>();
			for (const change of changes) proposed.set(change.roleId, applyChange(proposed.get(change.roleId) ?? state.roles[change.roleId], change));
			return json({ ...preview(changes), resultingRoles: Object.fromEntries(proposed) });
		}
		if (
			method === "POST" &&
			["/roleSets/create", "/roleSet/edit", "/roleSet/delete", "/roleSet/undelete", "/create", "/edit/ordered", "/edit"].includes(rest)
		) {
			if (!currentUser().isAdmin) return denied();
			return mutate(rest, (await body()) ?? {});
		}
		if (rest === "/resources" && method === "POST") {
			const request = await body();
			return json(await rolesByResource(arrayOfStrings(request)));
		}
		return undefined;
	},
};

export const rolesActivity: Service = {
	name: "roles-activity",
	prefix: "/multipass/api/roles/activity",
	async handle({ path, method, body }) {
		if (method !== "POST") return undefined;
		const rest = path.slice(this.prefix.length);
		const match = rest.match(/^\/recent(?:\/(roles|rolesets|templates)\/([^/]+)(?:\/(users|templates))?|\/(template|users))?$/);
		if (!match) return undefined;
		const request = await body();
		const pageSize = Math.max(1, Math.min(100, Number(request?.pageSize) || 50));
		const offset = Math.max(0, Number(request?.pageToken) || 0);
		const state = await load();
		const id = match[2] ? decodeURIComponent(match[2]) : undefined;
		const category = match[3] ?? match[4];
		const filtered = (state.activities ?? []).slice().reverse().filter((event) => {
			if ((category === "template" || category === "templates") && !event.templateIds.length) return false;
			if (category === "users" && !event.roleIds.length && !event.roleSetIds.length) return false;
			if (match[1] === "roles" && !event.roleIds.includes(id ?? "")) return false;
			if (match[1] === "rolesets" && !event.roleSetIds.includes(id ?? "")) return false;
			if (match[1] === "templates" && !event.templateIds.includes(id ?? "")) return false;
			return true;
		});
		return json({ activities: filtered.slice(offset, offset + pageSize).map(({ userId, time, activity }) => ({ userId, time, activity })), nextPageToken: offset + pageSize < filtered.length ? String(offset + pageSize) : null });
	},
};

export default svc;
