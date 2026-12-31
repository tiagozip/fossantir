import { kvGet } from "../db";
import {
	listUsers,
	ORGANIZATION_ADMIN_ROLE_ID,
	operationsForOrganizationRoles,
	userSnapshot,
} from "./accounts";
import { type RoleGrant, state } from "./compass-state";
import { currentUser, LEGACY_USER_ID } from "./current-user";
import { byRid, principals, type Resource } from "./store";

export const EVERYONE_ID = "cddb1cdc-0eff-4dda-a2ff-80c7b405ac00";
const ROOT_RID = "ri.compass.main.folder.root";
const ROOT_ALIAS_RID = "ri.compass.main.folder.0";
const COLLECTION_ROOT_RID = "ri.compass.main.collection-root.0";

export const allOperations = [
	"compass-namespace:promote-resource",
	"compass-namespace:resource-curator",
	"compass:tags:change-resource-tags",
	"compass:tags:change-project-resource-tags",
	"compass:tags:change-non-project-resource-tags",
	"compass:tags:use-tag",
	"compass:tags:edit-tag",
	"compass:tags:edit-category",
	"compass:tags:delete-tag",
	"compass:tags:delete-category",
	"compass:tags:create-tag",
	"compass:tags:create-category",
	"compass:collections:create-collection",
	"compass:collections:remove-resources",
	"compass:collections:edit-settings",
	"compass:collections:delete",
	"compass:collections:add-resources",
	"compass:view",
	"compass:discover",
	"compass:read-resource",
	"compass:write-resource",
	"compass:edit",
	"compass:edit-project",
	"compass:delete",
	"compass:delete-project",
	"compass:delete-permanently",
	"compass:manage",
	"compass:share",
	"compass:share-resource",
	"compass:share-link",
	"compass:change-resource-permission",
	"compass:move-resource",
	"compass:move-within-project",
	"compass:move-between-projects",
	"compass:create-project",
	"compass:create-project-group",
	"compass:create-autosave",
	"compass:open-resource-links",
	"compass:view-hidden-resource",
	"compass:view-long-description",
	"compass:view-project-imports",
	"compass:import-resource-from",
	"compass:import-resource-to",
	"compass:remove-imports",
	"compass:promote-resource",
	"compass:deprecate-resource",
	"compass:assume-markings",
	"compass:apply-markings",
	"foundry-sync:read-sync",
	"foundry-sync:modify-sync",
	"foundry-sync:create-sync",
	"foundry-sync:add-sync",
	"foundry-sync:delete-sync",
	"foundry-sync:abort-sync-job",
	"salt:blobster:create",
	"foundry:read-data",
	"foundry:write-data",
	"foundry:write-metadata",
	"foundry:write-files",
	"foundry:write-job-spec",
	"foundry:mutate-branch",
	"foundry:mutate-transaction",
	"foundry-data-proxy:get-files",
	"foundry-sql-server:read",
	"foundry-sql-server:query",
	"foundry-sql-server:frontend-download",
	"foundry-sync:run-sync",
	"stemma:create-repository",
	"stemma:read-repository",
	"stemma:edit-settings",
	"stemma:edit-dataset-display-mode",
	"stemma:create-ref",
	"stemma:mutate-ref",
	"stemma:delete-ref",
	"stemma:read-fallback-branches",
	"stemma:mutate-fallback-branches",
	"stemma:mutate-default-branch",
	"stemma:mutate-required-checks",
	"stemma:read-webhook",
	"stemma:create-webhook",
	"stemma:mutate-webhook",
	"stemma:delete-webhook",
	"build2:manage-job-spec",
	"build2:put-job-spec-with-output",
	"build2:run-build-using-output",
	"build2:rollback-output",
	"jemma:read-job",
	"jemma:rebuild-job",
	"comments:read-comment",
	"comments:write-comment",
	"comments:edit-comment",
	"comments:delete-comment",
	"comments:delete-comment-other-users",
	"comments:write-comment-other-users",
	"checkpoints:frontend-export",
	"mio:read-media-set",
	"mio:write-media-set",
	"mio:manage-media-set",
	"mio:create-media-set",
	"mio:download-media-set",
	"mio:delete-media-items",
	"vortex:can-create",
	"object-sentinel:edit-logic",
	"object-sentinel:edit-metadata",
];

const viewOperations = [
	"compass:discover",
	"compass:view",
	"compass:read-resource",
	"compass:view-long-description",
	"compass:open-resource-links",
	"compass:view-project-imports",
	"compass:tags:use-tag",
	"contour:read",
	"report:view",
	"vector:view",
	"ontology:view",
	"tables:view",
	"phonograph2:read",
	"gps:view",
	"foundry-sql-server:read",
	"typescript:read",
	"public-api:view",
];

