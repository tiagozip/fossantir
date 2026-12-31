import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { kvGet, kvSet, pg, transaction } from "../db";
import { type CurrentUser, fallbackUser, LEGACY_USER_ID } from "./current-user";
import { principals } from "./store";

export const ORGANIZATION_ADMIN_ROLE_ID = "organization-administrator";

export type OrganizationRoleDefinition = {
	id: string;
	displayName: string;
	description: string;
	operations: string[];
	trackedWorkflows: string[];
};

export const ORGANIZATION_ROLES: OrganizationRoleDefinition[] = [
	{
		id: ORGANIZATION_ADMIN_ROLE_ID,
		displayName: "Organization administrator",
		description: "Manage the organization and its users and groups.",
		operations: [
			"organization:administer",
			"organization:administrator",
			"organization:edit-role-grants",
			"organization:view-role-grants",
			"organization:assign-managers",
			"organization:edit-metadata",
			"organization:edit-principal-visibility-settings",
			"organization:manage-cross-organization-permissions",
			"organization:manage-outbound-applications",
			"organization:manage-scoped-sessions",
			"organization:create-category",
			"organization:create",
			"organization:groups",
			"organization:users",
			"organization:application-builder",
			"organization:data-governance-officer",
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
			"multipass:view-client",
			"multipass:create-api-token",
			"gatekeeper:administer-category",
			"gatekeeper:administer-categories",
			"gatekeeper:administer-marking",
			"gatekeeper:administer-roles",
			"gatekeeper:create-resource",
			"twofamanager:administer-user",
			"marketplace:manage-org-settings",
			"control-panel:enrollment:view-role-grants",
			"control-panel:enrollment:edit-role-grants",
		],
		trackedWorkflows: [
			"manage-organization-permissions-workflow",
			"discover-enrollment-workflow",
			"manage-users-and-groups-workflow",
			"manage-oauth2-clients-workflow",
			"manage-scoped-sessions-workflow",
			"manage-outbound-applications-workflow",
			"manage-marketplace-organization-settings-workflow",
		],
	},
	{
		id: "organization-user-administrator",
		displayName: "Organization user administrator",
		description: "Pre-register, manage, and remove users in the organization.",
		operations: [
			"multipass:administer-user",
			"multipass:preregister-user",
			"multipass:preregister-user-own-realm",
			"organization:users",
			"organization:view-role-grants",
			"twofamanager:administer-user",
		],
		trackedWorkflows: ["manage-users-and-groups-workflow"],
	},
	{
		id: "organization-group-administrator",
		displayName: "Organization group administrator",
		description: "Create, edit, and manage groups and group memberships in the organization.",
		operations: [
			"multipass:create-group",
			"multipass:delete-group",
			"multipass:rename-group",
			"multipass:change-group",
			"multipass:change-group-properties",
			"multipass:manage-group-members",
			"multipass:manage-group-managers",
			"multipass:manage-group-contact-details",
			"multipass:add-internal-realm-group-member",
			"organization:groups",
			"organization:view-role-grants",
		],
		trackedWorkflows: ["manage-users-and-groups-workflow"],
	},
	{
		id: "organization-marking-administrator",
		displayName: "Organization marking administrator",
		description: "Create and administer markings, categories, and guest access.",
		operations: [
			"gatekeeper:administer-category",
			"gatekeeper:administer-categories",
			"gatekeeper:administer-marking",
			"organization:create-category",
			"organization:manage-cross-organization-permissions",
			"organization:view-role-grants",
		],
		trackedWorkflows: ["manage-organization-permissions-workflow"],
	},
	{
		id: "organization-application-builder",
		displayName: "Organization application builder",
		description: "Configure application permissions, OAuth 2.0 clients, and outbound applications.",
		operations: [
			"multipass:create-client",
			"multipass:manage-client",
			"multipass:manage-client-installation",
			"multipass:rotate-client-secret",
			"multipass:view-client",
			"organization:application-builder",
			"organization:manage-outbound-applications",
			"marketplace:manage-org-settings",
			"organization:view-role-grants",
		],
		trackedWorkflows: [
			"manage-oauth2-clients-workflow",
			"manage-outbound-applications-workflow",
			"manage-marketplace-organization-settings-workflow",
		],
	},
	{
		id: "organization-data-governance-officer",
		displayName: "Organization data governance officer",
		description: "Review organization permissions, scoped sessions, and governance policies.",
		operations: [
			"organization:data-governance-officer",
			"organization:assign-managers",
			"organization:edit-metadata",
			"organization:edit-principal-visibility-settings",
			"organization:manage-scoped-sessions",
			"organization:view-role-grants",
		],
		trackedWorkflows: [
			"manage-scoped-sessions-workflow",
			"manage-organization-permissions-workflow",
		],
	},
];

const organizationRoleById = new Map(
	ORGANIZATION_ROLES.map((role) => [role.id, role]),
);

export const isKnownOrganizationRole = (roleId: string): boolean =>
	organizationRoleById.has(roleId);

export const operationsForOrganizationRoles = (roleIds: Iterable<string>): string[] => {
	const ops = new Set<string>();
	for (const roleId of roleIds) {
		const def = organizationRoleById.get(roleId);
		if (!def) continue;
		for (const op of def.operations) ops.add(op);
	}
	return [...ops];
};

const normalizeRoles = (roleIds: Iterable<string>): string[] =>
	[...new Set([...roleIds].map((id) => String(id).trim()).filter(Boolean))].sort();

export type User = {
	id: string;
	username: string;
	displayName: string;
	email: string;
	status: "active" | "disabled";
	isAdmin: boolean;
	directAdmin: boolean;
	adminViaGroup: boolean;
	roles: string[];
	directRoles: string[];
	inheritedRoles: string[];
	createdAt: string;
	groups: string[];
	hasPassword: boolean;
	passkeys: number;
	lastSeenAt: string | null;
};

export type Group = {
	id: string;
	name: string;
	description: string;
	members: string[];
	orgAdmin: boolean;
	roles: string[];
};

export type OidcConfig = {
	issuer: string;
	clientId: string;
	clientSecretRef: string;
	scopes: string[];
	usernameClaim: string;
	emailClaim: string;
	displayNameClaim: string;
	allowedEmailDomains: string[];
	autoCreateUsers: boolean;
	defaultGroups: string[];
	groupsClaim: string;
	groupMapping: Record<string, string>;
	protocol: "oidc" | "oauth2";
	preset: string;
	authorizationEndpoint: string;
	tokenEndpoint: string;
	userinfoEndpoint: string;
	subjectClaim: string;
	emailVerifiedClaim: string;
	clientSecretSealed: string;
};

