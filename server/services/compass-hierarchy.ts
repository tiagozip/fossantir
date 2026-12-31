import { kvGet, kvSet, kvWriter } from "../db";
import { requireWrite } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { state as compassState, saveState, type RoleGrant } from "../lib/compass-state";
import { byRid, childrenOf, org, type Resource, resources, scheduleFlush } from "../lib/store";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { markingsOf } from "../lib/markings-enforce";
import { markingIdsOf, patchMarkings, refuseMarkingChange, refuseMarkingUse } from "../lib/marking-changes";
import { conflict, invalidArgument, resourceNotFound } from "../lib/conjure";
import { json, type Service } from "../router";
import { decorate, isTrashed, operationsFor } from "./compass";
import { applyGrantPatches, grantsOf, requireRoleChange } from "./compass-extras";

const prefix = "/compass/api/hierarchy/v2";
type Metadata = Record<string, Record<string, unknown>>;
const metadata = (await kvGet<Metadata>("compass", "hierarchy-v2")) ?? {};
const save = kvWriter("compass", "hierarchy-v2", () => metadata);
export const projectMetadata = (rid: string) => metadata[rid] ?? {};
export const setProjectMetadata = async (rid: string, value: Record<string, unknown>) => {
	metadata[rid] = value;
	await save();
};
const list = (value: unknown): string[] => {
	const input = value as Record<string, unknown> | null;
	const values = Array.isArray(value) ? value : input?.rids ?? input?.resourceRids ?? input?.namespaceRids ?? input?.enrollmentRids ?? input?.mavenGroups ?? input?.ids ?? input?.resources;
	return Array.isArray(values) ? values.filter((rid): rid is string => typeof rid === "string") : [];
};
const record = (rid: string) => {
	metadata[rid] ??= {};
	return metadata[rid];
};
const defaultRoleSets = { PROJECT: "compass", ONTOLOGY: "compass", MARKETPLACE_INSTALLATION: "compass", TELEMETRY: "compass", USE_CASE: "compass" };
const namespace = (res: Resource) => ({
	...metadata[res.rid],
	rid: res.rid,
	resource: decorate(res),
	owningOrganizations: [res.organization ?? org.rid],
	organizationDeletionPolicy: "DELETE_WITH_LAST_ORGANIZATION",
	settings: { roleSetsByRoleContext: metadata[res.rid]?.roleSetsByRoleContext ?? defaultRoleSets },
});
const project = (res: Resource) => ({
	...metadata[res.rid],
	resource: decorate(res),
	operations: operationsFor(res),
	namespaceRid: res.parent ?? "ri.compass.main.folder.home",
	organizationRids: metadata[res.rid]?.organizationRids ?? [],
	projectAccessMarkings: res.markings ?? [],
	displaySettings: metadata[res.rid]?.displaySettings ?? {},
	cbacMarkingConstraint: metadata[res.rid]?.cbacMarkingConstraint ?? { markingIds: [] },
	mandatoryMarkingConstraints: metadata[res.rid]?.mandatoryMarkingConstraints ?? [],
	defaultRoles: metadata[res.rid]?.defaultRoles ?? [],
	roleSets: metadata[res.rid]?.roleSets ?? [],
	markings: res.markings ?? [],
	resourceLevelRoleGrantsAllowed: metadata[res.rid]?.resourceLevelRoleGrantsAllowed ?? true,
	roleGrants: grantsOf(res.rid),
	isServiceProject: metadata[res.rid]?.isServiceProject === true,
	type: metadata[res.rid]?.isPrivate ? "PRIVATE" : "PUBLIC",
});
const enclosing = (rid: string, type: Resource["type"]) => {
	const seen = new Set<string>();
	let cur = byRid(rid);
	while (cur && !seen.has(cur.rid)) {
		seen.add(cur.rid);
		if (cur.type === type) return cur;
		cur = cur.parent ? byRid(cur.parent) : undefined;
	}
	return undefined;
};
const namespaceOf = (rid: string) => {
	const projectResource = enclosing(rid, "compass-project");
	if (projectResource?.parent) return byRid(projectResource.parent);
	return enclosing(rid, "compass-folder");
};
export const effectiveGrants = (rid: string) => {
	const result: RoleGrant[] = [];
	const seen = new Set<string>();
	let cur = byRid(rid);
	while (cur && !seen.has(cur.rid)) {
		seen.add(cur.rid);
		for (const grant of grantsOf(cur.rid)) {
			if (!result.some((item) => item.role === grant.role && item.principal.type === grant.principal.type && item.principal.id === grant.principal.id)) result.push(grant);
		}
		if (compassState.roleGrants[cur.rid]) break;
		cur = cur.parent ? byRid(cur.parent) : undefined;
	}
	return result;
};
const changeFields = new Set(["name", "alias", "description", "roleGrants", "markingIds", "organizationMarkingIds", "cbacContainerMarkingIds", "cbacProjectMarkings", "projectAccessRequestConfigurationUpdate", "roleSetUpdates"]);
export const settingsOf = (input: Record<string, unknown>) =>
	Object.fromEntries(Object.entries(input).filter(([key, value]) => value !== undefined && !changeFields.has(key) && !key.endsWith("Patches")));