const editOperations = [
	...viewOperations,
	"compass:edit",
	"compass:write-resource",
	"compass:create-autosave",
	"contour:write",
	"compass:tags:change-resource-tags",
	"compass:tags:change-project-resource-tags",
	"compass:tags:change-non-project-resource-tags",
	"compass:collections:add-resources",
	"compass:collections:remove-resources",
	"compass:import-resource-from",
	"compass:import-resource-to",
	"compass:remove-imports",
	"object-sentinel:edit-logic",
	"object-sentinel:edit-metadata",
	"report:edit",
	"report:export",
	"report:upload",
	"report:add-to-report",
	"vector:edit",
	"ontology:edit",
	"ontology:manage",
	"tables:manage",
	"phonograph2:edit",
	"phonograph2-export:export",
	"notepad:edit",
	"notepad:export",
	"notepad:import",
	"notepad:manage",
	"recipes:edit",
];

const contourOperations = ["contour:read", "contour:write"];

const roleRank: Record<string, number> = {
	"compass:discover": 1,
	"compass:view": 2,
	"compass:edit": 3,
	"compass:manage": 4,
	OWNER: 4,
};

const ontologyRoleAliases: Record<string, string> = {
	"ontology:discover": "compass:discover",
	"ontology:view": "compass:view",
	"ontology:edit": "compass:edit",
	"ontology:manage": "compass:manage",
	"ontology:unrestricted": "compass:manage",
	"ontology:unrestricted-edit": "compass:edit",
};

const builtinOperationsForRole = (id: string): string[] => {
	const role = ontologyRoleAliases[id] ?? id;
	if (role === "compass:manage" || role === "OWNER")
		return [...allOperations, ...contourOperations, ...editOperations];
	if (role === "compass:edit") return editOperations;
	if (role === "compass:view") return viewOperations;
	if (role === "compass:discover") return ["compass:discover"];
	return [];
};

export const adminOperations = [
	"multipass:create-group",
	"multipass:delete-group",
	"multipass:rename-group",
	"multipass:change-group",
	"multipass:change-group-properties",
	"multipass:manage-group-members",
	"multipass:manage-group-managers",
	"multipass:manage-group-contact-details",
	"multipass:add-internal-realm-group-member",
	"multipass:administer-user",
	"multipass:preregister-user",
	"multipass:preregister-user-own-realm",
	"multipass:create-client",
	"multipass:manage-client",
	"multipass:manage-client-installation",
	"multipass:rotate-client-secret",
	"organization:administer",
	"organization:edit-role-grants",
	"organization:assign-managers",
	"gatekeeper:administer-category",
	"gatekeeper:administer-marking",
	"gatekeeper:administer-roles",
	"twofamanager:administer-user",
	"gatekeeper:administer-categories",
	"gatekeeper:create-resource",
	"multipass:create-api-token",
	"organization:administrator",
	"organization:application-builder",
	"organization:create",
	"organization:create-category",
	"organization:data-governance-officer",
	"organization:edit-metadata",
	"organization:edit-principal-visibility-settings",
	"organization:groups",
	"organization:manage-cross-organization-permissions",
	"organization:manage-outbound-applications",
	"organization:manage-scoped-sessions",
	"organization:users",
	"organization:view-role-grants",
	"control-panel:enrollment:view-role-grants",
	"control-panel:enrollment:edit-role-grants",
];

export type PrincipalInfo = {
	id: string;
	isAdmin: boolean;
	disabled: boolean;
	groups: Set<string>;
	roles?: Set<string>;
};

export const resolvePrincipal = async (
	userId?: string,
): Promise<PrincipalInfo> => {
	const current = currentUser();
	const id = userId ?? current.id;
	const users = userSnapshot.length ? userSnapshot : await listUsers();
	const account = users.find((u) => u.id === id);
	const knownPrincipal = principals.some(
		(p) => p.type === "user" && p.id === id,
	);
	const isCurrent = id === current.id;
	const disabled =
		account?.status === "disabled" ||
		(!account && !knownPrincipal && !isCurrent && id !== LEGACY_USER_ID);
	const isAdmin =
		!disabled &&
		(account ? account.isAdmin : isCurrent ? current.isAdmin : false);
	const groups = new Set<string>(
		disabled ? [] : [EVERYONE_ID, ...(account?.groups ?? [])],
	);
	const roles = new Set<string>(
		disabled
			? []
			: [
					...(account?.roles ?? (isCurrent ? (current.roles ?? []) : [])),
					...(isAdmin ? [ORGANIZATION_ADMIN_ROLE_ID] : []),
				],
	);
	return { id, isAdmin, disabled, groups, roles };
};


