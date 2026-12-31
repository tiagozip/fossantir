import { kvGet, kvSet, migrate, pg } from "../db";
import { AccountError, changeMembers, createGroup, deleteGroup, listGroups, listUsers, refreshPrincipals, setUserGroups } from "../lib/accounts";
import { conjureErrorResponse, invalidArgument, permissionDenied } from "../lib/conjure";
import { canManagePrincipalRoles, currentUser, hasCurrentOrganizationRole } from "../lib/current-user";
import { json, type Service } from "../router";

const prefix = "/ai-fde/api/group";
const edges = "group-interface-edges";
const tombstones = "group-interface-deleted";
const investigationGroups = "group-interface-investigation-groups";
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
const ids = (value: unknown): string[] => strings(Array.isArray(value) ? value : value && typeof value === "object" ? (value as Record<string, unknown>).groupIds ?? (value as Record<string, unknown>).groups ?? (value as Record<string, unknown>).ids : []);
const view = (group: Awaited<ReturnType<typeof listGroups>>[number]) => ({ id: group.id, name: group.name, description: group.description, memberCount: group.members.length });
const edgeList = async () => (await pg`select key, value from kv where namespace = ${edges}`).map((row) => ({ parent: row.key as string, children: strings((row.value as { children?: unknown }).children) }));
const childrenOf = (parent: string, links: Awaited<ReturnType<typeof edgeList>>, recurse: boolean) => {
	const seen = new Set<string>();
	const visit = (id: string) => {
		for (const child of links.find((link) => link.parent === id)?.children ?? []) {
			if (seen.has(child)) continue;
			seen.add(child);
			if (recurse) visit(child);
		}
	};
	visit(parent);
	return [...seen];
};
const memberIds = (groupId: string, groups: Awaited<ReturnType<typeof listGroups>>, links: Awaited<ReturnType<typeof edgeList>>, recurse: boolean) => [...new Set([groupId, ...(recurse ? childrenOf(groupId, links, true) : [])].flatMap((id) => groups.find((g) => g.id === id)?.members ?? []))];