export type Provider = {
	id: string;
	type: "password" | "passkey" | "oidc" | "saml" | "userDirectoryV2" | "managedByPalantir";
	displayName: string;
	enabled: boolean;
	config: Partial<OidcConfig>;
	createdAt: string;
};

export type ApiToken = {
	id: string;
	userId: string;
	name: string;
	description: string;
	hash: string;
	clientId: string;
	state: "ENABLED" | "DISABLED";
	createdAt: number;
	expiresAt: number;
};

const EVERYONE = {
	id: "cddb1cdc-0eff-4dda-a2ff-80c7b405ac00",
	username: "everyone",
	displayName: "Everyone",
	email: "",
	type: "group" as const,
};

export const sha256 = (value: string) =>
	createHash("sha256").update(value).digest("hex");

const iso = (value: unknown) =>
	value instanceof Date ? value.toISOString() : value ? String(value) : null;

type UserRow = {
	id: string;
	username: string;
	display_name: string;
	email: string;
	status: "active" | "disabled";
	is_admin: boolean;
	group_admin: boolean;
	direct_roles: string[] | null;
	group_roles: string[] | null;
	created_at: Date;
	groups: string[] | null;
	has_password: boolean;
	passkeys: number;
	last_seen_at: Date | null;
};

const toUser = (row: UserRow): User => {
	const directAdmin =
		Boolean(row.is_admin) ||
		Boolean(row.direct_roles?.includes(ORGANIZATION_ADMIN_ROLE_ID));
	const adminViaGroup =
		Boolean(row.group_admin) ||
		Boolean(row.group_roles?.includes(ORGANIZATION_ADMIN_ROLE_ID));
	const directRoles = normalizeRoles([
		...(row.direct_roles ?? []),
		...(directAdmin ? [ORGANIZATION_ADMIN_ROLE_ID] : []),
	]);
	const inheritedRoles = normalizeRoles([
		...(row.group_roles ?? []),
		...(adminViaGroup ? [ORGANIZATION_ADMIN_ROLE_ID] : []),
	]);
	const roles = normalizeRoles([...directRoles, ...inheritedRoles]);
	return {
		id: row.id,
		username: row.username,
		displayName: row.display_name,
		email: row.email,
		status: row.status,
		isAdmin: directAdmin || adminViaGroup,
		directAdmin,
		adminViaGroup,
		roles,
		directRoles,
		inheritedRoles,
		createdAt: iso(row.created_at) ?? "",
		groups: row.groups ?? [],
		hasPassword: row.has_password,
		passkeys: Number(row.passkeys),
		lastSeenAt: iso(row.last_seen_at),
	};
};

const userSelect = `select u.*,
	coalesce((select array_agg(group_id::text) from group_members m where m.user_id = u.id), '{}') as groups,
	exists (
		select 1 from group_members m
		where m.user_id = u.id
			and (
				exists (select 1 from org_admin_groups a where a.group_id = m.group_id)
				or exists (select 1 from group_organization_roles gr where gr.group_id = m.group_id and gr.role_id = 'organization-administrator')
			)
	) as group_admin,
	coalesce((select array_agg(ur.role_id order by ur.role_id) from user_organization_roles ur where ur.user_id = u.id), '{}') as direct_roles,
	coalesce((
		select array_agg(distinct gr.role_id order by gr.role_id)
		from group_members m
		join group_organization_roles gr on gr.group_id = m.group_id
		where m.user_id = u.id
	), '{}') as group_roles,
	exists (select 1 from password_credentials p where p.user_id = u.id) as has_password,
	(select count(*) from passkey_credentials k where k.user_id = u.id)::int as passkeys,
	(select max(last_seen_at) from sessions s where s.user_id = u.id) as last_seen_at
	from users u`;

export const listUsers = async () =>
	((await pg.unsafe(`${userSelect} order by u.created_at, u.username`)) as UserRow[]).map(toUser);

export const getUser = async (id: string) => {
	if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
	const [row] = (await pg.unsafe(`${userSelect} where u.id = $1`, [id])) as UserRow[];
	return row ? toUser(row) : undefined;
};

export const findUserByUsername = async (username: string) => {
	const [row] = (await pg.unsafe(`${userSelect} where lower(u.username) = lower($1)`, [username])) as UserRow[];
	return row ? toUser(row) : undefined;
};

export const findUserByEmail = async (email: string) => {
	if (!email) return undefined;
	const [row] = (await pg.unsafe(`${userSelect} where lower(u.email) = lower($1) order by u.created_at limit 1`, [email])) as UserRow[];
	return row ? toUser(row) : undefined;
};

export const userCount = async () =>
	Number((await pg`select count(*)::int as n from users`)[0].n);

export const asCurrent = (user: User, extra: Partial<CurrentUser> = {}): CurrentUser => ({
	id: user.id,
	username: user.username,
	displayName: user.displayName || user.username,
	email: user.email,
	isAdmin: user.isAdmin,
	roles: user.roles,
	directRoles: user.directRoles,
	inheritedRoles: user.inheritedRoles,
	...extra,
});

export const userSnapshot: User[] = [];

export const refreshPrincipals = async () => {
	sessionCache.clear();
	tokenCache.clear();
	const users = await listUsers();
	userSnapshot.splice(0, userSnapshot.length, ...users);
	const groups = await listGroups();
	const legacy = users.find((u) => u.id === LEGACY_USER_ID) ?? users.find((u) => u.isAdmin);
	if (legacy) Object.assign(fallbackUser, asCurrent(legacy));
	const next = [
		...(users.length ? users : [{ ...fallbackUser }]).map((u) => ({
			id: u.id,
			username: u.username,
			displayName: u.displayName || u.username,
			email: u.email,
			type: "user" as const,
		})),
		EVERYONE,
		...groups.map((g) => ({
			id: g.id,
			username: g.name,
			displayName: g.name,
			email: "",
			type: "group" as const,
		})),
	];
	principals.splice(0, principals.length, ...next);
};

const validUsername = (username: string) => /^[a-zA-Z0-9._@-]{1,64}$/.test(username);

export class AccountError extends Error {
	constructor(
		message: string,
		readonly status = 400,
	) {
		super(message);
	}
}

