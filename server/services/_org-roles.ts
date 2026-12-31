import { listGroups, listUsers, ORGANIZATION_ROLES } from "../lib/accounts";
import { persistentMap } from "../lib/persistent-state";
import { org } from "../lib/store";

const enabled = { type: "enabled", enabled: {} };

const workflow = (id: string, name: string, operations: string[], context = "ORGANIZATION") => ({
	id,
	name,
	contexts: [context],
	operations,
	conjunctiveOperations: operations,
	disjunctiveOperations: [] as string[],
	isDiscoverable: true,
	isEntitled: true,
	enablementStatus: enabled,
});

export const workflows = [
	workflow("manage-organization-permissions-workflow", "Manage organization permissions", [
		"organization:edit-role-grants",
		"organization:view-role-grants",
	]),
	workflow("discover-enrollment-workflow", "Discover enrollment", ["organization:administrator"]),
	workflow("manage-users-and-groups-workflow", "Manage users and groups", [
		"multipass:create-group",
		"multipass:change-group",
		"multipass:administer-user",
	]),
	workflow("manage-oauth2-clients-workflow", "Manage OAuth 2.0 clients", ["multipass:view-client"]),
	workflow("manage-scoped-sessions-workflow", "Manage scoped sessions", ["organization:manage-scoped-sessions"]),
	workflow("manage-outbound-applications-workflow", "Manage outbound applications", [
		"organization:manage-outbound-applications",
	]),
	workflow("manage-marketplace-organization-settings-workflow", "Manage Marketplace organization settings", [
		"marketplace:manage-org-settings",
	]),
];

export const workflowIds = workflows.map((w) => w.id);

export const enrollmentWorkflows = [
	workflow(
		"manage-enrollment-permissions-workflow",
		"Manage enrollment permissions",
		["control-panel:enrollment:view-role-grants", "control-panel:enrollment:edit-role-grants"],
		"ENROLLMENT",
	),
	workflow(
		"manage-enrollment-hosts-workflow",
		"Manage enrollment hosts",
		["control-panel:enrollment:view-hosts", "control-panel:enrollment:edit-host-settings"],
		"ENROLLMENT",
	),
	workflow(
		"manage-enrollment-contact-information-workflow",
		"Manage enrollment contact information",
		["control-panel:enrollment:view-contact-information", "control-panel:enrollment:edit-contact-information"],
		"ENROLLMENT",
	),
	workflow(
		"manage-enrollment-approval-policies-workflow",
		"Manage approval policies",
		["control-panel:enrollment:view-approval-policies", "control-panel:enrollment:edit-approval-policies"],
		"ENROLLMENT",
	),
	workflow(
		"create-organization-workflow",
		"Create organizations",
		["control-panel:enrollment:view-organizations", "control-panel:enrollment:create-organization"],
		"ENROLLMENT",
	),
	workflow("view-enrollment-workflow", "View enrollment settings", ["control-panel:enrollment:discover"], "ENROLLMENT"),
];

export const enrollmentWorkflowIds = enrollmentWorkflows.map((w) => w.id);

export const workflowsById = () =>
	Object.fromEntries([...workflows, ...enrollmentWorkflows].map((w) => [w.id, w]));

export const organizationRoles = ORGANIZATION_ROLES.map((def) => ({
	id: def.id,
	displayName: def.displayName,
	description: def.description,
	operations: def.operations,
	includes: [] as string[],
	trackedWorkflows: def.trackedWorkflows,
	canAssigns: [] as string[],
	isDeleted: false,
	changeSequenceNum: 0,
}));

export const organizationRolesMap = Object.fromEntries(
	organizationRoles.map((role) => [role.id, role]),
);

export const defaultOrganizationRoleSet = {
	id: "organization",
	displayName: "Organization",
	description: "Organization permissions",
	context: "ORGANIZATION",
	organizationRid: org.rid,
	roles: organizationRolesMap,
	isDefaultRoleSet: true,
	canEditRoles: false,
	isDeleted: false,
};

const adminRole = (adminRoleId: string, displayName: string, description: string, operations: [string, string][]) => ({
	adminRoleId,
	displayName,
	description,
	adminPermissions: operations.map(([operation, name]) => ({ operation, displayName: name, description: name })),
	adminOperations: operations.map(([operation]) => ({ operation })),
});

export const adminRoles = [
	adminRole("control-panel-it-admin", "Control Panel IT administrator", "Manage authentication providers and workspace security settings.", [
		["control-panel:authentication-provider:view", "View authentication providers"],
		["control-panel:authentication-provider:edit", "Edit authentication providers"],
		["workspace:control-panel:edit-user-inactivity-timeout-setting", "Edit user inactivity timeout"],
	]),
	adminRole("license-manager-admin", "License administrator", "Manage license pools and assignments.", [
		["license-manager:manage-licenses", "Manage licenses"],
	]),
	adminRole("magritte-admin", "Data Connection administrator", "Manage Data Connection enrollment configuration.", [
		["magritte:modify-enrollment-config", "Modify Data Connection enrollment configuration"],
	]),
	adminRole("scheduler-admin", "Scheduler administrator", "View enrollment scheduling settings.", [
		["scheduler:view-enrollment-settings", "View enrollment scheduler settings"],
	]),
];

export const adminRoleIds = adminRoles.map((r) => r.adminRoleId);

const { map: memberOverrides, save: saveMemberOverrides } = await persistentMap<
	string,
	unknown[]
>("control-panel", "admin-role-members");

export const resetAdminRoleMembers = () => {
	memberOverrides.clear();
	saveMemberOverrides();
};

export const userMember = (id: string) => ({ type: "userId", userId: { id } });

export const groupMember = (id: string) => ({ type: "group", group: { id } });

const membershipKey = (role: string, organization: string) => organization === org.rid ? role : `${organization}:${role}`;

export const adminRoleMembers = async (adminRoleId: string, organization = org.rid) => {
	const stored = memberOverrides.get(membershipKey(adminRoleId, organization));
	if (stored) return stored;
	if (organization !== org.rid || adminRoleId !== "control-panel-it-admin") return [];
	return [
		...(await listUsers()).filter((u) => u.directAdmin && u.status === "active").map((u) => userMember(u.id)),
		...(await listGroups()).filter((g) => g.orgAdmin).map((g) => groupMember(g.id)),
	];
};

export const setAdminRoleMembers = async (adminRoleId: string, members: unknown[], organization = org.rid) => {
	memberOverrides.set(membershipKey(adminRoleId, organization), members);
	await saveMemberOverrides();
};
