import { kvGet, kvSet, pg } from "../db";
import { assertAccess, createOrganization, listOrganizations, updateOrganization, visibilityFor } from "../lib/access";
import { state, saveState, tagsOf, userFavorites } from "../lib/compass-state";
import { currentUser, hasCurrentOrganizationRole } from "../lib/current-user";
import { byRid, childrenOf, org, resources, scheduleFlush, type Resource } from "../lib/store";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { markingIdsOf, patchMarkings, refuseMarkingChange, refuseMarkingUse } from "../lib/marking-changes";
import { json, type Service } from "../router";
import { decorate, isTrashed, operationsFor } from "./compass";
import { addProjectImports, applyGrantPatches, grantsOf } from "./compass-extras";
import { projectMetadata, setProjectMetadata, settingsOf, updateContainer } from "./compass-hierarchy";

const prefix = "/compass/api";
const list = (value: unknown): string[] => {
	const input = value as Record<string, unknown> | null;
	const raw = Array.isArray(value) ? value : input?.rids ?? input?.resourceRids ?? input?.projectRids ?? input?.requests ?? input?.resources;
	return Array.isArray(raw) ? raw.flatMap((item) => typeof item === "string" ? [item] : typeof item?.resourceRid === "string" ? [item.resourceRid] : []) : [];
};
const projectOf = (rid: string): Resource | undefined => {
	const seen = new Set<string>();
	for (let res = byRid(rid); res && !seen.has(res.rid); res = res.parent ? byRid(res.parent) : undefined) {
		seen.add(res.rid);
		if (res.type === "compass-project") return res;
	}
};
const projectInfo = async (res: Resource) => {
	const meta = projectMetadata(res.rid);
	const contactInformation = await kvGet("compass-project-contact", res.rid);
	return { ...meta, resource: decorate(res), contactInformation: contactInformation ?? null, namespaceRid: res.parent, organizationRids: meta.organizationRids ?? [res.organization ?? org.rid], operations: operationsFor(res), roleGrants: grantsOf(res.rid), isServiceProject: meta.isServiceProject ?? false, type: meta.isPrivate ? "PRIVATE" : "PUBLIC", roleSets: meta.roleSets ?? [] };
};
const liveProjects = async () => {
	const visible = await visibilityFor();
	return resources.filter((res) => res.type === "compass-project" && !isTrashed(res) && visible(res.rid));
};
const inOrg = (res: Resource, rid: string) => (res.organization ?? org.rid) === rid;
const organization = async (rid: string) => {
	const base = listOrganizations().find((entry) => entry.rid === rid);
	if (!base) return undefined;
	return { ...base, ...((await kvGet<Record<string, unknown>>("compass-organization-info", rid)) ?? {}), rid, name: base.name };
};
const namespaceOrganization = async (rid: string, namespaceRid: string | null | undefined, visible: (rid: string) => boolean) => {
	const namespace = byRid(namespaceRid ?? "ri.compass.main.folder.0");
	if (!namespace || !visible(namespace.rid)) return undefined;
	return { ...(await organization(rid)), resource: decorate(namespace) };
};
const organizationsAndProjects = async () => {
	const visible = await visibilityFor();
	const groups = new Map<string, { organizationRid: string; namespaceRid: string; projects: Resource[] }>();
	const groupOf = (organizationRid: string, namespaceRid: string) => {
		const key = `${organizationRid} ${namespaceRid}`;
		const group = groups.get(key) ?? { organizationRid, namespaceRid, projects: [] };
		groups.set(key, group);
		return group;
	};
	for (const res of resources) {
		const isNamespace = res.type === "compass-folder" && (res.rid === "ri.compass.main.folder.0" || res.rid === "ri.compass.main.folder.home" || projectMetadata(res.rid).owningEnrollmentRid);
		if (isNamespace && !isTrashed(res)) groupOf(res.organization ?? org.rid, res.rid);
	}
	for (const res of await liveProjects()) groupOf(res.organization ?? org.rid, res.parent ?? "ri.compass.main.folder.0").projects.push(res);
	const values = await Promise.all([...groups.values()].map(async (group) => ({
		organization: await namespaceOrganization(group.organizationRid, group.namespaceRid, visible),
		projects: await Promise.all(group.projects.map(projectInfo)),
	})));
	return { values: values.filter((value) => value.organization) };
};
const sortKeys: Record<string, (res: Resource) => string> = {
	NAME: (res) => res.name.toLowerCase(),
	LAST_MODIFIED: (res) => res.updatedAt,
	RID: (res) => res.rid,
};
const hasDirectGrant = (rid: string, wanted: Record<string, unknown>) => {
	const principals = Object.keys(wanted);
	if (!principals.length) return true;
	return grantsOf(rid).some(({ role, principal }) => {
		if (!principals.includes(principal.id)) return false;
		const roles = wanted[principal.id];
		return !Array.isArray(roles) || !roles.length || roles.includes(role);
	});
};
const CHANGE_PERMISSIONS = "compass:change-resource-permission";
const hasGrantPatches = (patches: unknown) => Array.isArray(patches) && patches.length > 0;
const requirePermissionChange = (rid: string) => assertAccess(rid, CHANGE_PERMISSIONS);
const organizationAdmin = () => hasCurrentOrganizationRole("organization-administrator");
const missing = (rid: string) => resourceNotFound("Compass:NotFound", { rid });
const page = (values: unknown[], url: URL) => {
	const start = Math.max(0, Number(url.searchParams.get("pageToken") ?? 0) || 0);
	const size = Math.max(1, Number(url.searchParams.get("pageSize") ?? values.length) || values.length || 1);
	return { values: values.slice(start, start + size), nextPageToken: start + size < values.length ? String(start + size) : null };
};

