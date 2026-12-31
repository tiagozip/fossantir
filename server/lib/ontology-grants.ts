import { AccessDeniedError } from "./access";
import { userSnapshot } from "./accounts";
import {
	can,
	enforcing,
	EVERYONE_ID,
	operationsForRole,
	refreshCustomRoles,
	resolvePrincipal,
} from "./authz";
import { type RoleGrant, state } from "./compass-state";
import { currentUser } from "./current-user";

type Json = Record<string, any>;

export const mainOntologyRid = "ri.ontology.main.ontology.fossantir";
export const CHANGE_ROLES = "compass:change-resource-permission";

export class OntologyGrantError extends Error {}

export const grantFrom = (value: Json): RoleGrant | undefined => {
	const principal = value?.principal;
	const type = String(principal?.type ?? "").toUpperCase();
	const kind = type.toLowerCase();
	const id =
		principal?.[kind]?.[kind] ?? principal?.[kind] ?? principal?.id;
	if (
		typeof value?.role !== "string" ||
		!value.role.trim() ||
		!["USER", "GROUP", "EVERYONE"].includes(type)
	)
		return;
	if (type !== "EVERYONE" && typeof id !== "string") return;
	return {
		role: value.role,
		principal: {
			type: type as RoleGrant["principal"]["type"],
			id: type === "EVERYONE" ? "" : id,
		},
	};
};

export const grantKey = (grant: RoleGrant) =>
	`${grant.role}:${grant.principal.type}:${grant.principal.id}`;

export const canManageWith = (role: string) =>
	operationsForRole(role).includes(CHANGE_ROLES);

const isEveryone = ({ principal }: RoleGrant) =>
	principal.type === "EVERYONE" || principal.id === EVERYONE_ID;

const everyoneCanRead = (grants: RoleGrant[]) =>
	grants.some((grant) => isEveryone(grant) && operationsForRole(grant.role).includes("ontology:view"));

const hasOwner = async (grants: RoleGrant[]) => {
	for (const grant of grants) {
		if (isEveryone(grant) || !canManageWith(grant.role)) continue;
		const { type, id } = grant.principal;
		if (type === "USER" && !(await resolvePrincipal(id)).disabled) return true;
		if (type === "GROUP" && userSnapshot.some((user) => user.status === "active" && user.groups.includes(id))) return true;
	}
	return false;
};

export const startingGrants = (rid: string): RoleGrant[] => {
	const existing = state.roleGrants[rid];
	if (existing?.length) return existing;
	const owner: RoleGrant = { role: "compass:manage", principal: { type: "USER", id: currentUser().id } };
	if (rid !== mainOntologyRid && enforcing()) return [owner];
	return [owner, { role: "compass:view", principal: { type: "EVERYONE", id: "" } }];
};

export const isOntology = (rid: string) => rid.startsWith("ri.ontology.main.ontology.");

export const patchedOntologyGrants = async (rid: string, patches: unknown, pending?: RoleGrant[]): Promise<RoleGrant[]> => {
	if (!Array.isArray(patches)) throw new OntologyGrantError("roleGrantPatches must be a list");
	if (!(await can(currentUser().id, rid, CHANGE_ROLES, true)))
		throw new AccessDeniedError({ allowed: false, resource: rid, operation: CHANGE_ROLES, reason: "role" });
	await refreshCustomRoles();
	const before = pending ?? startingGrants(rid);
	let grants = [...before];
	for (const patch of patches) {
		const grant = grantFrom(patch?.roleGrant);
		if (!grant || !["ADD", "REMOVE"].includes(patch.patchOperation))
			throw new OntologyGrantError("each role grant patch needs a role, a principal and an ADD or REMOVE operation");
		grants = grants.filter((existing) => grantKey(existing) !== grantKey(grant));
		if (patch.patchOperation === "ADD") grants.push(grant);
	}
	if (!(await hasOwner(grants))) throw new OntologyGrantError("an ontology must keep at least one owner");
	if (rid === mainOntologyRid && everyoneCanRead(before) && !everyoneCanRead(grants))
		throw new OntologyGrantError("everyone must keep read access to the default ontology");
	return grants;
};