const customRoles = new Map<string, string[]>();

export const refreshCustomRoles = async () => {
	const stored = await kvGet<{
		roles?: Record<string, { operations?: string[]; isDeleted?: boolean }>;
	}>("multipass-roles", "state");
	customRoles.clear();
	for (const [id, role] of Object.entries(stored?.roles ?? {})) {
		if (role.isDeleted) continue;
		customRoles.set(id, role.operations ?? []);
	}
};

export const operationsForRole = (role: string): string[] =>
	customRoles.get(role) ?? builtinOperationsForRole(role);

export const enforcing = () => {
	const flag = process.env.FOSSANTIR_ENFORCE_AUTHZ?.toLowerCase();
	return flag === "1" || flag === "true";
};

const lookupResource = (rid: string): Resource | undefined =>
	byRid(rid === ROOT_ALIAS_RID ? ROOT_RID : rid);

const chainOf = (resource: Resource): Resource[] => {
	const chain: Resource[] = [];
	let cur: Resource | undefined = resource;
	const seen = new Set<string>();
	while (cur && !seen.has(cur.rid)) {
		seen.add(cur.rid);
		chain.push(cur);
		cur = cur.parent ? lookupResource(cur.parent) : undefined;
	}
	return chain;
};

const grantMatchesPrincipal = (grant: RoleGrant, principal: PrincipalInfo) => {
	if (grant.principal.type === "EVERYONE") return true;
	if (grant.principal.type === "USER")
		return grant.principal.id === principal.id;
	if (grant.principal.type === "GROUP")
		return (
			grant.principal.id === EVERYONE_ID ||
			principal.groups.has(grant.principal.id)
		);
	return false;
};

export type RoleSource =
	| "disabled"
	| "admin"
	| "grant"
	| "owner"
	| "default"
	| "none";

export type RoleResolution = {
	roles: string[];
	source: RoleSource;
	definedAt?: string;
	inherited: boolean;
	grants: RoleGrant[];
};

const none = (source: RoleSource = "none"): RoleResolution => ({
	roles: [],
	source,
	inherited: false,
	grants: [],
});

export const resolveRoles = (
	rid: string,
	principal: PrincipalInfo,
	strict = enforcing(),
	roleOverrides: Record<string, RoleGrant[]> = {},
): RoleResolution => {
	if (principal.disabled) return none("disabled");
	if (principal.isAdmin)
		return {
			roles: ["compass:manage"],
			source: "admin",
			inherited: false,
			grants: [],
		};
	const resource = lookupResource(rid);
	const chain = resource ? chainOf(resource) : [];
	const targets = chain.length ? chain.map((r) => r.rid) : [rid];
	for (const [depth, targetRid] of targets.entries()) {
		const resourceAtDepth = chain[depth];
		const grants = roleOverrides[targetRid] ?? state.roleGrants[targetRid];
		if (grants) {
			const matching = grants.filter((g) =>
				grantMatchesPrincipal(g, principal),
			);
			return {
				roles: [...new Set(matching.map((g) => g.role))],
				source: matching.length ? "grant" : "none",
				definedAt: targetRid,
				inherited: depth > 0,
				grants: matching,
			};
		}
		if (strict && resourceAtDepth?.createdBy === principal.id)
			return {
				roles: ["compass:manage"],
				source: "owner",
				definedAt: targetRid,
				inherited: depth > 0,
				grants: [],
			};
	}
	if (strict) return none();
	const permissive = (role?: string): RoleResolution => ({
		roles: role ? [role] : [],
		source: role ? "default" : "none",
		inherited: false,
		grants: [],
	});
	if (!resource) {
		if (rid === COLLECTION_ROOT_RID) return permissive();
		return permissive("compass:manage");
	}
	if (
		resource.createdBy === principal.id ||
		resource.createdBy === LEGACY_USER_ID ||
		resource.type === "compass-folder" ||
		resource.type === "compass-project"
	)
		return permissive("compass:manage");
	return permissive("compass:edit");
};

export const effectiveRoleFor = (
	rid: string,
	principal: PrincipalInfo,
	strict = enforcing(),
): string | undefined => {
	const { roles } = resolveRoles(rid, principal, strict);
	let best: string | undefined;
	for (const role of roles) {
		if (!best || (roleRank[role] ?? 0) > (roleRank[best] ?? 0)) best = role;
	}
	return best ?? roles[0];
};