export const createUser = async (input: {
	username: string;
	displayName?: string;
	email?: string;
	isAdmin?: boolean;
	roles?: string[];
	password?: string;
	id?: string;
	groups?: string[];
}) => {
	const username = input.username.trim();
	if (!validUsername(username))
		throw new AccountError("usernames use letters, digits, dots, dashes, underscores or @, up to 64 characters");
	if (await findUserByUsername(username)) throw new AccountError("that username is taken", 409);
	if (input.password !== undefined) checkPassword(input.password);
	const directRoles = normalizeRoles([
		...(input.roles ?? []),
		...(input.isAdmin ? [ORGANIZATION_ADMIN_ROLE_ID] : []),
	]);
	const directAdmin = directRoles.includes(ORGANIZATION_ADMIN_ROLE_ID);
	const id = input.id ?? randomUUID();
	await transaction(async () => {
		await pg`insert into users (id, username, display_name, email, is_admin)
		values (${id}, ${username}, ${input.displayName?.trim() || username}, ${input.email?.trim() ?? ""}, ${directAdmin})`;
		for (const roleId of directRoles) {
			await pg`insert into user_organization_roles (user_id, role_id) values (${id}, ${roleId}) on conflict do nothing`;
		}
		if (input.password !== undefined) await setPassword(id, input.password);
		for (const group of input.groups ?? []) await addMember(group, id);
	});
	await refreshPrincipals();
	return (await getUser(id)) as User;
};

type AdminChange = {
	users?: string[];
	directOff?: string[];
	groups?: string[];
	orgAdminOff?: string[];
	memberships?: [string, string][];
};

const assertAdminRemains = async (change: AdminChange) => {
	const [users, groups] = await Promise.all([listUsers(), listGroups()]);
	const gone = new Set(change.users);
	const directOff = new Set(change.directOff);
	const droppedGroups = new Set(change.groups);
	const adminGroups = new Set(
		groups.filter((g) => g.orgAdmin && !droppedGroups.has(g.id) && !change.orgAdminOff?.includes(g.id)).map((g) => g.id),
	);
	const dropped = new Set((change.memberships ?? []).map(([g, u]) => `${g}:${u}`));
	if (!users.some((u) => u.status === "active" && u.isAdmin)) return;
	const remaining = users.filter(
		(u) =>
			u.status === "active" &&
			!gone.has(u.id) &&
			((u.directAdmin && !directOff.has(u.id)) ||
				u.groups.some((g) => adminGroups.has(g) && !dropped.has(`${g}:${u.id}`))),
	);
	if (!remaining.length) throw new AccountError("at least one active admin has to remain", 409);
};

export const updateUser = async (
	id: string,
	patch: {
		displayName?: string;
		email?: string;
		isAdmin?: boolean;
		roles?: string[];
		status?: "active" | "disabled";
	},
) => {
	const user = await getUser(id);
	if (!user) throw new AccountError("user not found", 404);
	let nextDirectRoles = [...user.directRoles];
	if (Array.isArray(patch.roles)) {
		nextDirectRoles = normalizeRoles(patch.roles);
	}
	if (typeof patch.isAdmin === "boolean") {
		nextDirectRoles = patch.isAdmin
			? normalizeRoles([...nextDirectRoles, ORGANIZATION_ADMIN_ROLE_ID])
			: nextDirectRoles.filter((r) => r !== ORGANIZATION_ADMIN_ROLE_ID);
	}
	const nextDirectAdmin = nextDirectRoles.includes(ORGANIZATION_ADMIN_ROLE_ID);
	if (user.status === "active" && user.isAdmin) {
		const loses = patch.status === "disabled";
		const demotes = !nextDirectAdmin && user.directAdmin;
		if (loses) await assertAdminRemains({ users: [id] });
		else if (demotes) await assertAdminRemains({ directOff: [id] });
	}
	await transaction(async () => {
		await pg`update users set
		display_name = ${patch.displayName?.trim() ?? user.displayName},
		email = ${patch.email?.trim() ?? user.email},
		is_admin = ${nextDirectAdmin},
		status = ${patch.status ?? user.status}
		where id = ${id}`;
		await pg`delete from user_organization_roles where user_id = ${id}`;
		for (const roleId of nextDirectRoles) {
			await pg`insert into user_organization_roles (user_id, role_id) values (${id}, ${roleId}) on conflict do nothing`;
		}
	});
	if (patch.status === "disabled") await deleteUserSessions(id);
	await refreshPrincipals();
	return (await getUser(id)) as User;
};

export const deleteUser = async (id: string) => {
	const user = await getUser(id);
	if (!user) throw new AccountError("user not found", 404);
	if (user.isAdmin && user.status === "active") await assertAdminRemains({ users: [id] });
	await pg`delete from users where id = ${id}`;
	await refreshPrincipals();
};

export const checkPassword = (password: string) => {
	if (typeof password !== "string" || password.length < 8)
		throw new AccountError("passwords need at least 8 characters");
	if (password.length > 512) throw new AccountError("that password is too long");
};

export const setPassword = async (userId: string, password: string) => {
	checkPassword(password);
	const hash = await Bun.password.hash(password, { algorithm: "argon2id" });
	await pg`insert into password_credentials (user_id, hash) values (${userId}, ${hash})
		on conflict (user_id) do update set hash = excluded.hash, updated_at = now()`;
};

export const clearPassword = async (userId: string) => {
	await pg`delete from password_credentials where user_id = ${userId}`;
};

const DUMMY_HASH = await Bun.password.hash(randomBytes(16).toString("hex"), { algorithm: "argon2id" });

export const verifyPassword = async (username: string, password: string) => {
	const user = await findUserByUsername(username);
	const [row] = user ? await pg`select hash from password_credentials where user_id = ${user.id}` : [];
	const ok = await Bun.password.verify(String(password ?? ""), row?.hash ?? DUMMY_HASH).catch(() => false);
	if (!ok || !row || !user) return undefined;
	return user;
};

export const listGroups = async (): Promise<Group[]> =>
	(
		await pg`select g.id::text, g.name, g.description,
			coalesce((select array_agg(user_id::text) from group_members m where m.group_id = g.id), '{}') as members,
			(
				exists (select 1 from org_admin_groups a where a.group_id = g.id)
				or exists (select 1 from group_organization_roles gr where gr.group_id = g.id and gr.role_id = 'organization-administrator')
			) as org_admin,
			coalesce((select array_agg(gr.role_id order by gr.role_id) from group_organization_roles gr where gr.group_id = g.id), '{}') as roles
			from groups g order by lower(g.name)`
	).map(
		(row: {
			id: string;
			name: string;
			description: string;
			members: string[] | null;
			org_admin: boolean;
			roles: string[] | null;
		}) => {
			const orgAdmin = Boolean(row.org_admin);
			const roles = normalizeRoles([
				...(row.roles ?? []),
				...(orgAdmin ? [ORGANIZATION_ADMIN_ROLE_ID] : []),
			]);
			return {
				id: row.id,
				name: row.name,
				description: row.description,
				members: row.members ?? [],
				orgAdmin,
				roles,
			};
		},
	);