const service: Service = {
	name: "group-interface",
	prefix,
	async handle({ path, method, url, body }) {
		const action = path.slice(prefix.length);
		if (!action) return undefined;
		const writes = method === "DELETE" || (method === "PUT" && ["/create-internal-groups", "/undelete-groups", "/add-users-to-groups", "/remove-users-from-groups"].includes(action)) || (method === "PUT" && /^\/membership\/group-group\/[^/]+$/.test(action));
		if (writes && !currentUser().isAdmin && !hasCurrentOrganizationRole("organization-group-administrator")) return permissionDenied();
		await migrate();
		const groups = await listGroups();
		const groupById = (id: string) => groups.find((g) => g.id === id);
		const links = (await edgeList()).filter((link) => groupById(link.parent)).map((link) => ({ ...link, children: link.children.filter(groupById) }));
		const groupViews = (selected: string[]) => selected.map(groupById).filter((g): g is typeof groups[number] => Boolean(g)).map(view);
		const manageable = (selected: string[]) =>
			selected.every((id) => {
				const group = groupById(id);
				if (!group) return true;
				if (group.orgAdmin && !currentUser().isAdmin) return false;
				return canManagePrincipalRoles(group.roles);
			});
		if (method === "PUT" && action === "/create-internal-groups") {
			const input = await body();
			const entries = Array.isArray(input) ? input : input?.groups ?? [];
			if (!Array.isArray(entries)) return invalidArgument();
			const created = [];
			for (const entry of entries) {
				const name = typeof entry === "string" ? entry : entry?.name ?? entry?.groupName;
				if (typeof name !== "string" || !name.trim()) return invalidArgument();
				const group = await createGroup(name, typeof entry?.description === "string" ? entry.description : "");
				if (entry?.inInvestigationAuthority === true) await kvSet(investigationGroups, group.id, { enabled: true });
				created.push(view(group));
			}
			return json(created);
		}
		if (method === "DELETE" && action === "/groups") {
			const selected = strings(url.searchParams.getAll("gid").flatMap((v) => v.split(",")));
			if (!manageable(selected)) return permissionDenied();
			for (const id of selected) {
				const group = groupById(id);
				if (!group) continue;
				await kvSet(tombstones, id, { name: group.name, description: group.description });
				await deleteGroup(id);
				await pg`delete from kv where namespace = ${edges} and key = ${id}`;
			}
			return json({ deletedGroupIds: selected });
		}
		if (method === "PUT" && action === "/undelete-groups") {
			const restored = [];
			for (const id of ids(await body())) {
				const old = await kvGet<{ name: string; description: string }>(tombstones, id);
				if (!old) continue;
				await pg`insert into groups (id, name, description) values (${id}, ${old.name}, ${old.description}) on conflict do nothing`;
				await pg`delete from kv where namespace = ${tombstones} and key = ${id}`;
				restored.push(id);
			}
			await refreshPrincipals();
			return json({ groupIds: restored });
		}
		if (method === "PUT" && ["/add-users-to-groups", "/remove-users-from-groups"].includes(action)) {
			const input = await body();
			const selected = ids(input);
			const users = strings(input?.userIds ?? input?.users ?? input?.principalIds);
			if (!manageable(selected)) return permissionDenied();
			for (const id of selected) await changeMembers(id, action === "/add-users-to-groups" ? users : [], action === "/remove-users-from-groups" ? users : []);
			return json({ groupIds: selected, userIds: users });
		}
		if (method === "PUT" && ["/load-groups", "/load-groups-v2", "/admin-load-groups"].includes(action)) return json({ groups: groupViews(ids(await body())) });
		if (method === "PUT" && action === "/group-count/load") return json({ countsByGroupId: Object.fromEntries(ids(await body()).map((id) => [id, memberIds(id, groups, links, true).length])) });
		if (method === "PUT" && action === "/search/groups") {
			const input = await body();
			const query = String(input?.query ?? "").toLowerCase();
			const offset = Math.max(0, Number(input?.pageStart ?? 0) || 0);
			const size = Math.max(0, Number(input?.pageSize ?? 100) || 100);
			const found = groups.filter((g) => g.name.toLowerCase().includes(query));
			return json({ values: found.slice(offset, offset + size).map((g) => ({ group: view(g) })), nextPageToken: offset + size < found.length ? String(offset + size) : null });
		}
		if (method === "GET" && action === "/invauth-groups") {
			const requested = url.searchParams.getAll("gid");
			const enabled = await pg`select key from kv where namespace = ${investigationGroups}`;
			return json({ groups: groupViews(enabled.map((row) => row.key as string).filter((id) => !requested.length || requested.includes(id))) });
		}
		const nested = action.match(/^\/membership\/group-group\/(?:member-groups\/|member-of-groups\/)?([^/]+)$/);
		if (nested) {
			const id = decodeURIComponent(nested[1]);
			if (method === "GET") {
				const selected = action.includes("member-of-groups/") ? links.filter((link) => link.children.includes(id)).map((link) => link.parent) : childrenOf(id, links, false);
				return json({ groups: groupViews(selected) });
			}
			if (method !== "PUT" && method !== "DELETE") return undefined;
			const selected = url.searchParams.getAll("gid").flatMap((v) => v.split(","));
			if (!manageable([id, ...selected])) return permissionDenied();
			if (!groupById(id) || selected.some((child) => !groupById(child) || child === id || childrenOf(child, links, true).includes(id))) return invalidArgument();
			const current = childrenOf(id, links, false);
			const next = method === "PUT" ? [...new Set([...current, ...selected])] : current.filter((child) => !selected.includes(child));
			await kvSet(edges, id, { children: next });
			return json({ groups: groupViews(next) });
		}
		const groupUsers = action.match(/^\/membership\/groups\/([^/]+)(\/all-users)?$/);
		if (groupUsers) {
			const id = decodeURIComponent(groupUsers[1]);
			if (groupUsers[2] && method === "DELETE") {
				if (!manageable([id])) return permissionDenied();
				await changeMembers(id, [], groupById(id)?.members ?? []);
				return json({ groupId: id });
			}
			if (method === "GET") return json({ users: (await listUsers()).filter((user) => memberIds(id, groups, links, url.searchParams.get("recurseGroupHierarchy") !== "false").includes(user.id) && (url.searchParams.get("includeDisabled") === "true" || user.status === "active")) });
		}
		const userGroups = action.match(/^\/membership\/users\/([^/]+)(\/all-groups)?$/);
		if (userGroups) {
			const id = decodeURIComponent(userGroups[1]);
			if (userGroups[2] && method === "DELETE") {
				if (!manageable(groups.filter((group) => group.members.includes(id)).map((group) => group.id))) return permissionDenied();
				await setUserGroups(id, []);
				return json({ userId: id });
			}
			if (method === "GET") return json({ groups: groupViews(groups.filter((group) => memberIds(group.id, groups, links, url.searchParams.get("recurseGroupHierarchy") !== "false").includes(id)).map((g) => g.id)) });
		}
		if (method === "PUT" && action === "/membership/users") {
			const input = await body();
			const selected = strings(Array.isArray(input) ? input : input?.userIds);
			return json({ groupsByUserId: Object.fromEntries(selected.map((id) => [id, groupViews(groups.filter((g) => memberIds(g.id, groups, links, url.searchParams.get("recurseGroupHierarchy") !== "false").includes(id)).map((g) => g.id))])) });
		}
		return undefined;
	},
};

export default {
	name: service.name,
	prefix,
	async handle(ctx) {
		try {
			return await service.handle(ctx);
		} catch (error) {
			if (!(error instanceof AccountError)) throw error;
			return conjureErrorResponse(error.status === 404 ? "NOT_FOUND" : error.status === 409 ? "CONFLICT" : "INVALID_ARGUMENT");
		}
	},
} satisfies Service;