export const operationsForResource = (
	rid: string,
	principal: PrincipalInfo,
	requested: string[] = [],
	strict = enforcing(),
	roleOverrides?: Record<string, RoleGrant[]>,
): string[] => {
	if (principal.disabled) return [];
	const { roles } = resolveRoles(rid, principal, strict, roleOverrides);
	const granted = new Set<string>();
	for (const role of roles) {
		for (const op of operationsForRole(role)) granted.add(op);
	}
	if (principal.isAdmin) {
		for (const op of adminOperations) granted.add(op);
	}
	if (principal.roles?.size) {
		for (const op of operationsForOrganizationRoles(principal.roles)) {
			granted.add(op);
		}
	}
	if (
		principals.some(
			(p) => p.type === "group" && rid === `ri.multipass..group.${p.id}`,
		)
	) {
		granted.add("multipass:view-group");
	}
	if (!requested.length) return [...granted];
	return requested.filter((op) => {
		if (granted.has(op)) return true;
		if (strict) return false;
		if (adminOperations.includes(op)) return principal.isAdmin;
		if (op.startsWith("compass:") || op.startsWith("compass-namespace:"))
			return false;
		if (op === "multipass:view-group") return false;
		return roles.length > 0;
	});
};

export const hasRequestedOperations = (
	rid: string,
	principal: PrincipalInfo,
	requested: string[],
	strict = enforcing(),
): boolean => {
	if (principal.disabled) return false;
	if (!requested.length)
		return Boolean(effectiveRoleFor(rid, principal, strict));
	const granted = new Set(operationsForResource(rid, principal, requested, strict));
	return requested.every((op) => granted.has(op));
};

export type AuthzUser = string | PrincipalInfo | undefined;

const principalOf = async (user: AuthzUser) =>
	typeof user === "object" ? user : resolvePrincipal(user);

export const can = async (
	user: AuthzUser,
	resourceRid: string,
	operation: string,
	strict = enforcing(),
): Promise<boolean> => {
	await refreshCustomRoles();
	const principal = await principalOf(user);
	return operationsForResource(resourceRid, principal, [operation], strict)
		.length === 1;
};

export type Explanation = {
	allowed: boolean;
	operation: string;
	resource: string;
	enforced: boolean;
	reason: string;
	via:
		| "disabled"
		| "admin"
		| "organization-role"
		| "grant"
		| "owner"
		| "default"
		| "denied";
	roles: string[];
	definedAt?: string;
	inherited: boolean;
	grants: RoleGrant[];
};

export const explain = async (
	user: AuthzUser,
	resourceRid: string,
	operation: string,
	strict = enforcing(),
): Promise<Explanation> => {
	await refreshCustomRoles();
	const principal = await principalOf(user);
	const resolution = resolveRoles(resourceRid, principal, strict);
	const allowed =
		operationsForResource(resourceRid, principal, [operation], strict)
			.length === 1;
	const base = {
		allowed,
		operation,
		resource: resourceRid,
		enforced: strict,
		roles: resolution.roles,
		definedAt: resolution.definedAt,
		inherited: resolution.inherited,
		grants: resolution.grants,
	};
	if (principal.disabled)
		return { ...base, via: "disabled", reason: "principal is disabled" };
	if (principal.isAdmin)
		return { ...base, via: "admin", reason: "principal is an organization administrator" };
	const roleOps = new Set(resolution.roles.flatMap(operationsForRole));
	if (roleOps.has(operation) && resolution.source === "grant")
		return {
			...base,
			via: "grant",
			reason: `${resolution.roles.join(", ")} granted${resolution.inherited ? " by an ancestor" : ""} at ${resolution.definedAt}`,
		};
	if (roleOps.has(operation) && resolution.source === "owner")
		return {
			...base,
			via: "owner",
			reason: `principal created ${resolution.definedAt}`,
		};
	if (
		allowed &&
		operationsForOrganizationRoles(principal.roles ?? []).includes(operation)
	)
		return {
			...base,
			via: "organization-role",
			reason: "granted by an organization role",
		};
	if (allowed)
		return {
			...base,
			via: "default",
			reason: "granted by the permissive default",
		};
	return {
		...base,
		via: "denied",
		reason: resolution.roles.length
			? `${resolution.roles.join(", ")} does not include ${operation}`
			: "no role grants this principal access",
	};
};