export const createGroup = async (
	name: string,
	description = "",
	roles: string[] = [],
) => {
	const trimmed = name.trim();
	if (!trimmed || trimmed.length > 100) throw new AccountError("group names need 1 to 100 characters");
	const exists = await pg`select 1 from groups where lower(name) = lower(${trimmed})`;
	if (exists.length) throw new AccountError("a group with that name exists", 409);
	const id = randomUUID();
	const normalized = normalizeRoles(roles);
	const orgAdmin = normalized.includes(ORGANIZATION_ADMIN_ROLE_ID);
	await transaction(async () => {
		await pg`insert into groups (id, name, description) values (${id}, ${trimmed}, ${description})`;
		if (orgAdmin) {
			await pg`insert into org_admin_groups (group_id) values (${id}) on conflict do nothing`;
		}
		for (const roleId of normalized) {
			await pg`insert into group_organization_roles (group_id, role_id) values (${id}, ${roleId}) on conflict do nothing`;
		}
	});
	await refreshPrincipals();
	return { id, name: trimmed, description, members: [], orgAdmin, roles: normalized } as Group;
};

export const updateGroup = async (
	id: string,
	patch: { name?: string; description?: string; orgAdmin?: boolean; roles?: string[] },
) => {
	const [row] = await pg`select id::text, name, description from groups where id::text = ${id}`;
	if (!row) throw new AccountError("group not found", 404);
	const name = patch.name?.trim() ?? row.name;
	if (!name || name.length > 100) throw new AccountError("group names need 1 to 100 characters");
	const clash = await pg`select 1 from groups where lower(name) = lower(${name}) and id::text <> ${id}`;
	if (clash.length) throw new AccountError("a group with that name exists", 409);
	await pg`update groups set name = ${name}, description = ${patch.description ?? row.description} where id::text = ${id}`;
	if (Array.isArray(patch.roles)) {
		await setGroupOrganizationRoles(id, patch.roles);
	} else if (typeof patch.orgAdmin === "boolean") {
		await setGroupOrgAdmin(id, patch.orgAdmin);
	} else {
		await refreshPrincipals();
	}
};

export const setGroupOrgAdmin = async (groupId: string, enabled: boolean, grantedBy?: string) => {
	if (enabled) {
		await grantOrganizationRole("GROUP", groupId, ORGANIZATION_ADMIN_ROLE_ID, grantedBy);
	} else {
		await revokeOrganizationRole("GROUP", groupId, ORGANIZATION_ADMIN_ROLE_ID);
	}
};

export const grantOrganizationRole = async (
	principalType: "USER" | "GROUP",
	principalId: string,
	roleId: string,
	grantedBy?: string,
) => {
	const role = String(roleId ?? "").trim();
	if (!role) throw new AccountError("role id is required", 400);
	const validGrantor =
		grantedBy && /^[0-9a-f-]{36}$/i.test(grantedBy) ? grantedBy : null;
	if (principalType === "USER") {
		const user = await getUser(principalId);
		if (!user) throw new AccountError("user not found", 404);
		await transaction(async () => {
			await pg`insert into user_organization_roles (user_id, role_id, granted_by) values (${user.id}, ${role}, ${validGrantor}) on conflict do nothing`;
			if (role === ORGANIZATION_ADMIN_ROLE_ID) {
				await pg`update users set is_admin = true where id = ${user.id}`;
			}
		});
		await refreshPrincipals();
		return;
	}
	const groupId = await resolveGroupId(principalId);
	if (!groupId) throw new AccountError("group not found", 404);
	await transaction(async () => {
		await pg`insert into group_organization_roles (group_id, role_id, granted_by) values (${groupId}, ${role}, ${validGrantor}) on conflict do nothing`;
		if (role === ORGANIZATION_ADMIN_ROLE_ID) {
			await pg`insert into org_admin_groups (group_id, granted_by) values (${groupId}, ${validGrantor}) on conflict do nothing`;
		}
	});
	await refreshPrincipals();
};

export const revokeOrganizationRole = async (
	principalType: "USER" | "GROUP",
	principalId: string,
	roleId: string,
) => {
	const role = String(roleId ?? "").trim();
	if (!role) throw new AccountError("role id is required", 400);
	if (principalType === "USER") {
		const user = await getUser(principalId);
		if (!user) return;
		if (role === ORGANIZATION_ADMIN_ROLE_ID && user.status === "active" && user.directAdmin) {
			await assertAdminRemains({ directOff: [user.id] });
		}
		await transaction(async () => {
			await pg`delete from user_organization_roles where user_id = ${user.id} and role_id = ${role}`;
			if (role === ORGANIZATION_ADMIN_ROLE_ID) {
				await pg`update users set is_admin = false where id = ${user.id}`;
			}
		});
		await refreshPrincipals();
		return;
	}
	const groupId = await resolveGroupId(principalId);
	if (!groupId) return;
	if (role === ORGANIZATION_ADMIN_ROLE_ID) {
		await assertAdminRemains({ orgAdminOff: [groupId] });
	}
	await transaction(async () => {
		if (role === ORGANIZATION_ADMIN_ROLE_ID)
			await pg`delete from org_admin_groups where group_id = ${groupId}`;
		await pg`delete from group_organization_roles where group_id = ${groupId} and role_id = ${role}`;
	});
	await refreshPrincipals();
};

export const setUserOrganizationRoles = async (
	userId: string,
	roleIds: string[],
	grantedBy?: string,
) => {
	const user = await getUser(userId);
	if (!user) throw new AccountError("user not found", 404);
	const next = normalizeRoles(roleIds);
	const nextDirectAdmin = next.includes(ORGANIZATION_ADMIN_ROLE_ID);
	if (user.status === "active" && user.directAdmin && !nextDirectAdmin) {
		await assertAdminRemains({ directOff: [user.id] });
	}
	const validGrantor =
		grantedBy && /^[0-9a-f-]{36}$/i.test(grantedBy) ? grantedBy : null;
	await transaction(async () => {
		await pg`update users set is_admin = ${nextDirectAdmin} where id = ${user.id}`;
		await pg`delete from user_organization_roles where user_id = ${user.id}`;
		for (const roleId of next) {
			await pg`insert into user_organization_roles (user_id, role_id, granted_by) values (${user.id}, ${roleId}, ${validGrantor}) on conflict do nothing`;
		}
	});
	await refreshPrincipals();
	return (await getUser(user.id)) as User;
};