const blockGroups = (rid: string, patches: unknown) => {
	const configuration = record(rid).accessRequestConfiguration as { groupsBlockedFromAccessRequests?: string[] } | undefined;
	const groups = new Set(configuration?.groupsBlockedFromAccessRequests ?? []);
	for (const patch of Array.isArray(patches) ? patches : []) {
		if (typeof patch?.groupId !== "string") continue;
		if (patch.patchOperation === "REMOVE") groups.delete(patch.groupId);
		else groups.add(patch.groupId);
	}
	record(rid).accessRequestConfiguration = { groupsBlockedFromAccessRequests: [...groups] };
};
export const updateContainer = async (res: Resource, input: Record<string, any>) => {
	const { rid } = res;
	const name = input.name ?? input.alias;
	if (name !== undefined) {
		if (typeof name !== "string" || !name.trim() || name.includes("/") || name.trim() === "." || name.trim() === "..") return invalidArgument("Compass:IllegalName");
		if (res.parent && childrenOf(res.parent).some((item) => item.rid !== rid && item.name === name.trim() && !isTrashed(item))) return conflict("Compass:DuplicateName", { name });
	}
	if (Array.isArray(input.roleGrantPatches) && input.roleGrantPatches.length) await requireRoleChange(rid);
	const container = input.cbacProjectMarkings;
	const current = Array.isArray(input.markingIds) ? markingIdsOf(input.markingIds) : (res.markings ?? []);
	const previous = markingIdsOf(record(rid).cbacContainerMarkingIds);
	const classified = Array.isArray(container?.cbacContainerMarkings)
		? markingIdsOf(current.filter((id) => !previous.includes(id)), container.cbacContainerMarkings)
		: current;
	const markings = patchMarkings(classified, input.markingPatches, input.organizationMarkingPatches);
	const refused = await refuseMarkingChange(res, markings);
	if (refused) return refused;
	const at = record(rid);
	Object.assign(at, settingsOf(input));
	if (Array.isArray(container?.cbacContainerMarkings)) at.cbacContainerMarkingIds = markingIdsOf(container.cbacContainerMarkings);
	if (container?.cbacMarkingConstraint) at.cbacMarkingConstraint = container.cbacMarkingConstraint;
	const constraint = input.mandatoryMarkingConstraintPatches;
	if (constraint?.type) {
		const stored = (at.mandatoryMarkingConstraints as Array<{ type: string; markingIds: string[] }> | undefined)?.find((item) => item.type === constraint.type);
		at.mandatoryMarkingConstraints = constraint.type === "NONE" ? [] : [{ type: constraint.type, markingIds: patchMarkings(stored?.markingIds ?? [], constraint.markingPatches) }];
	}
	if (input.projectAccessRequestConfigurationUpdate) blockGroups(rid, input.projectAccessRequestConfigurationUpdate.groupsBlockedFromAccessRequestsPatches);
	for (const [context, update] of Object.entries((input.roleSetUpdates ?? {}) as Record<string, { targetRoleSet?: string }>))
		if (update?.targetRoleSet) at.roleSetsByRoleContext = { ...defaultRoleSets, ...(at.roleSetsByRoleContext as object | undefined), [context]: update.targetRoleSet };
	res.markings = markings;
	if (typeof name === "string") res.name = name.trim();
	if (typeof input.description === "string") res.description = input.description;
	if (Array.isArray(input.roleGrantPatches) && input.roleGrantPatches.length) {
		applyGrantPatches(rid, input.roleGrantPatches);
		await saveState();
	}
	res.updatedAt = new Date().toISOString();
	scheduleFlush();
	await save();
	return undefined;
};
const create = async (input: Record<string, unknown>, type: Resource["type"], service = false) => {
	const name = typeof input.name === "string" ? input.name.trim() : typeof input.alias === "string" ? input.alias.trim() : "";
	const parentRid = type === "compass-project" ? input.namespaceRid : input.parentRid ?? "ri.compass.main.folder.0";
	const parent = typeof parentRid === "string" ? byRid(parentRid) : undefined;
	if (!name || name.includes("/") || name === "." || name === "..") return invalidArgument("Compass:IllegalName", { name });
	if (!parent || parent.type !== "compass-folder") return resourceNotFound("Compass:NotFound", { rid: parentRid });
	if (childrenOf(parent.rid).some((res) => res.name === name && !isTrashed(res))) return conflict("Compass:DuplicateName", { name });
	const rid = type === "compass-project" && typeof input.projectRid === "string" ? input.projectRid : `ri.compass.main.folder.${crypto.randomUUID()}`;
	if (byRid(rid)) return conflict("Compass:DuplicateName", { rid });
	await requireWrite(parent.rid);
	const markings = markingIdsOf(input.organizationMarkingIds, input.markingIds, input.cbacContainerMarkingIds);
	const refused = await refuseMarkingUse(markings);
	if (refused) return refused;
	const grants = Object.entries((input.roleGrants ?? {}) as Record<string, Array<{ id: string; type: RoleGrant["principal"]["type"] }>>).flatMap(([role, principals]) =>
		Array.isArray(principals) ? principals.map((principal) => ({ role, principal })) : [],
	);
	const now = new Date().toISOString();
	const res: Resource = { rid, name, type, parent: parent.rid, createdBy: currentUser().id, createdAt: now, updatedAt: now, description: typeof input.description === "string" ? input.description : "", markings };
	resources.push(res);
	scheduleFlush();
	metadata[rid] = { ...settingsOf(input), ...(input.cbacContainerMarkingIds ? { cbacContainerMarkingIds: markingIdsOf(input.cbacContainerMarkingIds) } : {}), ...(service ? { isServiceProject: true } : {}), namespaceRid: parent.rid, ...(type === "compass-folder" ? { owningEnrollmentRid: input.owningEnrollmentRid ?? enrollmentRid } : {}) };
	await save();
	if (grants.length) {
		compassState.roleGrants[rid] = grants;
		await saveState();
	}
	return json(type === "compass-project" ? project(res) : namespace(res));
};

