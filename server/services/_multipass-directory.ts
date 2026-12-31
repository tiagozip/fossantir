import { conjureErrorResponse } from "../lib/conjure";
import {
	AccountError,
	changeMembers,
	createGroup,
	createUser,
	deleteGroup,
	deleteUser,
	getUser,
	grantOrganizationRole,
	listGroups,
	listOrganizationRoleGrants,
	listUsers,
	revokeOrganizationRole,
	type User,
	updateGroup,
} from "../lib/accounts";
import { canManagePrincipalRoles, currentUser, hasCurrentOrganizationRole } from "../lib/current-user";
import { me, org, type Principal, principals } from "../lib/store";
import { type Ctx, json } from "../router";
import {
	changeMemberExpirations,
	clearContactDetails,
	groupOrganizations,
	contactDetails,
	customAttributes,
	expirationSettings,
	expirationsForPrincipals,
	forgetGroup,
	managers,
	memberExpirations,
	modifyManagers,
	setContactDetails,
	setCustomAttributes,
	setExpirationSettings,
} from "./_multipass-group-settings";
import { organizationRolesMap, workflowsById } from "./_org-roles";
import { allRoleSetsForContexts, isKnownCustomOrBuiltInRole } from "./roles2";

export const toPrincipal = (principal: Principal) => {
	const [givenName, ...familyName] = principal.displayName.split(" ");
	return {
		id: principal.id,
		...(principal.type === "user"
			? { username: principal.username }
			: { name: principal.displayName }),
		attributes: {
			"multipass:realm": ["fossantir"],
			"multipass:given-name": [givenName],
			"multipass:family-name": [familyName.join(" ")],
			"multipass:email-address": [principal.email],
			"multipass:email:primary": [principal.email],
			"multipass:organization": [org.name],
			"multipass:organization-rid": [org.rid],
		},
	};
};

const EVERYONE_ID = "cddb1cdc-0eff-4dda-a2ff-80c7b405ac00";

const toGroupView = (
	id: string,
	name: string,
	description: string,
	realm = "palantir-internal-realm",
	extra: Record<string, string[]> = {},
) => ({
	id,
	name,
	attributes: {
		...extra,
		"multipass:realm": [realm],
		"multipass:organization": [org.name],
		"multipass:organization-rid": [org.rid],
		"multipass:description": [description],
	},
});

export const groups = async () => {
	const [list, extra] = await Promise.all([listGroups(), customAttributes()]);
	return [
		toGroupView(EVERYONE_ID, "Everyone", "All users in fossantir", "fossantir"),
		...await Promise.all(list.map(async (g) => {
			const organizations = await groupOrganizations(g.id);
			const group = toGroupView(g.id, g.name, g.description, undefined, extra[g.id]);
			if (organizations) {
				group.attributes["multipass:organization-rid"] = organizations;
				group.attributes["multipass:organization"] = organizations.map((rid) => rid === org.rid ? org.name : rid);
			}
			return group;
		})),
	];
};

const conjureError = (errorCode: string, errorName: string, status: number, parameters: Record<string, unknown> = {}) =>
	json({ errorCode, errorName, errorInstanceId: crypto.randomUUID(), parameters }, { status });

const failure = (e: unknown) => {
	if (!(e instanceof AccountError)) throw e;
	const code = e.status === 404 ? "NOT_FOUND" : e.status === 409 ? "CONFLICT" : "INVALID_ARGUMENT";
	return conjureError(code, `Multipass:${code}`, e.status, { message: e.message });
};

const userPrincipal = (u: User) =>
	toPrincipal({ id: u.id, username: u.username, displayName: u.displayName || u.username, email: u.email, type: "user" });

const resolvePrincipal = (id: string, allGroups: Awaited<ReturnType<typeof groups>>, allUsers: User[]) => {
	const group = allGroups.find((g) => g.id === id);
	if (group) return group;
	const account = allUsers.find((u) => u.id === id);
	if (account) return userPrincipal(account);
	const seed = principals.find((p) => p.id === id);
	if (seed) return toPrincipal(seed);
	return toPrincipal({ ...me, id });
};

const membersOf = (groupId: string, users: User[]) =>
	groupId === EVERYONE_ID ? users : users.filter((u) => u.groups.includes(groupId));