export const setGroupOrganizationRoles = async (
	groupIdOrName: string,
	roleIds: string[],
	grantedBy?: string,
) => {
	const groupId = await resolveGroupId(groupIdOrName);
	if (!groupId) throw new AccountError("group not found", 404);
	const next = normalizeRoles(roleIds);
	const nextOrgAdmin = next.includes(ORGANIZATION_ADMIN_ROLE_ID);
	if (!nextOrgAdmin) await assertAdminRemains({ orgAdminOff: [groupId] });
	const validGrantor =
		grantedBy && /^[0-9a-f-]{36}$/i.test(grantedBy) ? grantedBy : null;
	await transaction(async () => {
		if (!nextOrgAdmin)
			await pg`delete from org_admin_groups where group_id = ${groupId}`;
		else
			await pg`insert into org_admin_groups (group_id, granted_by) values (${groupId}, ${validGrantor}) on conflict do nothing`;
		await pg`delete from group_organization_roles where group_id = ${groupId}`;
		for (const roleId of next) {
			await pg`insert into group_organization_roles (group_id, role_id, granted_by) values (${groupId}, ${roleId}, ${validGrantor}) on conflict do nothing`;
		}
	});
	await refreshPrincipals();
	return (await listGroups()).find((g) => g.id === groupId);
};

export const listOrganizationRoleGrants = async (): Promise<
	Record<string, { principalId: string; principalType: "USER" | "GROUP" }[]>
> => {
	const [users, groups] = await Promise.all([listUsers(), listGroups()]);
	const grants: Record<string, { principalId: string; principalType: "USER" | "GROUP" }[]> = {
		[ORGANIZATION_ADMIN_ROLE_ID]: [],
	};
	for (const user of users) {
		if (user.status !== "active") continue;
		for (const roleId of user.directRoles) {
			grants[roleId] ??= [];
			grants[roleId].push({ principalId: user.id, principalType: "USER" });
		}
	}
	for (const group of groups) {
		for (const roleId of group.roles) {
			grants[roleId] ??= [];
			grants[roleId].push({ principalId: group.id, principalType: "GROUP" });
		}
	}
	return grants;
};

export const deleteGroup = async (id: string) => {
	const [row] = await pg`select id::text from groups where id::text = ${id}`;
	if (row) await assertAdminRemains({ groups: [id] });
	await pg`delete from groups where id::text = ${id}`;
	await refreshPrincipals();
};

const resolveGroupId = async (idOrName: string) => {
	const [row] = await pg`select id::text from groups where id::text = ${idOrName} or lower(name) = lower(${idOrName}) limit 1`;
	return row?.id as string | undefined;
};

export const addMember = async (group: string, userId: string) => {
	const id = await resolveGroupId(group);
	if (!id) throw new AccountError(`group ${group} not found`, 404);
	await pg`insert into group_members (group_id, user_id) values (${id}, ${userId}) on conflict do nothing`;
};

export const removeMember = async (group: string, userId: string) => {
	const id = await resolveGroupId(group);
	if (!id) return;
	await assertAdminRemains({ memberships: [[id, userId]] });
	await pg`delete from group_members where group_id = ${id} and user_id = ${userId}`;
};

export const changeMembers = async (group: string, add: string[], remove: string[]) => {
	for (const userId of add) {
		if (!(await getUser(userId))) throw new AccountError(`user ${userId} not found`, 404);
		await addMember(group, userId);
	}
	for (const userId of remove) await removeMember(group, userId);
	await refreshPrincipals();
};

export const setUserGroups = async (userId: string, groups: string[]) => {
	const keep = new Set(
		(await Promise.all(groups.map((group) => resolveGroupId(group)))).filter((id): id is string => Boolean(id)),
	);
	const current = ((await pg`select group_id::text as id from group_members where user_id = ${userId}`) as { id: string }[]).map((r) => r.id);
	await assertAdminRemains({ memberships: current.filter((id) => !keep.has(id)).map((id) => [id, userId] as [string, string]) });
	await pg`delete from group_members where user_id = ${userId}`;
	for (const group of groups) await addMember(group, userId);
	await refreshPrincipals();
};

type ProviderRow = {
	id: string;
	type: Provider["type"];
	display_name: string;
	enabled: boolean;
	config: Partial<OidcConfig>;
	created_at: Date;
};

const toProvider = (row: ProviderRow): Provider => ({
	id: row.id,
	type: row.type,
	displayName: row.display_name,
	enabled: row.enabled,
	config: row.config ?? {},
	createdAt: iso(row.created_at) ?? "",
});

export const listProviders = async () =>
	((await pg`select * from auth_providers order by case type when 'password' then 0 when 'passkey' then 1 else 2 end, created_at`) as ProviderRow[]).map(
		toProvider,
	);

export const getProvider = async (id: string) => {
	const [row] = (await pg`select * from auth_providers where id = ${id}`) as ProviderRow[];
	return row ? toProvider(row) : undefined;
};

export const isMethodEnabled = async (type: "password" | "passkey") =>
	Boolean((await getProvider(type))?.enabled);

export const SECRET_REF = /^(env:[A-Za-z_][A-Za-z0-9_]*|file:[A-Za-z0-9._-]+)$/;

const secretKey = async () => createHash("sha256").update(`provider-secret:${await signingKey()}`).digest();

const sealProviderSecret = async (plain: string) => {
	const iv = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", await secretKey(), iv);
	const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
	return [iv, cipher.getAuthTag(), body].map((part) => part.toString("base64url")).join(".");
};

export const providerSecret = async (config: Partial<OidcConfig>) => {
	if (config.clientSecretSealed) {
		const [iv, tag, body] = config.clientSecretSealed.split(".").map((part) => Buffer.from(part, "base64url"));
		const decipher = createDecipheriv("aes-256-gcm", await secretKey(), iv);
		decipher.setAuthTag(tag);
		return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
	}
	return resolveSecret(config.clientSecretRef ?? "");
};

export const publicProviderConfig = ({ clientSecretSealed, ...config }: Partial<OidcConfig>) => ({
	...config,
	hasClientSecret: Boolean(clientSecretSealed || config.clientSecretRef),
});

const httpsUrl = (value: unknown, label: string) => {
	const url = String(value ?? "").trim();
	if (!/^https?:\/\/[^\s]+$/.test(url)) throw new AccountError(`the ${label} has to be an http or https url`);
	return url;
};