export const compassHierarchy: Service = {
	name: "compass-hierarchy-v2",
	prefix,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(prefix.length);
		if (method === "POST" && rest === "/generate-project-rid") {
			const rid = `ri.compass.main.folder.${crypto.randomUUID()}`;
			await kvSet("compass-project-rid-reservations", rid, { generatedBy: currentUser().id, generatedAt: new Date().toISOString() });
			return json(rid);
		}
		if (method === "POST" && (rest === "/namespaces" || rest === "/namespaces-in-enrollment" || rest === "/projects" || rest === "/service-projects")) {
			const input = await body();
			return create(input ?? {}, rest.includes("projects") ? "compass-project" : "compass-folder", rest === "/service-projects");
		}
		if (method === "POST" && rest === "/batch/namespace-rids-by-maven-group") {
			const input = await body();
			return json({ namespaceRidsByMavenGroup: Object.fromEntries(list(input).map((group) => [group, resources.filter((res) => res.type === "compass-folder" && metadata[res.rid]?.mavenGroup === group).map((res) => res.rid)])) });
		}
		if (method === "POST" && rest === "/batch/namespace/maven-group-prefix-for-enrollments") {
			const input = await body();
			return json({ namespaceMavenGroupPrefixesForEnrollments: Object.fromEntries(list(input).flatMap((rid) => {
				const res = resources.find((item) => metadata[item.rid]?.owningEnrollmentRid === rid && typeof metadata[item.rid]?.mavenGroupPrefix === "string");
				return res ? [[rid, { mavenGroupPrefix: metadata[res.rid].mavenGroupPrefix }]] : [];
			})) });
		}
		if (method === "PUT" && (rest === "/batch/namespaces/quota" || rest === "/batch/namespaces/resources")) {
			const input = await body();
			const rids = list(input);
			return json(Object.fromEntries(rids.flatMap((rid) => {
				if (rest.endsWith("/resources")) {
					const res = namespaceOf(rid);
					return res ? [[rid, res.rid]] : [];
				}
				const namespaces = resources.filter((res) => res.type === "compass-folder" && metadata[res.rid]?.owningEnrollmentRid === rid);
				if (rid !== enrollmentRid && !namespaces.length) return [];
				return [[rid, { namespaceCount: namespaces.length, namespaceLimit: typeof metadata[rid]?.namespaceLimit === "number" ? metadata[rid].namespaceLimit : 100 }]];
			})));
		}
		if ((method === "PUT" || method === "POST") && (rest === "/batch/namespaces" || rest === "/batch/namespaces/include-trash")) {
			const input = await body();
			return json(Object.fromEntries(list(input).flatMap((rid) => {
				const res = byRid(rid);
				return res?.type === "compass-folder" ? [[rid, namespace(res)]] : [];
			})));
		}
		if (method === "PUT" && (rest === "/batch/projects" || rest === "/batch/projects-v3")) {
			const input = await body();
			return json(Object.fromEntries(list(input).flatMap((rid) => {
				const res = byRid(rid);
				return res?.type === "compass-project" ? [[rid, project(res)]] : [];
			})));
		}
		if (method === "PUT" && (rest === "/batch/resources/projects" || rest === "/batch/resources/enrollments")) {
			const input = await body();
			return json(Object.fromEntries(list(input).flatMap((rid) => {
				if (!byRid(rid)) return [];
				if (rest.endsWith("/projects")) {
					const res = enclosing(rid, "compass-project");
					return res ? [[rid, res.rid]] : [];
				}
				const res = namespaceOf(rid);
				return [[rid, res && typeof metadata[res.rid]?.owningEnrollmentRid === "string" ? metadata[res.rid].owningEnrollmentRid : enrollmentRid]];
			})));
		}
		if (method === "POST" && rest === "/roles/all") {
			const input = await body();
			return json(Object.fromEntries(list(input).flatMap((rid) => byRid(rid) ? [[rid, grantsOf(rid)]] : [])));
		}
		if (method === "PUT" && (rest === "/roles/effective/grants" || rest === "/roles/effective/principals")) {
			const input = await body();
			const rids = list(input);
			const principals = Array.isArray(input?.principals) ? input.principals : [{ type: "USER", id: currentUser().id }];
			return json(rest.endsWith("/grants") ? { effectiveRoleGrants: Object.fromEntries(rids.flatMap((rid) => byRid(rid) ? [[rid, effectiveGrants(rid)]] : [])) } : { effectiveRoles: Object.fromEntries(rids.flatMap((rid) => byRid(rid) ? [[rid, [...new Set(effectiveGrants(rid).filter((grant) => grant.principal.type === "EVERYONE" || principals.some((principal: RoleGrant["principal"]) => principal.type === grant.principal.type && principal.id === grant.principal.id)).map((grant) => grant.role))]]] : [])) });
		}
		const marking = rest.match(/^\/projects\/([^/]+)\/all-conjunctive-markings$/);
		if (marking && method === "GET") {
			const res = byRid(decodeURIComponent(marking[1]));
			if (res?.type !== "compass-project") return resourceNotFound("Compass:NotFound");
			const inProject = resources.filter((item) => enclosing(item.rid, "compass-project")?.rid === res.rid);
			return json([...new Set(inProject.flatMap((item) => markingsOf(item.rid)))]);
		}
		const remove = rest.match(/^\/projects\/([^/]+)\/remove-deleted-organization-markings$/);
		if (remove && method === "PUT") {
			const res = byRid(decodeURIComponent(remove[1]));
			if (res?.type !== "compass-project") return resourceNotFound("Compass:NotFound");
			const stored = await kvGet<{ markings: Array<{ id: string; isDeleted: boolean }> }>("multipass-markings", "state");
			const deleted = new Set((stored?.markings ?? []).filter((item) => item.isDeleted).map((item) => item.id));
			res.markings = (res.markings ?? []).filter((rid) => !deleted.has(rid));
			res.updatedAt = new Date().toISOString();
			scheduleFlush();
			return json(project(res));
		}
		const access = rest.match(/^\/project-access-request-configuration\/([^/]+)$/);
		if (access && method === "PUT") {
			const rid = decodeURIComponent(access[1]);
			const res = byRid(rid);
			if (res?.type !== "compass-project") return resourceNotFound("Compass:NotFound");
			const input = await body();
			blockGroups(rid, input?.groupsBlockedFromAccessRequestsPatches);
			await save();
			return json(project(res));
		}
		const fs = rest.match(/^\/namespaces\/([^/]+)\/fileSystemId$/);
		if (fs && method === "PUT") {
			const rid = decodeURIComponent(fs[1]);
			const res = byRid(rid);
			if (res?.type !== "compass-folder") return resourceNotFound("Compass:NotFound");
			const fileSystemId = await body();
			if (typeof fileSystemId !== "string" || !fileSystemId.trim()) return invalidArgument();
			record(rid).fileSystemId = fileSystemId;
			await save();
			return json(namespace(res));
		}
		const update = rest.match(/^\/(namespaces|projects|service-projects)\/([^/]+)$/);
		if (update && method === "PUT") {
			const rid = decodeURIComponent(update[2]);
			const res = byRid(rid);
			if (!res || res.type !== (update[1] === "namespaces" ? "compass-folder" : "compass-project")) return resourceNotFound("Compass:NotFound");
			const refused = await updateContainer(res, (await body()) ?? {});
			if (refused) return refused;
			return json(res.type === "compass-project" ? project(res) : namespace(res));
		}
		return undefined;
	},
};