export const compassOrganizationProject: Service = {
	name: "compass-organization-project",
	prefix,
	handle: async ({ path, method, body, url }) => {
		const rest = path.slice(prefix.length);
		if (rest === "/hierarchy/organizations" && method === "POST") {
			if (!organizationAdmin()) return permissionDenied();
			const input = await body();
			if (typeof input?.name !== "string" || !input.name.trim()) return invalidArgument();
			const created = createOrganization(input.name.trim());
			await kvSet("compass-organization-info", created.rid, { ...input, name: created.name });
			return json(await organization(created.rid));
		}
		if (rest === "/hierarchy/organizations" && method === "GET") return json(await Promise.all(listOrganizations().map((entry) => organization(entry.rid))));
		if (rest === "/hierarchy/organization-rids" && method === "GET") {
			const stored = await kvGet<{ entries: Array<[string, unknown]> }>("fossantir-organizations", "state");
			return json([...new Set([org.rid, ...(stored?.entries ?? []).map(([rid]) => rid)])]);
		}
		if (rest === "/batch/hierarchy/organizations" && method === "POST") {
			return json(Object.fromEntries((await Promise.all(list(await body()).map(async (rid) => [rid, await organization(rid)] as const))).filter(([, value]) => value)));
		}
		if (rest === "/batch/hierarchy/projects" && method === "POST") {
			const visible = await visibilityFor();
			return json(Object.fromEntries((await Promise.all(list(await body()).map(async (rid) => {
				const res = projectOf(rid);
				if (!res || !visible(res.rid)) return [];
				return [[rid, { organization: await namespaceOrganization(res.organization ?? org.rid, res.parent, visible), project: await projectInfo(res) }]];
			}))).flat()));
		}
		if (rest === "/hierarchy/organizations/all-projects" && method === "GET") return json(await organizationsAndProjects());
		const orgPath = rest.match(/^\/hierarchy\/organizations\/([^/]+)(?:\/(project-rids|projects))?$/);
		if (orgPath) {
			const rid = decodeURIComponent(orgPath[1]);
			const found = await organization(rid);
			if (!found) return missing(rid);
			if (orgPath[2] === "project-rids" && method === "GET") return json((await liveProjects()).filter((res) => inOrg(res, rid)).map((res) => res.rid));
			if (orgPath[2] === "projects" && method === "GET") return json(await Promise.all((await liveProjects()).filter((res) => inOrg(res, rid)).map(projectInfo)));
			if (!orgPath[2] && method === "GET") return json(found);
			if (!orgPath[2] && method === "POST") {
				if (!organizationAdmin()) return permissionDenied();
				const input = await body();
				if (input?.name !== undefined && (typeof input.name !== "string" || !input.name.trim())) return invalidArgument();
				if (input?.name && !updateOrganization(rid, input.name.trim())) return invalidArgument();
				await kvSet("compass-organization-info", rid, { ...found, ...input });
				return json(await organization(rid));
			}
		}
		if (rest === "/hierarchy/projects" || rest === "/hierarchy/service-projects") {
			if (method !== "POST") return undefined;
			const input = await body();
			const parent = byRid(input?.namespaceRid);
			if (!parent || parent.type !== "compass-folder" || typeof input?.name !== "string" || !input.name.trim() || input.name.includes("/") || input.name.trim() === "." || input.name.trim() === "..") return invalidArgument();
			if (input.organizationRid && !listOrganizations().some((entry) => entry.rid === input.organizationRid)) return missing(input.organizationRid);
			if (childrenOf(parent.rid).some((child) => child.name === input.name.trim() && !isTrashed(child))) return invalidArgument("Compass:DuplicateName");
			const rid = typeof input.projectRid === "string" ? input.projectRid : `ri.compass.main.folder.${crypto.randomUUID()}`;
			if (byRid(rid)) return invalidArgument("Compass:DuplicateName");
			const hasRoleGrants = input.roleGrants && typeof input.roleGrants === "object" && Object.keys(input.roleGrants).length > 0;
			if (hasRoleGrants) await requirePermissionChange(parent.rid);
			const markings = markingIdsOf(input.markingIds, input.organizationMarkingIds, input.cbacContainerMarkingIds);
			const refused = await refuseMarkingUse(markings);
			if (refused) return refused;
			const now = new Date().toISOString();
			const res: Resource = { rid, type: "compass-project", name: input.name.trim(), description: input.description ?? "", parent: parent.rid, organization: input.organizationRid ?? parent.organization ?? org.rid, markings, createdBy: currentUser().id, createdAt: now, updatedAt: now };
			resources.push(res);
			scheduleFlush();
			await setProjectMetadata(rid, { ...settingsOf(input), ...(input.cbacContainerMarkingIds ? { cbacContainerMarkingIds: markingIdsOf(input.cbacContainerMarkingIds) } : {}), isServiceProject: rest === "/hierarchy/service-projects" });
			if (hasRoleGrants) {
				state.roleGrants[rid] = Object.entries(input.roleGrants as Record<string, Array<{ id: string; type: "USER" | "GROUP" | "EVERYONE" }>>).flatMap(([role, principals]) => Array.isArray(principals) ? principals.map((principal) => ({ role, principal })) : []);
				await saveState();
			}
			return json(await projectInfo(res));
		}
		if (rest === "/batch/projectFileSystemId" && method === "POST") return json({ ridToFileSystemId: Object.fromEntries(list(await body()).flatMap((rid) => { const fs = projectMetadata(rid).fileSystemId; return projectOf(rid) && typeof fs === "string" ? [[rid, fs]] : []; })) });
		if (rest === "/convertExistingProjects" && method === "POST") {
			const input = await body();
			const selected = list(input);
			const converted = selected.filter((rid) => byRid(rid)?.type === "compass-project");
			if (url.searchParams.get("isDryRun") !== "true") for (const rid of converted) await setProjectMetadata(rid, { ...projectMetadata(rid), converted: true });
			return json({ convertedProjectRids: converted });
		}
		if (rest === "/hierarchy/projects/favorites" && method === "GET") {
			const favorites = userFavorites();
			return json(await Promise.all((await liveProjects()).filter((res) => res.rid in favorites).map(projectInfo)));
		}
		if (rest === "/hierarchy/projects/scope" && method === "POST") return json(Object.fromEntries(list(await body()).map((rid) => [rid, projectOf(rid)?.rid ?? null])));
		if (rest === "/ui/batch/resources/location" && method === "POST") return json(Object.fromEntries(list(await body()).flatMap((rid) => { const res = byRid(rid); const chain: Resource[] = [];
			const seen = new Set<string>();
			for (let at = res; at && !seen.has(at.rid); at = at.parent ? byRid(at.parent) : undefined) { seen.add(at.rid); chain.unshift(at); }
			return res ? [[rid, { path: chain.map((item) => ({ ...decorate(item), type: item.type === "compass-project" ? "PROJECT" : "FOLDER" })), projectRid: projectOf(rid)?.rid ?? null }]] : []; })));
		if (rest === "/roleSets" && method === "PUT") return json({ resourceRoleSets: Object.fromEntries(list(await body()).filter((rid) => byRid(rid)).map((rid) => [rid, projectMetadata(rid).roleSets ?? []])) });
		if (rest === "/roles/v2/bulk" && method === "POST") {
			const input = await body();
			const updates = (Array.isArray(input?.updates) ? input.updates : []).filter((entry: { rid?: unknown }) => typeof entry?.rid === "string" && byRid(entry.rid));
			for (const entry of updates) if (hasGrantPatches(entry.grantPatches ?? entry.patches)) await requirePermissionChange(entry.rid);
			for (const entry of updates) applyGrantPatches(entry.rid, entry.grantPatches ?? entry.patches);
			await saveState();
			return new Response(null, { status: 204 });
		}
		const namespace = rest.match(/^\/hierarchy\/namespaces\/([^/]+)\/project-rids$/);
		if (namespace && method === "GET") {
			const rid = decodeURIComponent(namespace[1]);
			if (byRid(rid)?.type !== "compass-folder") return missing(rid);
			return json(page((await liveProjects()).filter((res) => res.parent === rid).map((res) => res.rid), url));
		}
		const projectPath = rest.match(/^\/hierarchy\/projects\/([^/]+)(?:\/(imports|scope))?$/);
		if (projectPath) {
			const rid = decodeURIComponent(projectPath[1]);
			const res = byRid(rid);
			if (res?.type !== "compass-project") return missing(rid);
			if (projectPath[2] === "scope" && method === "GET") return json({ projectRid: rid, namespaceRid: res.parent, organizationRid: res.organization ?? org.rid });
			if (projectPath[2] === "imports") {
				if (method === "POST") {
					const input = await body();
					addProjectImports(rid, list(input));
					await saveState();
					return json({ values: state.imports[rid] ?? [] });
				}
				if (method === "GET") return json({ values: (state.imports[rid] ?? []).flatMap((resourceRid) => {
					const imported = byRid(resourceRid);
					return imported ? [{ resourceRid, resource: decorate(imported) }] : [];
				}), nextPageToken: null });
			}
			if (!projectPath[2] && method === "GET") return json(await projectInfo(res));
			if (!projectPath[2] && method === "POST") {
				const refused = await updateContainer(res, (await body()) ?? {});
				if (refused) return refused;
				return json(await projectInfo(res));
			}
		}
		const contact = rest.match(/^\/contact-information\/([^/]+)$/);
		if (contact && (method === "PUT" || method === "DELETE")) {
			const rid = decodeURIComponent(contact[1]);
			if (byRid(rid)?.type !== "compass-project") return missing(rid);
			if (method === "DELETE") await pg`delete from kv where namespace = 'compass-project-contact' and key = ${rid}`;
			else await kvSet("compass-project-contact", rid, await body());
			return new Response(null, { status: 204 });
		}
		const resourceProject = rest.match(/^\/hierarchy\/resources\/([^/]+)\/project$/);
		if (resourceProject && method === "GET") {
			const res = projectOf(decodeURIComponent(resourceProject[1]));
			const visible = await visibilityFor();
			if (!res || !visible(res.rid)) return new Response(null, { status: 204 });
			return json({ organization: await namespaceOrganization(res.organization ?? org.rid, res.parent, visible), project: await projectInfo(res) });
		}
		const serviceProject = rest.match(/^\/hierarchy\/service-projects\/([^/]+)$/);
		if (serviceProject && method === "POST") {
			const rid = decodeURIComponent(serviceProject[1]);
			const res = byRid(rid);
			if (res?.type !== "compass-project") return missing(rid);
			const refused = await updateContainer(res, (await body()) ?? {});
			if (refused) return refused;
			await setProjectMetadata(rid, { ...projectMetadata(rid), isServiceProject: true });
			return json(await projectInfo(res));
		}
		const marking = rest.match(/^\/markings\/([^/]+)$/);
		if (marking && method === "POST") {
			const rid = decodeURIComponent(marking[1]);
			const res = byRid(rid);
			if (!res) return missing(rid);
			const markings = patchMarkings(res.markings ?? [], (await body())?.markingPatches);
			const refused = await refuseMarkingChange(res, markings);
			if (refused) return refused;
			res.markings = markings;
			scheduleFlush();
			return json(decorate(res));
		}
		const roles = rest.match(/^\/roles\/(?:service-projects\/)?([^/]+)(?:\/remove-disable-inherited-permissions)?$/);
		if (roles && method === "POST") {
			const rid = decodeURIComponent(roles[1]);
			if (!byRid(rid)) return missing(rid);
			const input = await body();
			await requirePermissionChange(rid);
			if (Array.isArray(input?.grantPatches ?? input?.roleGrantPatches)) applyGrantPatches(rid, input.grantPatches ?? input.roleGrantPatches);
			const previous = (await kvGet<Record<string, unknown>>("compass-role-inheritance", rid)) ?? {};
			const inheritance = rest.endsWith("/remove-disable-inherited-permissions") ? { disableInheritedPermissionsType: "NONE", disableInheritedPermissionsForPrincipals: [] } : { ...previous, disableInheritedPermissionsType: input?.disableInheritedPermissions ? "ALL" : "NONE", disableInheritedPermissionsForPrincipals: input?.disableInheritedPermissionsForPrincipals ?? previous.disableInheritedPermissionsForPrincipals ?? [] };
			await kvSet("compass-role-inheritance", rid, inheritance);
			await saveState();
			return json({ ...inheritance, grants: grantsOf(rid) });
		}
		if (rest === "/search/projects" && method === "POST") {
			const input = await body();
			const query = String(input?.query ?? "").toLowerCase();
			const organizationRids = list(input?.organizations);
			const tagRids = list(input?.tags);
			const filtered = (await liveProjects()).filter((res) =>
				res.name.toLowerCase().includes(query) &&
				(!organizationRids.length || organizationRids.includes(res.organization ?? org.rid)) &&
				(!tagRids.length || tagsOf(res.rid).some((tag) => tagRids.includes(tag.rid))) &&
				hasDirectGrant(res.rid, input?.directRoleGrantPrincipalIds ?? {}));
			const sortKey = sortKeys[input?.sort?.field];
			if (input?.sort && !sortKey) return invalidArgument();
			const direction = input?.sort?.direction === "DESC" ? -1 : 1;
			if (sortKey) filtered.sort((a, b) => direction * (sortKey(a).localeCompare(sortKey(b)) || a.rid.localeCompare(b.rid)));
			const start = Math.max(0, Number(input?.pageToken ?? 0) || 0);
			const size = Math.max(1, Number(input?.pageSize ?? 100) || 100);
			return json({ values: await Promise.all(filtered.slice(start, start + size).map(projectInfo)), nextPageToken: start + size < filtered.length ? String(start + size) : null });
		}
		return undefined;
	},
};