const draftConfig = async ({ clientSecret, ...rest }: Partial<OidcConfig> & { clientSecret?: string }) => {
	const typed = String(clientSecret ?? rest.clientSecretRef ?? "").trim();
	if (clientSecret === undefined && rest.clientSecretRef === undefined) return rest;
	if (!typed || SECRET_REF.test(typed)) return { ...rest, clientSecretRef: typed, clientSecretSealed: "" };
	return { ...rest, clientSecretRef: "", clientSecretSealed: await sealProviderSecret(typed) };
};

export const providerReady = (config: Partial<OidcConfig>) =>
	Boolean(config.clientId && (config.protocol === "oauth2" ? config.authorizationEndpoint && config.tokenEndpoint && config.userinfoEndpoint : config.issuer));

export const normalizeOidc = async (input: Partial<OidcConfig> & { clientSecret?: string }, previous: Partial<OidcConfig> = {}): Promise<OidcConfig> => {
	const merged = { ...previous, ...input };
	const protocol = merged.protocol === "oauth2" ? "oauth2" : "oidc";
	const issuer = protocol === "oidc" ? httpsUrl(String(merged.issuer ?? "").trim().replace(/\/\.well-known\/openid-configuration$/, "").replace(/\/$/, ""), "issuer") : "";
	const clientId = String(merged.clientId ?? "").trim();
	if (!clientId) throw new AccountError("a client id is required");
	const typed = String(input.clientSecret ?? (input.clientSecretRef !== undefined ? input.clientSecretRef : "")).trim();
	const replacing = input.clientSecret !== undefined || input.clientSecretRef !== undefined;
	const isRef = SECRET_REF.test(typed);
	const clientSecretRef = replacing ? (isRef ? typed : "") : String(previous.clientSecretRef ?? "");
	const clientSecretSealed = replacing ? (typed && !isRef ? await sealProviderSecret(typed) : "") : String(previous.clientSecretSealed ?? "");
	const list = (value: unknown) =>
		(Array.isArray(value) ? value : String(value ?? "").split(/[\s,]+/))
			.map((v) => String(v).trim())
			.filter(Boolean);
	const scopes = list(merged.scopes ?? (protocol === "oidc" ? ["openid", "email", "profile"] : []));
	if (protocol === "oidc" && !scopes.includes("openid")) scopes.unshift("openid");
	return {
		protocol,
		preset: String(merged.preset ?? "").trim(),
		issuer,
		authorizationEndpoint: protocol === "oauth2" ? httpsUrl(merged.authorizationEndpoint, "authorization endpoint") : "",
		tokenEndpoint: protocol === "oauth2" ? httpsUrl(merged.tokenEndpoint, "token endpoint") : "",
		userinfoEndpoint: protocol === "oauth2" ? httpsUrl(merged.userinfoEndpoint, "user info endpoint") : "",
		subjectClaim: String(merged.subjectClaim || (protocol === "oauth2" ? "id" : "sub")).trim(),
		emailVerifiedClaim: String(merged.emailVerifiedClaim || "email_verified").trim(),
		clientId,
		clientSecretRef,
		clientSecretSealed,
		scopes,
		usernameClaim: String(merged.usernameClaim || "preferred_username").trim(),
		emailClaim: String(merged.emailClaim || "email").trim(),
		displayNameClaim: String(merged.displayNameClaim || "name").trim(),
		allowedEmailDomains: list(merged.allowedEmailDomains).map((d) => d.toLowerCase().replace(/^@/, "")),
		autoCreateUsers: merged.autoCreateUsers !== false,
		defaultGroups: list(merged.defaultGroups),
		groupsClaim: String(merged.groupsClaim ?? "").trim(),
		groupMapping: Object.fromEntries(
			Object.entries(
				merged.groupMapping && typeof merged.groupMapping === "object" ? merged.groupMapping : {},
			)
				.map(([k, v]) => [k.trim(), String(v).trim()])
				.filter(([k, v]) => k && v),
		),
	};
};

export const createOidcProvider = async (displayName: string, config: Partial<OidcConfig>, enabled = true, requestedId?: string) => {
	const name = displayName.trim();
	if (!name) throw new AccountError("a display name is required");
	const draft = !enabled && !providerReady(config);
	const normalized = draft ? await draftConfig(config) : await normalizeOidc(config);
	if (requestedId && !/^oidc-[a-f0-9]{12}$/.test(requestedId)) throw new AccountError("a provider id looks like oidc- and 12 hex characters");
	if (requestedId && (await getProvider(requestedId))) throw new AccountError("that provider id is taken", 409);
	const id = requestedId ?? `oidc-${randomBytes(6).toString("hex")}`;
	await pg`insert into auth_providers (id, type, display_name, enabled, config)
		values (${id}, 'oidc', ${name}, ${enabled}, ${normalized as object})`;
	return (await getProvider(id)) as Provider;
};

const LOGIN_TYPES = new Set(["password", "passkey", "oidc", "saml"]);

export const createAdministrativeProvider = async (
	type: "saml" | "userDirectoryV2" | "managedByPalantir",
	displayName: string,
) => {
	const id = `${type}-${randomBytes(6).toString("hex")}`;
	if (!displayName.trim()) throw new AccountError("a display name is required");
	await pg`insert into auth_providers (id, type, display_name) values (${id}, ${type}, ${displayName.trim()})`;
	return (await getProvider(id)) as Provider;
};

export const updateProvider = async (
	id: string,
	patch: { displayName?: string; enabled?: boolean; config?: Partial<OidcConfig> },
) => {
	const provider = await getProvider(id);
	if (!provider) throw new AccountError("provider not found", 404);
	const enabled = patch.enabled ?? provider.enabled;
	const merged = { ...provider.config, ...patch.config };
	const ready = providerReady(merged);
	if (provider.type === "oidc" && enabled && !ready) throw new AccountError("fill in the client id and the issuer or endpoints before turning this provider on");
	const config = provider.type === "oidc" && patch.config && ready ? await normalizeOidc(patch.config, provider.config) : provider.type === "oidc" ? { ...provider.config, ...(await draftConfig(patch.config ?? {})) } : provider.config;
	if (!enabled && provider.enabled && LOGIN_TYPES.has(provider.type)) {
		const others = (await listProviders()).filter((p) => p.id !== id && p.enabled && LOGIN_TYPES.has(p.type));
		if (!others.length) throw new AccountError("at least one login method has to stay enabled", 409);
	}
	await pg`update auth_providers set
		display_name = ${patch.displayName?.trim() || provider.displayName},
		enabled = ${enabled},
		config = ${config as object}
		where id = ${id}`;
	return (await getProvider(id)) as Provider;
};

