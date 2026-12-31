import { kvGet, kvSet, pg, transaction } from "../db";
import { assertAccess } from "../lib/access";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { type RoleGrant, saveState, state as compassState } from "../lib/compass-state";
import { byRid } from "../lib/store";
import { json, type Service } from "../router";

const prefix = "/ai-fde/api/namespace-roles/v1";

type NamespaceRole = {
	id: string;
	displayName: string;
	description: string;
	inheritsFrom: string[];
	trackedWorkflows: string[];
	changeSequenceNum: number;
	roleSetId: string;
};

type State = Record<string, Record<string, NamespaceRole>>;
const key = "state";
const load = async () => (await kvGet<State>("namespace-roles", key)) ?? {};
const save = (state: State) => kvSet("namespace-roles", key, state);
const namespace = (rid: string) => {
	const resource = byRid(rid);
	return resource?.type === "compass-folder" ? resource : undefined;
};
const workflowIds = (role: NamespaceRole, patches: unknown) => {
	const next = new Set(role.trackedWorkflows);
	for (const raw of Array.isArray(patches) ? patches : []) {
		const patch = raw as { workflowId?: unknown; patchOperation?: unknown };
		if (typeof patch.workflowId !== "string") continue;
		if (patch.patchOperation === "REMOVE") next.delete(patch.workflowId);
		else next.add(patch.workflowId);
	}
	return [...next];
};
const grants = (rid: string) => compassState.roleGrants[rid] ?? [];
const grantsByRole = (rid: string) => {
	const result: Record<string, RoleGrant["principal"][]> = {};
	for (const grant of grants(rid)) {
		result[grant.role] ??= [];
		result[grant.role].push(grant.principal);
	}
	return result;
};
const normalizeGrant = (value: unknown): RoleGrant | undefined => {
	const grant = value as Partial<RoleGrant>;
	if (typeof grant?.role !== "string" || !grant.principal || !["USER", "GROUP", "EVERYONE"].includes(grant.principal.type)) return undefined;
	return { role: grant.role, principal: { type: grant.principal.type, id: grant.principal.type === "EVERYONE" ? "" : String(grant.principal.id ?? "") } };
};

export const namespaceRoles: Service = {
	name: "namespace-roles",
	prefix,
	handle: async ({ path, method, body }) => transaction(async () => {
		const rest = path.slice(prefix.length);
		const match = rest.match(/^\/(role|roles|roles\/delete|roles\/roleGrants)\/([^/]+)$/);
		if (!match) return undefined;
		const operation = match[1];
		const namespaceRid = decodeURIComponent(match[2]);
		if (!namespace(namespaceRid)) return resourceNotFound("Compass:NotFound", { rid: namespaceRid });
		if (method === "POST") {
			await assertAccess(namespaceRid, "compass:change-resource-permission");
			await pg`select pg_advisory_xact_lock(hashtext('namespace-roles/state'))`;
		}
		const state = await load();
		const roles = state[namespaceRid] ?? {};
		if (operation === "roles" && method === "GET") return json({ roles });
		if (operation === "roles/roleGrants" && method === "GET") return json({ roleGrants: grantsByRole(namespaceRid) });
		const input = (await body()) ?? {};
		if (operation === "role" && method === "POST") {
			const name = typeof input.name === "string" ? input.name.trim() : "";
			if (!name) return invalidArgument();
			const id = `ri.compass.main.role.${crypto.randomUUID()}`;
			const role: NamespaceRole = { id, displayName: name, description: typeof input.description === "string" ? input.description : "", inheritsFrom: Array.isArray(input.inheritsFrom) ? input.inheritsFrom : [], trackedWorkflows: [], changeSequenceNum: 0, roleSetId: `namespace-custom:${namespaceRid}` };
			state[namespaceRid] = { ...roles, [id]: role };
			await save(state);
			return json({ role });
		}
		if (operation === "roles" && method === "POST") {
			const updatedRoles: Record<string, NamespaceRole> = {};
			for (const [id, raw] of Object.entries(input.updates ?? {})) {
				const existing = roles[id];
				if (!existing) continue;
				const update = raw as Record<string, unknown>;
				const updated = { ...existing, ...(typeof update.name === "string" ? { displayName: update.name } : {}), ...(typeof update.description === "string" ? { description: update.description } : {}), trackedWorkflows: workflowIds(existing, update.workflowPatches), changeSequenceNum: existing.changeSequenceNum + 1 };
				roles[id] = updated;
				updatedRoles[id] = updated;
			}
			state[namespaceRid] = roles;
			await save(state);
			return json({ updatedRoles });
		}
		if (operation === "roles/delete" && method === "POST") {
			const deletedRoleIds: string[] = [];
			for (const id of Array.isArray(input.roleIds) ? input.roleIds : []) {
				if (typeof id !== "string" || !roles[id]) continue;
				delete roles[id];
				deletedRoleIds.push(id);
			}
			state[namespaceRid] = roles;
			compassState.roleGrants[namespaceRid] = grants(namespaceRid).filter((grant) => !deletedRoleIds.includes(grant.role));
			await Promise.all([save(state), saveState()]);
			return json({ deletedRoleIds });
		}
		if (operation === "roles/roleGrants" && method === "POST") {
			const current = [...grants(namespaceRid)];
			for (const raw of Array.isArray(input.roleGrantPatches) ? input.roleGrantPatches : []) {
				const patch = raw as { roleGrant?: unknown; patchOperation?: unknown };
				const grant = normalizeGrant(patch.roleGrant);
				if (!grant) continue;
				const same = (item: RoleGrant) => item.role === grant.role && item.principal.type === grant.principal.type && item.principal.id === grant.principal.id;
				const index = current.findIndex(same);
				if (patch.patchOperation === "REMOVE") {
					if (index >= 0) current.splice(index, 1);
				} else if (index < 0) current.push(grant);
			}
			compassState.roleGrants[namespaceRid] = current;
			await saveState();
			return json({ roleGrants: current });
		}
		return undefined;
	}),
};