const groupsOf = (user: User | undefined) => [
	{ principalId: EVERYONE_ID, principalType: "GROUP" },
	...(user?.groups ?? []).map((principalId) => ({ principalId, principalType: "GROUP" })),
];

type Grant = { principalId: string; principalType: "USER" | "GROUP" };

const ids = (value: unknown) =>
	(Array.isArray(value) ? value : (value as { principalIds?: unknown; userIds?: unknown } | undefined)?.principalIds ?? [])
		.map((v: unknown) => (typeof v === "string" ? v : (v as { principalId?: string })?.principalId))
		.filter((v: unknown): v is string => typeof v === "string");

export const directory = async (
	{ req, path, method, body }: Ctx,
	user: { id: string },
) => {
	const rest = path.slice("/multipass/api".length);
	const admin = currentUser().isAdmin;
	const canManageGroups =
		admin || hasCurrentOrganizationRole("organization-group-administrator");
	const canManageUsers =
		admin || hasCurrentOrganizationRole("organization-user-administrator");
	if (rest === "/roles/v2/config" && method === "GET")
		return json({ workflows: workflowsById() });
	if (rest === "/roles/v2/allRoleSets" && method === "PUT") {
		const request = await body();
		return json({
			roleSets: await allRoleSetsForContexts(
				Array.isArray(request?.contexts) ? request.contexts : undefined,
				typeof request?.context === "string" ? request.context : undefined,
			),
		});
	}
	if (rest === "/roles/v2/all" && method === "GET")
		return json({ roles: organizationRolesMap });
	if (
		rest === "/organizations/role-grants" ||
		rest === "/organizations/role-grants/update"
	) {
		if (method !== "PUT") return undefined;
		const request = await body();
		if (request.organizationRid !== org.rid) return json({ principals: {} });
		if (rest.endsWith("/update")) {
			if (!admin) return conjureError("PERMISSION_DENIED", "Default:PermissionDenied", 403);
			const changes = request.changes as Record<
				string,
				{ principalsToAdd?: Grant[]; principalsToRemove?: Grant[] }
			>;
			for (const [id, change] of Object.entries(changes ?? {})) {
				if (!(await isKnownCustomOrBuiltInRole(id)))
					return conjureError("INVALID_ARGUMENT", "Default:InvalidArgument", 400);
				const toAdd = change.principalsToAdd ?? [];
				const toRemove = change.principalsToRemove ?? [];
				if ([...toAdd, ...toRemove].some((p) => p.principalId === EVERYONE_ID))
					return conjureError("INVALID_ARGUMENT", "Default:InvalidArgument", 400);
				if (
					id === "organization-administrator" &&
					toRemove.some((p) => p.principalType !== "GROUP" && p.principalId === currentUser().id)
				)
					return conjureError("CONFLICT", "Default:Conflict", 409, {
						message: "you can't remove your own admin access",
					});
				try {
					for (const p of toAdd) {
						await grantOrganizationRole(
							p.principalType === "GROUP" ? "GROUP" : "USER",
							p.principalId,
							id,
							currentUser().id,
						);
					}
					for (const p of toRemove) {
						await revokeOrganizationRole(
							p.principalType === "GROUP" ? "GROUP" : "USER",
							p.principalId,
							id,
						);
					}
				} catch (e) {
					return failure(e);
				}
			}
		}
		return json({ principals: await listOrganizationRoleGrants() });
	}
	if (
		rest === `/organizations/${org.rid}/administrator-types-migration-complete`
	)
		return json(true);
	if (rest === "/internal/principal/groups" && method === "POST") {
		const request = await body();
		const query =
			typeof request?.query === "string"
				? request.query.trim().toLowerCase()
				: "";
		return json({
			rows: (await groups())
				.filter((g) => g.name.toLowerCase().includes(query))
				.map((group) => ({ group, actions: [] })),
			nextPageToken: null,
		});
	}
	if (rest === "/internal/principal/group" && method === "POST") {
		const id = await body();
		const group = (await groups()).find((g) => g.id === id);
		return group
			? json({ group, actions: [] })
			: conjureErrorResponse("NOT_FOUND");
	}
	if (rest === "/administration/groups/bulk/load" && method === "POST") {
		const wanted = await body();
		return json((await groups()).filter((g) => wanted.includes(g.id)));
	}
	if (rest === "/administration/groups" && method === "POST") {
		if (!canManageGroups) return conjureError("PERMISSION_DENIED", "Default:PermissionDenied", 403);
		const request = await body();
		const description = request?.attributes?.["multipass:description"]?.[0] ?? "";
		try {
			const group = await createGroup(String(request?.groupName ?? request?.name ?? ""), String(description));
			await setCustomAttributes(group.id, request?.attributes ?? {});
			return json((await groups()).find((g) => g.id === group.id));
		} catch (e) {
			return failure(e);
		}
	}
	if (rest === "/administration/groups/bulk/delete" && method === "DELETE") {
		if (!canManageGroups) return conjureError("PERMISSION_DENIED", "Default:PermissionDenied", 403);
		const doomed = ids(await body()).filter((id) => id !== EVERYONE_ID);
		const known = await listGroups();
		if (doomed.some((id) => !canManagePrincipalRoles(known.find((g) => g.id === id)?.roles ?? [])))
			return conjureError("PERMISSION_DENIED", "Default:PermissionDenied", 403);
		for (const id of doomed) await deleteGroup(id);
		return new Response(null, { status: 204 });
	}
	if (
		(rest === "/administration/groups/bulk/members" && method === "POST") ||
		(rest === "/administration/groups/bulk/members/delete" && method === "DELETE")
	) {
		if (!canManageGroups) return conjureError("PERMISSION_DENIED", "Default:PermissionDenied", 403);
		const request = await body();
		const groupIds: string[] = Array.isArray(request?.groupIds) ? request.groupIds : [];
		const changed = ids(request);
		const known = await groups();
		if (groupIds.some((id) => !known.some((g) => g.id === id)))
			return conjureError("NOT_FOUND", "Default:NotFound", 404);
		if (groupIds.includes(EVERYONE_ID))
			return conjureError("INVALID_ARGUMENT", "Default:InvalidArgument", 400);
		const roleGroups = await listGroups();
		if (groupIds.some((id) => !canManagePrincipalRoles(roleGroups.find((g) => g.id === id)?.roles ?? [])))
			return conjureError("PERMISSION_DENIED", "Default:PermissionDenied", 403);
		const adding = method === "POST";
		const expirations: Record<string, Record<string, string>> = request?.expirations ?? {};
		try {
			for (const id of groupIds) {
				await changeMembers(id, adding ? changed : [], adding ? [] : changed);
				const set = Object.fromEntries(
					Object.entries(expirations[id] ?? {}).filter(([, v]) => typeof v === "string"),
				);
				await changeMemberExpirations(id, set, adding ? changed.filter((p) => !(p in set)) : changed);
			}
		} catch (e) {
			return failure(e);
		}
		return new Response(null, { status: 204 });
	}
	if (rest === "/administration/principals" && method === "POST") {
		const wanted = await body();
		if (!Array.isArray(wanted)) return json([]);
		const [allGroups, allUsers] = await Promise.all([groups(), listUsers()]);
		return json(
			wanted
				.filter((id): id is string => typeof id === "string" && id.length > 0)
				.map((id) => resolvePrincipal(id, allGroups, allUsers)),
		);
	}
	const principalPath = rest.match(/^\/administration\/principals\/([^/]+)$/);
	if (principalPath && method === "GET") {
		const [allGroups, allUsers] = await Promise.all([groups(), listUsers()]);
		return json(resolvePrincipal(decodeURIComponent(principalPath[1]), allGroups, allUsers));
	}
	if (rest === "/preregister/users/bulk" && method === "POST") {
		if (!canManageUsers) return conjureError("PERMISSION_DENIED", "Default:PermissionDenied", 403);
		const request = await body();
		try {
			const created: string[] = [];
			for (const entry of Array.isArray(request) ? request : []) {
				const email = entry?.attributes?.["multipass:email:primary"]?.[0] ?? "";
				created.push((await createUser({ username: String(entry?.entityName ?? ""), email })).id);
			}
			return json(created);
		} catch (e) {
			return failure(e);
		}
	}
	const userPath = rest.match(/^\/administration\/users\/([^/]+)$/);
	if (userPath && method === "DELETE") {
		if (!canManageUsers) return conjureError("PERMISSION_DENIED", "Default:PermissionDenied", 403);
		if (userPath[1] === currentUser().id)
			return conjureError("CONFLICT", "Default:Conflict", 409, { message: "you can't delete your own account" });
		const target = await getUser(userPath[1]);
		if (target && !canManagePrincipalRoles(target.roles))
			return conjureError("PERMISSION_DENIED", "Default:PermissionDenied", 403);
		try {
			await deleteUser(userPath[1]);
			return new Response(null, { status: 204 });
		} catch (e) {
			return failure(e);
		}
	}
	if (rest === "/me/groups") {
		const mine = groupsOf((await listUsers()).find((u) => u.id === user.id));
		return json({ groups: (await groups()).filter((g) => mine.some((m) => m.principalId === g.id)) });
	}
	if (
		rest === "/groups/memberships/immediate" ||
		rest === "/groups/memberships/all"
	) {
		const request = await body();
		const users = await listUsers();
		return json({
			groupsByPrincipalId: Object.fromEntries(
				(request.principalIds ?? []).map((id: string) => [id, groupsOf(users.find((u) => u.id === id))]),
			),
		});
	}
	if ((rest === "/groups/members/immediate" || rest === "/groups/members/all") && method === "PUT") {
		const request = await body();
		const users = await listUsers();
		const groupIds: string[] = Array.isArray(request?.groupIds) ? request.groupIds : [];
		const selected = groupIds.flatMap((id) => membersOf(id, users));
		return json({
			memberPrincipalIdsByGroupId: Object.fromEntries(groupIds.map((id) => [id, membersOf(id, users).map((u) => u.id)])),
			principals: [...new Map(selected.map((u) => [u.id, userPrincipal(u)])).values()],
		});
	}
	if ((rest === "/groups/memberships/immediate/on-behalf-of" || rest === "/groups/memberships/all/on-behalf-of") && method === "GET") {
		const principalId = req.headers.get("on-behalf-of")?.trim() || user.id;
		const mine = (await listUsers()).find((account) => account.id === principalId);
		return json({ groups: (await groups()).filter((group) => groupsOf(mine).some((item) => item.principalId === group.id)) });
	}
	if (rest === "/groups/update" && method === "POST") {
		if (!canManageGroups) return conjureError("PERMISSION_DENIED", "Default:PermissionDenied", 403);
		const request = await body();
		const id = String(request?.groupId ?? request?.id ?? "");
		const target = (await listGroups()).find((group) => group.id === id);
		if (!target) return conjureErrorResponse("NOT_FOUND");
		if (!canManagePrincipalRoles(target.roles))
			return conjureError("PERMISSION_DENIED", "Default:PermissionDenied", 403);
		try {
			await updateGroup(id, { name: request?.name ?? request?.groupName, description: request?.description ?? request?.attributes?.["multipass:description"]?.[0] });
			if (request?.attributes) await setCustomAttributes(id, request.attributes);
			return json((await groups()).find((group) => group.id === id));
		} catch (e) {
			return failure(e);
		}
	}
	if (
		(rest === "/administration/groups/bulk/members/immediate" || rest === "/administration/groups/bulk/members/all") &&
		method === "POST"
	) {
		const request = await body();
		const users = await listUsers();
		return json(
			Object.fromEntries(
				(request.groupIds ?? []).map((id: string) => [
					id,
					membersOf(id, users).map((u) => ({ principalId: u.id, principalType: "USER" })),
				]),
			),
		);
	}
	if (rest === "/groups/contact-details" && method === "PUT") {
		const request = await body();
		return json({ groupContactDetails: await contactDetails(request?.groupIds ?? []) });
	}
	if (rest === "/groups/member-expiration-settings" && method === "PUT") {
		const request = await body();
		return json({ groupMemberExpirationSettings: await expirationSettings(request?.groupIds ?? []) });
	}
	if (rest === "/groups/expirations/members" && method === "PUT") {
		const request = await body();
		const groupIds: string[] = request?.groupIds ?? [];
		return json({
			expirationsByGroupId: Object.fromEntries(
				await Promise.all(groupIds.map(async (id) => [id, { expirationsByPrincipalId: await memberExpirations(id) }])),
			),
		});
	}
	if (rest === "/groups/expirations/memberships" && method === "PUT") {
		const request = await body();
		const groupIds = (await listGroups()).map((g) => g.id);
		return json({ expirationsByPrincipalId: await expirationsForPrincipals(groupIds, request?.principalIds ?? []) });
	}
	const groupSetting = rest.match(/^\/groups\/(contact-details|member-expiration-settings)\/groups\/([^/]+)$/);
	if (groupSetting) {
		const [, kind, groupId] = groupSetting;
		if (!canManageGroups) return conjureError("PERMISSION_DENIED", "Default:PermissionDenied", 403);
		if (!(await groups()).some((g) => g.id === groupId)) return conjureError("NOT_FOUND", "Default:NotFound", 404);
		const stored = (await listGroups()).find((g) => g.id === groupId);
		if (!canManagePrincipalRoles(stored?.roles ?? []))
			return conjureError("PERMISSION_DENIED", "Default:PermissionDenied", 403);
		if (kind === "contact-details" && method === "DELETE") {
			await clearContactDetails(groupId);
			return new Response(null, { status: 204 });
		}
		if (method !== "PUT") return undefined;
		const request = await body();
		if (kind === "member-expiration-settings") {
			await setExpirationSettings(groupId, request);
			return new Response(null, { status: 204 });
		}
		if (!(await setContactDetails(groupId, request)))
			return conjureError("INVALID_ARGUMENT", "Default:InvalidArgument", 400);
		return new Response(null, { status: 204 });
	}
	const groupPath = rest.match(
		/^\/(?:administration\/)?groups\/([^/]+)(?:\/(members|users|member-managers|manager-managers|managers|name))?$/,
	);
	if (!groupPath) return undefined;
	const [, groupId, sub] = groupPath;
	const all = await groups();
	const group = all.find((g) => g.id === groupId);
	if (method === "GET") {
		if (!group) {
			if (!sub && !rest.startsWith("/administration/")) {
				const users = await listUsers();
				const account = users.find((u) => u.id === groupId);
				if (account)
					return json(
						toGroupView(
							account.id,
							account.displayName || account.username,
							account.email,
							"fossantir",
						),
					);
				const seed = principals.find((p) => p.id === groupId);
				if (seed)
					return json(
						toGroupView(seed.id, seed.displayName, seed.email, "fossantir"),
					);
			}
			return conjureErrorResponse("NOT_FOUND");
		}
		if (sub === "members" || sub === "users") return json((await membersOf(groupId, await listUsers())).map(userPrincipal));
		if (sub === "member-managers" || sub === "manager-managers") {
			const current = await managers(groupId);
			const wanted = sub === "member-managers" ? current.memberManagers : current.managerManagers;
			const allUsers = await listUsers();
			return json(wanted.map((id) => resolvePrincipal(id, all, allUsers)));
		}
		if (sub) return json([]);
		return json(group);
	}
	if (!canManageGroups) return conjureError("PERMISSION_DENIED", "Default:PermissionDenied", 403);
	if (!group) return conjureError("NOT_FOUND", "Default:NotFound", 404);
	if (groupId === EVERYONE_ID) return conjureError("INVALID_ARGUMENT", "Default:InvalidArgument", 400);
	const stored = (await listGroups()).find((g) => g.id === groupId);
	if (!canManagePrincipalRoles(stored?.roles ?? []))
		return conjureError("PERMISSION_DENIED", "Default:PermissionDenied", 403);
	try {
		if (!sub && method === "DELETE") {
			await deleteGroup(groupId);
			await forgetGroup(groupId);
			return new Response(null, { status: 204 });
		}
		if (!sub && method === "PUT") {
			const request = await body();
			const description = request?.["multipass:description"]?.[0] ?? request?.attributes?.["multipass:description"]?.[0];
			if (typeof description === "string") await updateGroup(groupId, { description });
			await setCustomAttributes(groupId, request?.attributes ?? request);
			return new Response(null, { status: 204 });
		}
		if (sub === "name" && method === "POST") {
			const request = await body();
			await updateGroup(groupId, { name: String(typeof request === "string" ? request : (request?.groupName ?? request?.name ?? "")) });
			return json(groupId);
		}
		if (sub === "managers" && method === "POST") {
			await modifyManagers(groupId, await body());
			return new Response(null, { status: 204 });
		}
		if (sub === "members" && (method === "POST" || method === "DELETE")) {
			const changed = ids(await body());
			await changeMembers(groupId, method === "POST" ? changed : [], method === "DELETE" ? changed : []);
			if (method === "DELETE") await changeMemberExpirations(groupId, {}, changed);
			return new Response(null, { status: 204 });
		}
	} catch (e) {
		return failure(e);
	}
	return undefined;
};