export const deleteProvider = async (id: string) => {
	const provider = await getProvider(id);
	if (!provider) throw new AccountError("provider not found", 404);
	if (provider.type === "password" || provider.type === "passkey") throw new AccountError("built-in login methods can be disabled but not removed", 409);
	if (provider.enabled && LOGIN_TYPES.has(provider.type) && !(await listProviders()).some((p) => p.id !== id && p.enabled && LOGIN_TYPES.has(p.type))) throw new AccountError("at least one login method has to stay enabled", 409);
	await pg`delete from auth_providers where id = ${id}`;
};

export const resolveSecret = (ref: string) => {
	if (!ref) return undefined;
	const [kind, name] = [ref.slice(0, ref.indexOf(":")), ref.slice(ref.indexOf(":") + 1)];
	if (kind === "env") return process.env[name];
	if (kind !== "file" || !/^[A-Za-z0-9._-]+$/.test(name) || name.startsWith(".")) return undefined;
	const dir = process.env.FOSSANTIR_SECRETS_DIR;
	if (!dir) return undefined;
	const path = join(dir, name);
	return existsSync(path) ? readFileSync(path, "utf8").trim() : undefined;
};

export const findOidcIdentity = async (providerId: string, subject: string) => {
	const [row] = await pg`select user_id::text from oidc_identities where provider_id = ${providerId} and subject = ${subject}`;
	return row ? getUser(row.user_id) : undefined;
};

export const linkOidcIdentity = (providerId: string, subject: string, userId: string) =>
	pg`insert into oidc_identities (provider_id, subject, user_id) values (${providerId}, ${subject}, ${userId}) on conflict do nothing`;

export const SESSION_SECONDS = Number(process.env.FOSSANTIR_SESSION_HOURS ?? 24 * 14) * 3600;

type SessionEntry = { user: CurrentUser; expiresAt: number; checkedAt: number; touchedAt: number };
const sessionCache = new Map<string, SessionEntry>();

export const createSession = async (userId: string, ip: string, userAgent: string) => {
	const id = randomBytes(32).toString("base64url");
	const expires = new Date(Date.now() + SESSION_SECONDS * 1000);
	await pg`insert into sessions (id, user_id, expires_at, ip, user_agent)
		values (${sha256(id)}, ${userId}, ${expires}, ${ip}, ${userAgent.slice(0, 400)})`;
	return { id, expiresAt: expires.getTime() };
};

export const lookupSession = async (id: string): Promise<CurrentUser | undefined> => {
	const key = sha256(id);
	const cached = sessionCache.get(key);
	const now = Date.now();
	if (cached && cached.expiresAt > now && now - cached.checkedAt < 15_000) {
		if (now - cached.touchedAt > 60_000) {
			cached.touchedAt = now;
			pg`update sessions set last_seen_at = now() where id = ${key}`.catch(() => {});
		}
		return cached.user;
	}
	const [row] = await pg`select s.expires_at, u.id::text as user_id from sessions s join users u on u.id = s.user_id
		where s.id = ${key} and s.expires_at > now() and u.status = 'active'`;
	if (!row) {
		sessionCache.delete(key);
		return undefined;
	}
	const user = await getUser(row.user_id);
	if (!user) return undefined;
	const current = asCurrent(user, { sessionId: key });
	sessionCache.set(key, { user: current, expiresAt: new Date(row.expires_at).getTime(), checkedAt: now, touchedAt: now });
	pg`update sessions set last_seen_at = now() where id = ${key}`.catch(() => {});
	return current;
};

export const sessionByHash = async (hash: string) => {
	const cached = [...sessionCache.entries()].find(([key]) => key === hash);
	if (cached && cached[1].expiresAt > Date.now() && Date.now() - cached[1].checkedAt < 15_000) return cached[1].user;
	const [row] = await pg`select u.id::text as user_id from sessions s join users u on u.id = s.user_id
		where s.id = ${hash} and s.expires_at > now() and u.status = 'active'`;
	if (!row) return undefined;
	const user = await getUser(row.user_id);
	return user ? asCurrent(user, { sessionId: hash }) : undefined;
};

export const deleteSession = async (id: string) => {
	const key = sha256(id);
	sessionCache.delete(key);
	await pg`delete from sessions where id = ${key}`;
};

export const deleteUserSessions = async (userId: string) => {
	for (const [key, entry] of sessionCache) if (entry.user.id === userId) sessionCache.delete(key);
	await pg`delete from sessions where user_id = ${userId}`;
};

export const deleteOtherUserSessions = async (userId: string, keepHash: string) => {
	for (const [key, entry] of sessionCache) if (entry.user.id === userId && key !== keepHash) sessionCache.delete(key);
	await pg`delete from sessions where user_id = ${userId} and id <> ${keepHash}`;
};

export const deleteUserSessionByPrefix = async (userId: string, prefix: string) => {
	for (const [key, entry] of sessionCache) if (entry.user.id === userId && key.startsWith(prefix)) sessionCache.delete(key);
	await pg`delete from sessions where user_id = ${userId} and left(id, ${prefix.length}) = ${prefix}`;
};

export const listSessions = async (userId?: string) =>
	(
		userId
			? await pg`select id, user_id::text, created_at, expires_at, last_seen_at, ip, user_agent from sessions where user_id = ${userId} and expires_at > now() order by last_seen_at desc`
			: await pg`select id, user_id::text, created_at, expires_at, last_seen_at, ip, user_agent from sessions where expires_at > now() order by last_seen_at desc`
	).map((row: Record<string, unknown>) => ({
		id: String(row.id).slice(0, 12),
		userId: row.user_id,
		createdAt: iso(row.created_at),
		expiresAt: iso(row.expires_at),
		lastSeenAt: iso(row.last_seen_at),
		ip: row.ip,
		userAgent: row.user_agent,
	}));

export const signingKey = async () => {
	const existing = await kvGet<string>("auth", "jwt-secret");
	if (existing) return existing;
	const secret = randomBytes(32).toString("hex");
	await kvSet("auth", "jwt-secret", secret);
	return secret;
};

type TokenRow = {
	id: string;
	user_id: string;
	name: string;
	description: string;
	hash: string;
	client_id: string;
	state: ApiToken["state"];
	created_at: Date;
	expires_at: Date;
};

const toToken = (row: TokenRow): ApiToken => ({
	id: row.id,
	userId: row.user_id,
	name: row.name,
	description: row.description,
	hash: row.hash,
	clientId: row.client_id,
	state: row.state,
	createdAt: new Date(row.created_at).getTime(),
	expiresAt: new Date(row.expires_at).getTime(),
});

const tokenCache = new Map<string, { token: ApiToken; user: CurrentUser; at: number }>();

export const listTokens = async (userId?: string) =>
	(
		(userId
			? await pg`select id::text, user_id::text, name, description, hash, client_id, state, created_at, expires_at from api_tokens where user_id = ${userId} order by created_at`
			: await pg`select id::text, user_id::text, name, description, hash, client_id, state, created_at, expires_at from api_tokens order by created_at`) as TokenRow[]
	).map(toToken);

export const insertToken = async (token: Omit<ApiToken, "createdAt"> & { createdAt?: number }) => {
	await pg`insert into api_tokens (id, user_id, name, description, hash, client_id, state, created_at, expires_at)
		values (${token.id}, ${token.userId}, ${token.name}, ${token.description}, ${token.hash}, ${token.clientId}, ${token.state},
		${new Date(token.createdAt ?? Date.now())}, ${new Date(token.expiresAt)}) on conflict do nothing`;
};

export const getToken = async (id: string) => {
	if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
	const [row] = (await pg`select id::text, user_id::text, name, description, hash, client_id, state, created_at, expires_at from api_tokens where id = ${id}`) as TokenRow[];
	return row ? toToken(row) : undefined;
};

export const setTokenState = async (id: string, state: ApiToken["state"]) => {
	tokenCache.clear();
	await pg`update api_tokens set state = ${state} where id = ${id}`;
};

export const deleteToken = async (id: string) => {
	tokenCache.clear();
	await pg`delete from api_tokens where id = ${id}`;
};

export const tokenByValue = async (value: string) => {
	const hash = sha256(value);
	const cached = tokenCache.get(hash);
	if (cached && Date.now() - cached.at < 15_000) return cached;
	const [row] = (await pg`select t.id::text, t.user_id::text, t.name, t.description, t.hash, t.client_id, t.state, t.created_at, t.expires_at
		from api_tokens t where t.hash = ${hash}`) as TokenRow[];
	if (!row) return undefined;
	const user = await getUser(row.user_id);
	if (user?.status !== "active") return undefined;
	const entry = { token: toToken(row), user: asCurrent(user, { tokenId: row.id }), at: Date.now() };
	tokenCache.set(hash, entry);
	return entry;
};

const LEGACY_TOKENS = join(import.meta.dir, "..", "data", "multipass-tokens.json");

export const importLegacyTokens = async () => {
	if (!existsSync(LEGACY_TOKENS)) return;
	const owner = (await getUser(LEGACY_USER_ID)) ?? (await listUsers()).find((u) => u.isAdmin);
	if (!owner) return;
	const legacy = JSON.parse(readFileSync(LEGACY_TOKENS, "utf8")) as Array<{
		tokenId: string;
		name: string;
		description: string;
		hash: string;
		clientId: string;
		createdAt: number;
		expiresAt: number;
		state: ApiToken["state"];
	}>;
	for (const t of legacy)
		await insertToken({
			id: t.tokenId,
			userId: owner.id,
			name: t.name,
			description: t.description ?? "",
			hash: t.hash,
			clientId: t.clientId ?? "user-generated",
			state: t.state,
			createdAt: t.createdAt,
			expiresAt: t.expiresAt,
		});
	renameSync(LEGACY_TOKENS, `${LEGACY_TOKENS}.imported`);
	console.log(`[auth] imported ${legacy.length} api tokens from multipass-tokens.json into postgres`);
};

export const passkeysFor = async (userId: string) =>
	(
		await pg`select id, name, transports, created_at, last_used_at from passkey_credentials where user_id = ${userId} order by created_at`
	).map((row: Record<string, unknown>) => ({
		id: row.id as string,
		name: row.name as string,
		transports: (row.transports as string[]) ?? [],
		createdAt: iso(row.created_at),
		lastUsedAt: iso(row.last_used_at),
	}));

export const savePasskey = (input: { id: string; userId: string; publicKey: Uint8Array; counter: number; transports: string[]; name: string }) =>
	pg`insert into passkey_credentials (id, user_id, public_key, counter, transports, name)
		values (${input.id}, ${input.userId}, ${Buffer.from(input.publicKey)}, ${input.counter}, ${input.transports}, ${input.name})`;

export const getPasskey = async (id: string) => {
	const [row] = await pg`select id, user_id::text, public_key, counter, transports from passkey_credentials where id = ${id}`;
	if (!row) return undefined;
	return {
		id: row.id as string,
		userId: row.user_id as string,
		publicKey: new Uint8Array(row.public_key as Buffer),
		counter: Number(row.counter),
		transports: (row.transports as string[]) ?? [],
	};
};

export const touchPasskey = (id: string, counter: number) =>
	pg`update passkey_credentials set counter = ${counter}, last_used_at = now() where id = ${id}`;

export const renamePasskey = (userId: string, id: string, name: string) =>
	pg`update passkey_credentials set name = ${name} where user_id = ${userId} and id = ${id}`;

export const deletePasskey = (userId: string, id: string) =>
	pg`delete from passkey_credentials where user_id = ${userId} and id = ${id}`;

export const bootstrapAdmin = async () => {
	const username = process.env.FOSSANTIR_ADMIN_USERNAME?.trim();
	const password = process.env.FOSSANTIR_ADMIN_PASSWORD;
	if (!username || !password) return;
	const existing = await findUserByUsername(username);
	if (!existing) {
		const legacyFree = !(await getUser(LEGACY_USER_ID));
		await createUser({
			id: legacyFree ? LEGACY_USER_ID : undefined,
			username,
			password,
			isAdmin: true,
			displayName: process.env.FOSSANTIR_ADMIN_DISPLAY_NAME ?? (legacyFree ? fallbackUser.displayName : undefined),
			email: process.env.FOSSANTIR_ADMIN_EMAIL ?? (legacyFree ? fallbackUser.email : ""),
		});
		console.log(`[auth] created admin ${username} from FOSSANTIR_ADMIN_USERNAME`);
		return;
	}
	if (!existing.isAdmin || existing.status !== "active") {
		await pg`update users set is_admin = true, status = 'active' where id = ${existing.id}`;
		console.log(`[auth] promoted ${username} to admin from FOSSANTIR_ADMIN_USERNAME`);
	}
	if (!(await verifyPassword(username, password))) {
		await setPassword(existing.id, password);
		console.log(`[auth] set the password for ${username} from FOSSANTIR_ADMIN_PASSWORD`);
	}
};

await bootstrapAdmin();
await importLegacyTokens();
await refreshPrincipals();
