import { kvGet, kvSet, pg } from "../db";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { projectTemplateRoute } from "../lib/compass-project-templates";
import { can } from "../lib/authz";
import { assertAccess, listOrganizations, readabilityFor, requireWrite } from "../lib/access";
import { currentUser } from "../lib/current-user";
import {
	collectionsOf,
	state as compassState,
	isFavorite,
	setFavorite,
	userFavorites,
	state,
	tagsOf,
} from "../lib/compass-state";
import {
	branchesOf,
	byRid,
	childrenOf,
	me,
	org,
	type Resource,
	resources,
	scheduleFlush,
} from "../lib/store";
import {
	conflict,
	invalidArgument,
	permissionDenied,
	resourceNotFound,
} from "../lib/conjure";
import { json, type Service } from "../router";
import { markingIdsOf, refuseMarkingUse } from "../lib/marking-changes";
import { indexedMatches } from "./compass-search-index";
import { catalogNames as branchNames, derivedOf as branchOf } from "./branch";
import shareLinkSvc from "./share-link-service";
import workspaceSvc from "./workspace";

import { installationResource } from "./marketplace-install";
import { registryActions } from "../lib/gotham-kinds";

const PREFIX = "/compass/api";

export const trashedRids = new Set<string>(
	(await kvGet<string[]>("compass", "trash")) ?? [],
);
export const isTrashed = (resource: Resource): boolean =>
	trashedRids.has(resource.rid) ||
	Boolean(
		resource.parent &&
			byRid(resource.parent) &&
			isTrashed(byRid(resource.parent) as Resource),
	);

const ROOT_RID = "ri.compass.main.folder.0";
const actionRegistry: Array<Record<string, unknown>> = [...JSON.parse(readFileSync(join(import.meta.dir, "..", "captured", "compass", "api", "registry", "actions__2387150.body"), "utf8")), ...registryActions];
const typeOfRid = (rid: string): Resource["type"] => {
	const raw = rid.split(".")[3];
	return (raw === "folder" ? "compass-folder" : raw === "project" ? "compass-project" : raw) as Resource["type"];
};
const validRid = (rid: string) => /^ri\.[\w-]+\.[\w-]*\.[\w-]+\.[\w.-]+$/.test(rid);
const ROOT_ALIAS_RID = "ri.compass.main.folder.root";
const isFolder = (resource: Resource | undefined): resource is Resource =>
	resource?.type === "compass-folder" || resource?.type === "compass-project";
const validName = (name: string) => Boolean(name && !name.includes("/") && name !== "." && name !== "..");
const siblingExists = (parent: string, name: string, except?: string) => childrenOf(parent).some((child) => child.rid !== except && child.name === name && !isTrashed(child));
const lookupRid = (rid: string | null | undefined) =>
	rid ? byRid(rid === ROOT_ALIAS_RID ? ROOT_RID : rid) : undefined;

export const operationsFor = (res: Resource) => {
	const base = [
		"compass:read-resource",
		"compass:write-resource",
		"compass:view-long-description",
		"compass:share-resource",
		"compass:share-link",
		"compass:open-resource-links",
		"compass:move-resource",
		"compass:edit-alias",
		"compass:deprecate-resource",
		"compass:promote-resource",
		"compass:delete",
		"compass:delete-non-project",
		"compass:delete-permanently",
		"compass:apply-markings",
		"compass:assume-markings",
		"compass:edit-contact-information",
		"compass:change-resource-permission",
		"compass:move-within-project",
		"compass:move-between-projects",
		"compass:move-into-project-with-different-file-system",
		"compass:view-hidden-resource",
		"compass:import-resource-from",
		"compass:import-resource-request",
		"compass:remove-imports",
		"compass:tags:change-resource-tags",
		"compass:tags:change-project-resource-tags",
		"compass:tags:change-non-project-resource-tags",
		"compass:tags:use-tag",
		"compass:tags:edit-tag",
		"foundry-sync:read-sync",
		"foundry-sync:modify-sync",
		"foundry-sync:create-sync",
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
	];
	if (res.type === "compass-folder" || res.type === "compass-project")
		base.push(
			"compass:create-project",
			"compass:create-autosave",
			"compass:import-resource-to",
			"data-health:manage-monitoring-view",
		);
	if (res.type === "compass-project")
		base.push(
			"compass:edit-project",
			"compass:delete-project",
			"compass:view-project-imports",
		);
	if (res.type === "container")
		base.push(
			"foundry-container-service:view-container",
			"foundry-container-service:edit-container",
		);
	return base;
};

export const chainToRoot = (res: Resource) => {
	const chain: Resource[] = [];
	let cur: Resource | undefined = res;
	while (cur) {
		chain.unshift(cur);
		cur = cur.parent ? byRid(cur.parent) : undefined;
	}
	return chain;
};

export const pathOf = (res: Resource) =>
	`/${chainToRoot(res)
		.filter((r) => r.rid !== ROOT_RID)
		.map((r) => r.name)
		.join("/")}`;

const namedAncestorsOf = (res: Resource) =>
	chainToRoot(res).map((r) => ({ rid: r.rid, name: r.name }));

const statusOf = (rid: string) => {
	if (compassState.statuses[rid] === "PROMOTED")
		return { type: "promotedResourceStatus", promotedResourceStatus: {} };
	if (compassState.statuses[rid] === "DEPRECATED")
		return {
			type: "deprecatedResourceStatus",
			deprecatedResourceStatus: compassState.deprecations[rid],
		};
	return null;
};

export const collectionView = (collection: {
	rid: string;
	name: string;
	description: string | null;
	created: unknown;
	modified: unknown;
	organizationMarkings: string[];
}) => ({
	rid: collection.rid,
	name: collection.name,
	description: collection.description,
	created: collection.created,
	modified: collection.modified,
	organizationMarkings: collection.organizationMarkings,
});

export const resourceMarkings = (res: Resource) =>
	(res.markings ?? []).map((id) => {
		const organization = listOrganizations().find(({ rid }) => rid.split(".").pop() === id);
		return {
			markingId: id,
			isOrganization: Boolean(organization),
			organizationRid: organization?.rid ?? null,
			disjunctiveInheritedConjunctively: false,
			isDirectlyApplied: true,
			marking: { id, __typename: "Marking" },
		};
	});

const typeUrlVariables = (res: Resource) => {
	if (res.type === "aip-skill")
		return {
			service: "aip-agents",
			type: "skill",
			resourceType: "aip-agents:skill",
		};
	if (res.type === "foundry-form")
		return {
			service: "fforms",
			type: "form",
			resourceType: "fforms:form",
		};
	return {};
};

export const decorate = (res: Resource) => {
	const branches = branchesOf(res.rid).map((branch) => ({
		name: branch.id,
		rid: branch.rid,
		urlVariables: {},
	}));
	const defaultBranch =
		res.type === "dataset"
			? (branches.find((b) => b.name === "master") ??
				branches[0] ?? {
					name: "master",
					rid: `ri.compass.main.branch.${res.rid.split(".").pop()}-master`,
					urlVariables: {},
				})
			: undefined;
	return {
		rid: res.rid,
		name: res.name,
		description: res.description ?? null,
		type:
			res.type === "compass-project"
				? "project"
				: res.type === "compass-folder"
					? "folder"
					: res.type,
		created: { time: res.createdAt, userId: res.createdBy },
		modified: { time: res.updatedAt, userId: res.createdBy },
		lastModified: res.updatedAt,
		path: pathOf(res),
		namedAncestors: namedAncestorsOf(res),
		isProject: res.type === "compass-project",
		directlyTrashed: trashedRids.has(res.rid),
		inTrash: isTrashed(res),
		isAutosave: Boolean(res.isAutosave),
		isHidden: Boolean(res.isHidden),
		isPreviewResource: false,
		isFrozen: false,
		favorite: isFavorite(res.rid),
		urlVariables: {
			"compass:isProject": String(res.type === "compass-project"),
			branchName: "master",
			...typeUrlVariables(res),
			...res.urlVariables,
			...(res.rid === "ri.compass.main.folder.home"
				? { "compass:folderType": "namespace" }
				: {}),
		},
		alias: compassState.aliases[res.rid] ?? "",
		branches,
		branchesCount: branches.length,
		defaultBranch,
		defaultBranchWithMarkings: defaultBranch
			? { branch: defaultBranch, markings: res.markings ?? [] }
			: undefined,
		status: statusOf(res.rid),
		operations: operationsFor(res),
		collections: collectionsOf(res.rid).map((collection) => collection.rid),
		namedCollections: collectionsOf(res.rid).map(collectionView),
		tags: tagsOf(res.rid).map((tag) => tag.rid),
		namedTags: tagsOf(res.rid),
		markings: resourceMarkings(res),
		organizationMarkings: res.markings ?? [],
		projectAccessMarkings: res.markings ?? [],
		classification: {},
		resourceLevelRoleGrantsAllowed: true,
	};
};

const home = () =>
	resources.find((r) => r.rid === "ri.compass.main.folder.home");

const resolvePath = (p: string | null) => {
	if (!p) return undefined;
	const clean = p.replace(/^\/+|\/+$/g, "");
	if (!clean) return byRid(ROOT_RID);
	const parts = clean.split("/");
	let cur = byRid(ROOT_RID);
	for (const part of parts) {
		if (!cur) return undefined;
		cur = childrenOf(cur.rid).find((c) => c.name === part);
	}
	return cur;
};

const asRids = (body: unknown): string[] => {
	if (Array.isArray(body)) return body.filter((x) => typeof x === "string");
	if (body && typeof body === "object") {
		const o = body as Record<string, unknown>;
		for (const key of ["rids", "resourceRids", "resources", "ids", "paths"])
			if (Array.isArray(o[key]))
				return (o[key] as unknown[]).filter(
					(x) => typeof x === "string",
				) as string[];
	}
	return [];
};

export const matchesSearch = (resource: Resource, raw: unknown): boolean => {
	if (raw == null) return true;
	if (typeof raw !== "object") return false;
	const filter = raw as Record<string, unknown>;
	return Object.entries(filter).every(([key, value]) => {
		if (key === "and")
			return (
				Array.isArray(value) &&
				value.every((part) => matchesSearch(resource, part))
			);
		if (key === "or")
			return (
				Array.isArray(value) &&
				value.some((part) => matchesSearch(resource, part))
			);
		if (key === "not") return !matchesSearch(resource, value);
		if (key === "name") return resource.name === value;
		if (key === "inPath" && typeof value === "string") {
			const prefix = value.replace(/\/+$/, "");
			const path = pathOf(resource);
			return !prefix || path === prefix || path.startsWith(`${prefix}/`);
		}
		if (key === "tagRid") return tagsOf(resource.rid).some((tag) => tag.rid === value);
		if (key === "userIds") return Array.isArray(value) && value.includes(resource.createdBy);
		if (key === "inCatalog") return value === (state.statuses[resource.rid] === "PROMOTED" || collectionsOf(resource.rid).length > 0);
		if (key === "type")
			return (
				value === resource.type ||
				value === resource.rid.split(".")[3] ||
				value === resource.rid.split(".").slice(1, 4).join(".")
			);
		if (key === "service") return resource.rid.split(".")[1] === value;
		if (key === "instance") return resource.rid.split(".")[2] === value;
		if (key === "trashStatus")
			return (
				value ===
				(isTrashed(resource)
					? trashedRids.has(resource.rid)
						? "DIRECTLY_TRASHED"
						: "INDIRECTLY_TRASHED"
					: "NOT_TRASHED")
			);
		if (key === "parent") return resource.parent === value;
		if (key === "ancestor")
			return chainToRoot(resource)
				.slice(0, -1)
				.some((ancestor) => ancestor.rid === value);
		if (key === "favorite") return isFavorite(resource.rid) === value;
		if (key === "rid") return resource.rid === value;
		if (key === "path") return pathOf(resource) === value;
		if (key === "inTrash") return value === isTrashed(resource);
		if (key === "isProject")
			return (resource.type === "compass-project") === value;
		if (key === "createdBy") return resource.createdBy === value;
		return false;
	});
};

const projectOf = (project: Resource) => ({
	operations: operationsFor(project),
	resource: decorate(project),
	namespaceRid: home()?.rid,
	organizationRids: [],
	projectAccessMarkings: [],
	isServiceProject: false,
	type: "PUBLIC",
	displaySettings: {},
	cbacMarkingConstraint: { markingIds: [] },
	mandatoryMarkingConstraints: [],
	defaultRoles: [],
	roleSets: [],
	markings: [],
	resourceLevelRoleGrantsAllowed: true,
	roleGrants: [{ role: "OWNER", principal: { type: "USER", id: me.id } }],
});

const sharedResources = async () => {
	const { id } = currentUser();
	const rows = await pg`select key from kv where namespace = ${`compass-shares:${id}`} order by updated_at desc, key`;
	const candidates = rows.map(({ key }) => byRid(key)).filter((r): r is Resource => Boolean(r));
	const visible = await Promise.all(candidates.map((r) => !isTrashed(r) && can(id, r.rid, "compass:read-resource")));
	return candidates.filter((_, i) => visible[i]);
};

const svc: Service = {
	name: "compass",
	prefix: PREFIX,
	handle: async ({ path, method, url, body }) => {
		const rest = path.slice(PREFIX.length);
		if (rest === "/templates" || rest.startsWith("/templates/") || rest.startsWith("/batch/templates")) {
			const result = await projectTemplateRoute(rest, method, body);
			if (result) return result;
		}

		if (rest.startsWith("/shares/links/")) {
			const rewrittenPath = `/shares/api${rest}`;
			const result = await shareLinkSvc.handle({
				path: rewrittenPath,
				method,
				url,
				body,
			});
			if (result) return result;
		}

		if (rest.startsWith("/user-history/")) {
			const rewrittenPath = `/workspace/api${rest}`;
			const result = await workspaceSvc.handle({
				path: rewrittenPath,
				method,
				url,
				body,
			});
			if (result) return result;
		}

		if (rest === "/shares" && method === "GET")
			return json({ resources: (await sharedResources()).map(decorate) });
		if (rest === "/shares/new" && method === "GET")
			return json((await sharedResources()).length);
		if (method === "POST" && /^\/shares\/[^/]+$/.test(rest)) {
			const rid = decodeURIComponent(rest.slice(8));
			if (!byRid(rid)) return resourceNotFound("Compass:NotFound");
			if (!(await can(currentUser().id, rid, "compass:share-resource")))
				return permissionDenied();
			const request = await body();
			if (!Array.isArray(request?.principalIds) || request.principalIds.some((id: unknown) => typeof id !== "string" || !id))
				return invalidArgument();
			for (const id of new Set<string>(request.principalIds))
				await kvSet(`compass-shares:${id}`, rid, { shared: true });
			return new Response(null, { status: 204 });
		}

		if ((rest === "/folders" || rest === "/folders-allowing-hidden") && method === "POST") {
			const request = await body();
			const parent = byRid(request?.parentId);
			const name = typeof request?.name === "string" ? request.name.trim() : "";
			if (
				!parent ||
				!["compass-folder", "compass-project"].includes(parent.type) ||
				!validName(name) ||
				(request?.isHidden !== undefined && typeof request.isHidden !== "boolean")
			)
				return invalidArgument("Compass:IllegalName", {
					parentId: request?.parentId,
					name,
				});
			if (siblingExists(parent.rid, name))
				return conflict("Compass:DuplicateName", {
					parentId: parent.rid,
					name,
				});
			await requireWrite(parent.rid);
			const markings = markingIdsOf(request.markingIds);
			const refused = await refuseMarkingUse(markings);
			if (refused) return refused;
			const time = new Date().toISOString();
			const resource: Resource = {
				rid: `ri.compass.main.folder.${crypto.randomUUID()}`,
				name,
				type: "compass-folder",
				parent: parent.rid,
				markings,
				createdBy: currentUser().id,
				createdAt: time,
				updatedAt: time,
				...(rest === "/folders-allowing-hidden" && request.isHidden === true ? { isHidden: true } : {}),
			};
			resources.push(resource);
			scheduleFlush();
			return json(decorate(resource));
		}

		const descriptionMatch = rest.match(/^\/resources\/([^/]+)\/description$/);
		if (descriptionMatch && method === "POST") {
			const resource = byRid(decodeURIComponent(descriptionMatch[1]));
			if (!resource)
				return resourceNotFound("Compass:NotFound", {
					rid: decodeURIComponent(descriptionMatch[1]),
				});
			const request = await body();
			const next = request?.description;
			if (next != null && typeof next !== "string")
				return invalidArgument("Compass:IllegalName", {
					rid: resource.rid,
				});
			resource.description = next ?? undefined;
			if (typeof request.longDescription === "string") {
				resource.longDescription = request.longDescription;
			}
			resource.updatedAt = new Date().toISOString();
			scheduleFlush();
			return new Response(null, { status: 204 });
		}

		if (rest === "/projects/previews/batch-get" && method === "POST") {
			const rids = asRids(await body());
			const result: Record<string, unknown> = {};
			for (const rid of rids) {
				const project = byRid(rid);
				if (project?.type !== "compass-project") continue;
				const preview = await kvGet<{ longDescription?: string }>("compass-project-preview", rid);
				result[rid] = {
					projectRid: project.rid,
					projectName: project.name,
					longDescription: project.longDescription ?? preview?.longDescription ?? "",
					projectInfo: {
						rid: project.rid,
						name: project.name,
						description: project.description ?? null,
						lastModified: project.updatedAt,
						mandatoryMarkingConstraints: [],
						cbacMarkingConstraint: { markingIds: [] },
					},
					markings: [],
					projectClassificationConstraint: null,
					projectRoleSets: [],
					accessRequestConfiguration: null,
					project: null,
				};
			}
			return json(result);
		}

		if (rest === "/batch/hierarchy/projects/decorated" && method === "POST") {
			const rids = asRids(await body());
			const result: Record<string, unknown> = {};
			for (const rid of rids) {
				const resource = byRid(rid);
				if (!resource) continue;
				const project = chainToRoot(resource).find(
					(item) => item.type === "compass-project",
				);
				if (!project) continue;
				result[rid] = {
					project: projectOf(project),
					organization: { resource: decorate(byRid(ROOT_RID) as Resource) },
				};
			}
			return json(result);
		}

		if (rest === "/batch/projects-by-rids" && method === "POST") {
			const result: Record<string, unknown> = {};
			for (const rid of asRids(await body())) {
				const project = byRid(rid);
				if (project?.type === "compass-project")
					result[rid] = projectOf(project);
			}
			return json(result);
		}

		if (rest === "/autosave" && method === "GET") {
			let location = byRid(url.searchParams.get("rid") ?? "");
			while (location && !isFolder(location))
				location = location.parent ? byRid(location.parent) : undefined;
			const target = location ?? home();
			if (!target) return new Response(null, { status: 204 });
			return json(decorate(target));
		}

		if (rest === "/registry/actions" && method === "GET") {
			const types = new Set(resources.filter((resource) => !isTrashed(resource)).flatMap((resource) => {
				const [, service, instance, type] = resource.rid.split(".");
				return [`${service}.${instance}.${type}`, `${service}.*.${type}`];
			}));
			const matchesType = (value: string) => value === "*" || types.has(value);
			return json(actionRegistry.filter((action) => typeof action.match === "string" ? matchesType(action.match) : !Array.isArray(action.match) || action.match.every((match: { type?: string; value?: string }) => match.type !== "rid" || matchesType(match.value ?? ""))));
		}
		if (rest === "/registry/applications" && method === "GET") {
			const metaUrl = new URL("/workspace/api/metadata", url);
			return workspaceSvc.handle({ path: metaUrl.pathname, method: "GET", url: metaUrl, body });
		}
		if (rest === "/all-resources" && method === "GET") {
			const visible = await readabilityFor();
			const found = resources.filter((resource) => !isTrashed(resource) && visible(resource.rid));
			const size = Math.max(1, Math.min(1000, Number(url.searchParams.get("pageSize")) || 100));
			const start = Math.max(0, Number(url.searchParams.get("pageToken")) || 0);
			return json({ values: found.slice(start, start + size).map(decorate), nextPageToken: start + size < found.length ? String(start + size) : null });
		}

		if (rest === "/batch/linked-items/resources" && method === "PUT") {
			const result: Record<string, unknown> = {};
			for (const rid of asRids(await body()))
				result[rid] = (await kvGet<unknown[]>("compass-linked-items", rid)) ?? [];
			return json(result);
		}

		const linkedItemsMatch = rest.match(/^\/linked-items\/(unlink\/)?([^/]+)$/);
		if (linkedItemsMatch) {
			const isUnlink = !!linkedItemsMatch[1];
			const rid = decodeURIComponent(linkedItemsMatch[2]);
			const current = (await kvGet<Array<{ rid: string; type?: string; attribution?: unknown }>>("compass-linked-items", rid)) ?? [];
			if (method === "GET" && !isUnlink) return json(current);
			if (method === "POST") {
				const payload = await body();
				const items = isUnlink ? payload?.unlinkedItems : payload?.linkedItems;
				if (!Array.isArray(items)) return invalidArgument("Default:InvalidArgument");
				const next = [...current];
				for (const item of items) {
					const itemRid = typeof item === "string" ? item : item?.rid;
					if (typeof itemRid !== "string" || !itemRid) return invalidArgument("Default:InvalidArgument");
					const index = next.findIndex((entry) => entry.rid === itemRid);
					if (isUnlink) {
						if (index >= 0) next.splice(index, 1);
					} else {
						const value = { rid: itemRid, ...(typeof item?.type === "string" ? { type: item.type } : {}), attribution: { userId: me.id, time: new Date().toISOString() } };
						if (index >= 0) next[index] = value;
						else next.push(value);
					}
				}
				await kvSet("compass-linked-items", rid, next);
				return json(next);
			}
		}
		if (
			method === "POST" &&
			(rest === "/resources/batch/branches-by-name" ||
				rest === "/resources/batch/branches-by-name/v2")
		) {
			const request = await body();
			if (Array.isArray(request?.ridAndBranchNames)) {
				const result: Record<string, Record<string, unknown[]>> = Object.create(null);
				for (const entry of request.ridAndBranchNames) {
					result[entry.rid] ??= Object.create(null);
					const saved = (await kvGet<Array<{ rid: string; name: string; markings?: unknown[] }>>("compass-branches", entry.rid)) ?? [];
					const found = saved.filter((branch) => branch.name === entry.branchName).map((branch) => ({ branch, markings: branch.markings ?? [] }));
					found.push(...branchesOf(entry.rid)
						.filter(
							(branch) =>
								branch.datasetRid === entry.rid &&
								branch.id === entry.branchName,
						)
						.map((branch) => ({
							branch: { name: branch.id, rid: branch.rid, urlVariables: {} },
							markings: [],
						})));
					result[entry.rid][entry.branchName] =
						found.length > 0
							? found
							: entry.branchName === "master"
								? [
										{
											branch: {
												name: "master",
												rid: `ri.compass.main.branch.${String(entry.rid).replaceAll(".", "-")}-master`,
												urlVariables: {},
											},
											markings: [],
										},
									]
								: [];
				}
				return json({ branches: result });
			}
			const rids = asRids(request?.rids ?? request);
			const requestedNames = Array.isArray(request?.names)
				? request.names.filter(
						(name: unknown): name is string => typeof name === "string",
					)
				: ["master"];
			const persisted = new Map<string, Array<{ rid: string; name: string; markings?: unknown[] }>>();
			for (const rid of rids) persisted.set(rid, (await kvGet("compass-branches", rid)) ?? []);
			return json({
				branchesByName: rids.map((rid) => {
					const stored = branchesOf(rid);
					return {
						rid,
						branchesByName: Object.fromEntries(
							requestedNames.map((name: string) => {
								const match = stored.find((branch) => branch.id === name);
								const saved = persisted.get(rid)?.filter((branch) => branch.name === name) ?? [];
								return [
									name,
									saved.length ? saved.map((branch) => ({ branch, markings: branch.markings ?? [] })) : match
										? [
												{
													branch: {
														name: match.id,
														rid: match.rid,
														resourceRid: rid,
														urlVariables: {},
													},
													markings: [],
												},
											]
										: name === "master"
											? [
													{
														branch: {
															name: "master",
															rid: `ri.compass.main.branch.${rid.replaceAll(".", "-")}-master`,
															resourceRid: rid,
															urlVariables: {},
														},
														markings: [],
													},
												]
											: [],
								];
							}),
						),
					};
				}),
			});
		}
		const branchNamesMatch = rest.match(
			/^\/resources\/([^/]+)\/branches-by-name$/,
		);
		if (method === "POST" && branchNamesMatch) {
			const resourceRid = decodeURIComponent(branchNamesMatch[1]);
			const resource = byRid(resourceRid);
			if (!resource)
				return resourceNotFound("Compass:NotFound", { resourceRid });
			const payload = await body();
			const requested: string[] = Array.isArray(payload)
				? payload
				: (payload?.branchNames ?? []);
			const available = branchNames(resource);
			const saved = (await kvGet<Array<{ rid: string; name: string }>>("compass-branches", resourceRid)) ?? [];
			const names = requested.length ? requested : [...new Set([...available, ...saved.map((branch) => branch.name)])];
			return json({
				branchesByName: Object.fromEntries(
					names.map((name) => [
						name,
						available.includes(name)
							? [{ branch: branchOf(resource, name) }]
							: saved.filter((branch) => branch.name === name).map((branch) => ({ branch })),
					]),
				),
			});
		}

		if (method === "POST" && rest === "/hierarchy/v2/projects-from-template") {
			const input = await body();
			const name = input?.inputs?.variableValues?.name?.string?.trim();
			if (
				input?.templateRid !== "ri.compass.main.project-template.blank" ||
				!name ||
				name.includes("/") ||
				[".", ".."].includes(name)
			)
				return invalidArgument("Compass:IllegalName", {
					templateRid: input?.templateRid,
					name,
				});
			const parent = home();
			if (!parent) return resourceNotFound("Compass:NotFound", {});
			if (
				childrenOf(parent.rid).some(
					(item) => item.name === name && !isTrashed(item),
				)
			)
				return conflict("Compass:DuplicateName", {
					parentId: parent.rid,
					name,
				});
			await requireWrite(parent.rid);
			const { organizationMarkings, cbacContainerMarkings, cbacMarkingConstraint, portfolio } = input.inputs;
			const markings = markingIdsOf(organizationMarkings, cbacContainerMarkings);
			const refused = await refuseMarkingUse(markings);
			if (refused) return refused;
			const time = new Date().toISOString();
			const resource: Resource = {
				rid: `ri.compass.main.folder.${crypto.randomUUID()}`,
				name,
				description: input.inputs.projectDescription ?? "",
				markings,
				type: "compass-project",
				parent: parent.rid,
				createdBy: currentUser().id,
				createdAt: time,
				updatedAt: time,
			};
			resources.push(resource);
			scheduleFlush();
			const { setProjectMetadata } = await import("./compass-hierarchy");
			await setProjectMetadata(resource.rid, {
				namespaceRid: parent.rid,
				cbacContainerMarkingIds: markingIdsOf(cbacContainerMarkings),
				...(cbacMarkingConstraint ? { cbacMarkingConstraint } : {}),
				...(portfolio ? { portfolio } : {}),
			});
			return json({
				resource: decorate(resource),
				namespaceRid: parent.rid,
				organizationRids: [],
				projectAccessMarkings: markings,
			});
		}
		const touch = rest.match(/^\/resources\/([^/]+)\/touch$/);
		if (method === "POST" && touch) {
			await requireWrite(touch[1]);
			const resource = byRid(touch[1]);
			if (!resource)
				return resourceNotFound("Compass:NotFound", { rid: touch[1] });
			resource.updatedAt = new Date().toISOString();
			scheduleFlush();
			return json(null);
		}
		const rename = rest.match(/^\/resources\/([^/]+)\/name$/);
		if (method === "POST" && rename) {
			await requireWrite(rename[1]);
			const resource = byRid(rename[1]);
			const input = await body();
			if (!resource)
				return resourceNotFound("Compass:NotFound", { rid: rename[1] });
			const name = typeof input?.name === "string" ? input.name.trim() : "";
			if (!name || name.includes("/") || [".", ".."].includes(name))
				return invalidArgument("Compass:IllegalName", {
					rid: resource.rid,
					name,
				});
			if (
				resources.some(
					(item) =>
						item.rid !== resource.rid &&
						item.parent === resource.parent &&
						item.name === name &&
						!isTrashed(item),
				)
			)
				return json(
					{
						errorCode: "CONFLICT",
						errorName: "Compass:DuplicateName",
						parameters: {},
					},
					{ status: 409 },
				);
			resource.name = name;
			resource.updatedAt = new Date().toISOString();
			scheduleFlush();
			return json(null);
		}
		if (
			method === "POST" &&
			["/batch/trash/add", "/batch/trash/restore"].includes(rest)
		) {
			const rids = asRids(await body());
			await requireWrite(...rids);
			if (
				rids.some((rid) => !byRid(rid) || [ROOT_RID, home()?.rid].includes(rid))
			)
				return invalidArgument("Compass:CannotPerformReservedOperationOnOntologyResources", {
					rids,
				});
			for (const rid of rids) {
				if (rest.endsWith("/add")) trashedRids.add(rid);
				else trashedRids.delete(rid);
			}
			await kvSet("compass", "trash", [...trashedRids]);
			return json(null);
		}
		const move = rest.match(/^\/folders\/([^/]+)\/children$/);
		if (method === "POST" && (move || rest === "/resources/move")) {
			const input = await body();
			const destinationRid = move?.[1] ?? input?.destinationRid ?? input?.parentRid ?? input?.destination;
			const destination = typeof destinationRid === "string" ? lookupRid(destinationRid) : undefined;
			const rids = [...new Set(asRids(input?.children ?? input?.resourceRids))];
			const moving = rids.map((rid) => lookupRid(rid));
			if (
				!isFolder(destination) ||
				isTrashed(destination) ||
				!moving.length ||
				moving.some((item) => !item || item.rid === ROOT_RID || item.rid === home()?.rid || isTrashed(item))
			)
				return invalidArgument("Compass:CannotMoveResourcesDueToViolatedConstraint", {
					destinationRid,
				});
			await requireWrite(destination.rid, ...rids);
			if (moving.some((item) => item && Object.hasOwn(input?.expectedParents ?? {}, item.rid) && input.expectedParents[item.rid] !== item.parent))
				return conflict("Compass:CannotMoveResourcesDueToViolatedConstraint", { destinationRid });
			if (
				moving.some((item) =>
					chainToRoot(destination).some((parent) => parent.rid === item?.rid),
				)
			)
				return conflict("Compass:CannotMoveResourcesDueToViolatedConstraint", {
					destinationRid: destination.rid,
				});
			if (
				new Set(moving.map((item) => item?.name)).size !== moving.length || moving.some((item) =>
					childrenOf(destination.rid).some(
						(child) =>
							child.rid !== item?.rid &&
							child.name === item?.name &&
							!isTrashed(child),
					),
				)
			)
				return json(
					{
						errorCode: "CONFLICT",
						errorName: "Compass:DuplicateName",
						parameters: {},
					},
					{ status: 409 },
				);
			for (const resource of moving) {
				if (!resource) continue;
				resource.parent = destination.rid;
				resource.updatedAt = new Date().toISOString();
			}
			scheduleFlush();
			return json(null);
		}

		if (rest === "/batch/folders/home" && method === "POST") {
			const requested = asRids(await body());
			const folder = home();
			return json(Object.fromEntries(requested.flatMap((userId) => folder && (userId === currentUser().id || userId === me.id) ? [[userId, decorate(folder)]] : [])));
		}
		if (rest === "/batch/folders/children-by-name" && method === "POST") {
			const input = await body();
			const requests = Array.isArray(input) ? input : input?.requests ?? input?.folders ?? [];
			if (!Array.isArray(requests)) return invalidArgument();
			return json(Object.fromEntries(requests.flatMap((item: { rid?: string; folderRid?: string; parentRid?: string; name?: string; childName?: string }) => {
				const rid = item.rid ?? item.folderRid ?? item.parentRid;
				const name = item.name ?? item.childName;
				const child = rid && childrenOf(rid).find((resource) => resource.name === name && !isTrashed(resource));
				return child ? [[rid, decorate(child)]] : [];
			})));
		}
		if (rest === "/folders/home/v2" || rest === "/folders/home") {
			const h = home();
			return h ? json(decorate(h)) : resourceNotFound("Compass:NotFound");
		}

		if (method === "POST" && rest === "/batch/folders/home/metadata") {
			const metadata: Record<string, { userId: string; username: string }> = {};
			const homeRid = home()?.rid;
			for (const rid of asRids(await body()))
				if (rid === homeRid)
					metadata[rid] = { userId: me.id, username: me.username };
			return json(metadata);
		}

		if (method === "POST" && rest === "/search") {
			const query = await body();
			const text =
				typeof query?.text === "string" ? query.text.trim().toLowerCase() : "";
			const requestedLimit = Number(
				url.searchParams.get("limit") ??
					url.searchParams.get("pageSize") ??
					100,
			);
			const limit = Number.isInteger(requestedLimit)
				? Math.max(0, Math.min(requestedLimit, 1000))
				: 100;
			const requestedStart = Number(url.searchParams.get("pageToken") ?? 0);
			const start = Number.isInteger(requestedStart)
				? Math.max(0, requestedStart)
				: 0;
			const visible = await readabilityFor();
			const indexed = await indexedMatches(text);
			const found = resources.filter(
				(resource) =>
					visible(resource.rid) &&
					matchesSearch(resource, query?.filter) &&
					(!text ||
						indexed.has(resource.rid) ||
						`${resource.name} ${resource.description ?? ""}`
							.toLowerCase()
							.includes(text)),
			);
			return json(
				found
					.slice(start, start + limit)
					.map((resource) => ({ result: decorate(resource), highlights: {} })),
			);
		}

		if (rest === "/favorites" && method === "GET") {
			const decorations = url.searchParams
				.getAll("decoration")
				.flatMap((decoration) => decoration.split(","))
				.filter(Boolean);
			const extraOperations = url.searchParams
				.getAll("additionalOperations")
				.flatMap((op) => op.split(","))
				.filter(Boolean);
			return json(
				Object.keys(userFavorites()).flatMap((rid) => {
					const resource = byRid(rid);
					if (!resource || isTrashed(resource)) return [];
					const decorated = decorate(resource);
					return [
						{
							...decorated,
							...(decorations.includes("longDescription")
								? { longDescription: resource.description ?? "" }
								: {}),
							operations: [
								...new Set([...decorated.operations, ...extraOperations]),
							],
						},
					];
				}),
			);
		}
		if (rest === "/timestamped-favorites" && method === "GET")
			return json(
				Object.entries(userFavorites()).flatMap(([rid, timestamp]) => {
					const resource = byRid(rid);
					return resource && !isTrashed(resource)
						? [{ rid, timestamp, resource: decorate(resource) }]
						: [];
				}),
			);
		if (rest === "/favorites" && ["POST", "DELETE"].includes(method)) {
			for (const rid of asRids(await body()))
				if (byRid(rid)) setFavorite(rid, method === "POST");
			return new Response(null, { status: 204 });
		}
		if (rest === "/favorites-migrated" && method === "GET")
			return json((await kvGet<{ migrated: boolean }>("compass-favorites-migrated", currentUser().id))?.migrated ?? true);
		if (rest === "/favorites-migrated" && method === "POST") {
			await kvSet("compass-favorites-migrated", currentUser().id, { migrated: true });
			return new Response(null, { status: 204 });
		}

		if (rest === "/paths" || (rest === "/resources" && method === "GET")) {
			const pathParam = url.searchParams.get("path");
			const res = resolvePath(pathParam);
			if (res) {
				await assertAccess(res.rid);
				return json(rest === "/paths" && method === "GET" ? chainToRoot(res).map(decorate) : decorate(res));
			}
			if (method === "PUT" && pathParam) {
				const clean = pathParam.replace(/^\/+|\/+$/g, "");
				if (!clean) return undefined;
				const parts = clean.split("/");
				if (parts.some((part) => !part || part === "." || part === "..")) return invalidArgument("Compass:IllegalName");
				let cur = byRid(ROOT_RID);
				for (const part of parts) {
					if (!isFolder(cur) || isTrashed(cur)) return resourceNotFound("Compass:PathNotFound", { path: pathParam });
					let child = childrenOf(cur.rid).find((c) => c.name === part && !isTrashed(c));
					if (!child) {
						await requireWrite(cur.rid);
						child = childrenOf(cur.rid).find((c) => c.name === part && !isTrashed(c));
					}
					if (!child) {
						const time = new Date().toISOString();
						child = {
							rid: `ri.compass.main.folder.${crypto.randomUUID()}`,
							name: part,
							type: "compass-folder",
							parent: cur.rid,
							createdBy: currentUser().id,
							createdAt: time,
							updatedAt: time,
						};
						resources.push(child);
					}
					cur = child;
				}
				scheduleFlush();
				if (!cur) return resourceNotFound("Compass:PathNotFound", { path: pathParam });
				return json(decorate(cur));
			}
			if (method === "GET")
				return resourceNotFound("Compass:PathNotFound", { path: rest });
			if (method === "PUT") return invalidArgument("Compass:IllegalName");
			return undefined;
		}

		if (method === "PUT" && rest === "/batch/resources/put") {
			const input = await body();
			if (!input || typeof input !== "object" || Array.isArray(input)) return invalidArgument();
			const entries = Object.entries(input) as Array<[string, Record<string, unknown>]>;
			const result: Record<string, unknown> = {};
			for (const [rid, payload] of entries) {
				const resourceUrl = new URL(`${PREFIX}/resources/${encodeURIComponent(rid)}`, url);
				const response = await svc.handle({ path: resourceUrl.pathname, method: "PUT", url: resourceUrl, body: async () => payload });
				if (!response || response.status >= 400) return response;
				result[rid] = await response.json();
			}
			return json(result);
		}
		if (method === "POST" && rest === "/batch/resources") {
			const rids = asRids(await body());
			const map: Record<string, unknown> = {};
			for (const rid of rids) {
				const res = lookupRid(rid);
				if (res) map[rid] = { ...decorate(res), rid };
			}
			return json(map);
		}

		const checkNames = rest.match(/^\/resources\/([^/]+)\/checkNames$/);
		if (method === "POST" && checkNames) {
			const parentRid = decodeURIComponent(checkNames[1]);
			const existing = new Set(
				childrenOf(parentRid)
					.filter((item) => !isTrashed(item))
					.map((item) => item.name),
			);
			const reqBody = await body();
			const names = Array.isArray(reqBody?.names)
				? reqBody.names.filter(
						(name: unknown): name is string => typeof name === "string",
					)
				: asRids(reqBody);
			return json(
				Object.fromEntries(
					names.map((name: string) => [name, !existing.has(name)]),
				),
			);
		}

		const checkName = rest.match(/^\/resources\/([^/]+)\/checkName$/);
		if (method === "POST" && checkName) {
			const parent = lookupRid(decodeURIComponent(checkName[1]));
			if (!parent) return resourceNotFound("Compass:NotFound");
			const input = await body();
			const name = typeof input?.name === "string" ? input.name.trim() : "";
			return json(Boolean(name && !name.includes("/") && name !== "." && name !== ".." && !childrenOf(parent.rid).some((item) => item.name === name && !isTrashed(item))));
		}

		if (method === "POST" && rest === "/batch/projectFileSystemId") {
			const rids = asRids(await body());
			return json({
				ridToFileSystemId: Object.fromEntries(
					rids.map((rid) => [rid, "ri.foundry.main.filesystem.0000-fossantir"]),
				),
			});
		}

		if (method === "POST" && rest === "/batch/resources/exist") {
			const rids = asRids(await body());
			return json(
				Object.fromEntries(rids.map((rid) => [rid, Boolean(byRid(rid))])),
			);
		}

		if (method === "POST" && rest === "/batch/resources/parents") {
			const rids = asRids(await body());
			const map: Record<string, unknown> = {};
			for (const rid of rids) {
				const res = byRid(rid);
				const parent = res?.parent ? byRid(res.parent) : undefined;
				if (parent) map[rid] = decorate(parent);
			}
			return json({ parentMap: map });
		}

		if (method === "POST" && rest === "/batch/resources/ancestors") {
			const rids = asRids(await body());
			const map: Record<string, unknown> = {};
			for (const rid of rids) {
				const res = byRid(rid);
				if (res) map[rid] = chainToRoot(res).slice(0, -1).map(decorate);
			}
			return json(map);
		}

		if (method === "POST" && rest === "/batch/paths") {
			const rids = asRids(await body());
			const map: Record<string, string> = {};
			for (const rid of rids) {
				const res = byRid(rid);
				if (res) map[rid] = pathOf(res);
			}
			return json(map);
		}

		if (method === "POST" && rest === "/batch/resources-by-paths") {
			const paths = asRids(await body());
			const map: Record<string, unknown> = {};
			for (const p of paths) {
				const res = resolvePath(p);
				if (res) map[p] = decorate(res);
			}
			return json(map);
		}

		const childrenV2 = rest.match(/^\/folders\/([^/]+)\/children\/v2$/);
		if (childrenV2 && method === "POST") {
			const input = await body();
			const childUrl = new URL(url);
			for (const key of ["filter", "resourceTypeFilter", "decoration", "additionalOperations", "limit", "pageSize", "pageToken", "sort", "includeOperations"]) {
				const value = input?.[key];
				for (const item of Array.isArray(value) ? value : value == null ? [] : [value]) childUrl.searchParams.append(key, String(item));
			}
			const childPath = `${PREFIX}/folders/${childrenV2[1]}/children`;
			return svc.handle({ path: childPath, method: "GET", url: childUrl, body });
		}

		const children = rest.match(/^\/folders\/([^/]+)\/children$/);
		if (children) {
			const rid = decodeURIComponent(children[1]);
			const parentRes = lookupRid(rid);
			const targetRid = parentRes?.rid ?? rid;
			const filters = url.searchParams
				.getAll("filter")
				.flatMap((filter) => filter.split(","))
				.filter(Boolean);
			const resourceTypes = url.searchParams
				.getAll("resourceTypeFilter")
				.flatMap((filter) => filter.split(","))
				.filter(Boolean);
			const decorations = url.searchParams
				.getAll("decoration")
				.flatMap((decoration) => decoration.split(","))
				.filter(Boolean);
			const extraOperations = url.searchParams
				.getAll("additionalOperations")
				.flatMap((op) => op.split(","))
				.filter(Boolean);
			const includeOperations =
				url.searchParams.get("includeOperations") !== "false";
			const visible = await readabilityFor();
			const found = childrenOf(targetRid).filter((resource) => {
				if (isTrashed(resource)) return false;
				if (!visible(resource.rid)) return false;
				const [, service = "", , ridType = ""] = resource.rid.split(".");
				const decoratedType =
					resource.type === "compass-project"
						? "project"
						: resource.type === "compass-folder"
							? "folder"
							: resource.type;
				const matchesTypeFilter =
					resourceTypes.length === 0 ||
					resourceTypes.includes("NORMAL_RESOURCE");
				const matchesFilter =
					filters.length === 0 ||
					filters.includes(resource.type) ||
					filters.includes(decoratedType) ||
					filters.includes(ridType) ||
					filters.includes(`${service}:${ridType}`) ||
					filters.includes(resource.rid.split(".").slice(1, 4).join("."));
				return matchesTypeFilter && matchesFilter;
			});
			const [sort = "name", direction = "asc"] = (
				url.searchParams.get("sort") ?? "name asc"
			).split(/\s+/);
			found.sort((a, b) => {
				const left = /modified/i.test(sort) ? a.updatedAt : a.name;
				const right = /modified/i.test(sort) ? b.updatedAt : b.name;
				return (
					(left.localeCompare(right) || a.rid.localeCompare(b.rid)) *
					(/desc/i.test(direction) ? -1 : 1)
				);
			});
			const requestedLimit = Number(
				url.searchParams.get("limit") ??
					url.searchParams.get("pageSize") ??
					100,
			);
			const limit = Number.isInteger(requestedLimit)
				? Math.max(1, Math.min(requestedLimit, 1000))
				: 100;
			const requestedStart = Number(url.searchParams.get("pageToken") ?? 0);
			const start = Number.isInteger(requestedStart)
				? Math.max(0, requestedStart)
				: 0;
			return json({
				values: found.slice(start, start + limit).map((resource) => {
					const decorated = decorate(resource);
					return {
						...decorated,
						...(decorations.includes("longDescription")
							? { longDescription: resource.description ?? "" }
							: {}),
						operations: includeOperations
							? [...new Set([...decorated.operations, ...extraOperations])]
							: [],
					};
				}),
				nextPageToken:
					start + limit < found.length ? String(start + limit) : null,
			});
		}

		const allChildren = rest.match(/^\/folders\/([^/]+)\/all-children-rids$/);
		if (allChildren) {
			const rid = decodeURIComponent(allChildren[1]);
			const out: string[] = [];
			const walk = (parent: string) => {
				for (const c of childrenOf(parent)) {
					out.push(c.rid);
					walk(c.rid);
				}
			};
			if (!lookupRid(rid)) return resourceNotFound("Compass:NotFound", { rid });
			walk(rid);
			const start = Math.max(0, Number(url.searchParams.get("pageToken")) || 0);
			const size = Math.max(1, Math.min(1000, Number(url.searchParams.get("pageSize")) || 1000));
			return json(out.slice(start, start + size));
		}

		const pathJson = rest.match(/^\/resources\/([^/]+)\/path-json$/);
		if (pathJson) {
			const rid = decodeURIComponent(pathJson[1]);
			const res = byRid(rid);
			return res
				? json(pathOf(res))
				: resourceNotFound("Compass:NotFound", { rid });
		}

		const parent = rest.match(/^\/resources\/([^/]+)\/parent$/);
		if (parent) {
			const rid = decodeURIComponent(parent[1]);
			const res = byRid(rid);
			if (!res) return resourceNotFound("Compass:NotFound", { rid });
			const p = res.parent ? byRid(res.parent) : undefined;
			if (!p) return new Response(null, { status: 204 });
			return json(decorate(p));
		}

		const ancestors = rest.match(/^\/resources\/([^/]+)\/ancestors$/);
		if (ancestors) {
			const rid = decodeURIComponent(ancestors[1]);
			const res = byRid(rid);
			return res
				? json(chainToRoot(res).slice(0, -1).map(decorate))
				: resourceNotFound("Compass:NotFound", { rid });
		}

		if (rest === "/roleSets" && method === "PUT") {
			const rids = asRids(await body());
			return json({
				resourceRoleSets: Object.fromEntries(rids.map((rid) => [rid, []])),
			});
		}

		const location = rest.match(/^\/ui\/resources\/([^/]+)\/location$/);
		if (location && method === "GET") {
			const resource = byRid(decodeURIComponent(location[1]));
			return resource
				? json({
						path: chainToRoot(resource).map((item) => ({
							...decorate(item),
							type: item.type === "compass-project" ? "PROJECT" : "FOLDER",
						})),
					})
				: json(null);
		}

		const projectInfo = rest.match(
			/^\/hierarchy\/resources\/([^/]+)\/project$/,
		);
		if (projectInfo && method === "GET") {
			const resource = byRid(projectInfo[1]);
			const project =
				resource &&
				chainToRoot(resource).find((entry) => entry.type === "compass-project");
			return json(project ? { project: { resource: decorate(project) } } : {});
		}

		const saveAutosave = rest.match(/^\/autosaves\/save\/([^/]+)$/);
		if (saveAutosave && method === "POST") {
			const source = byRid(decodeURIComponent(saveAutosave[1]));
			if (!source?.isAutosave || isTrashed(source)) return resourceNotFound("Compass:NotFound");
			const destinationRid = url.searchParams.get("destination") ?? source.parent;
			const destination = destinationRid ? byRid(destinationRid) : undefined;
			if (!isFolder(destination) || isTrashed(destination)) return resourceNotFound("Compass:NotFound");
			await requireWrite(source.rid, destination.rid);
			if (chainToRoot(destination).some((item) => item.rid === source.rid)) return conflict("Compass:CannotMoveResourcesDueToViolatedConstraint");
			if (childrenOf(destination.rid).some((child) => child.rid !== source.rid && child.name === source.name && !isTrashed(child))) return conflict("Compass:DuplicateName");
			source.parent = destination.rid;
			source.isAutosave = false;
			source.updatedAt = new Date().toISOString();
			scheduleFlush();
			return json(decorate(source));
		}
		const createFrom = rest.match(/^\/resources\/create-from\/([^/]+)$/);
		if (createFrom && method === "POST") {
			const source = byRid(decodeURIComponent(createFrom[1]));
			if (!source || isTrashed(source)) return resourceNotFound("Compass:NotFound");
			const input = await body();
			const parent = byRid(input?.parentRid ?? input?.parentId ?? source.parent ?? "");
			const name = typeof input?.name === "string" ? input.name.trim() : `${source.name} copy`;
			if (!isFolder(parent) || isTrashed(parent)) return resourceNotFound("Compass:NotFound");
			if (!validName(name)) return invalidArgument("Compass:IllegalName");
			await assertAccess(source.rid);
			await requireWrite(parent.rid);
			if (siblingExists(parent.rid, name)) return conflict("Compass:DuplicateName");
			const now = new Date().toISOString();
			const copy = { ...source, rid: `${source.rid.split(".").slice(0, 4).join(".")}.${crypto.randomUUID()}`, name, parent: parent.rid, createdBy: currentUser().id, createdAt: now, updatedAt: now, isAutosave: false };
			resources.push(copy);
			scheduleFlush();
			return json(decorate(copy));
		}
		if (rest === "/resources" && method === "POST") {
			const input = await body();
			const parent = byRid(url.searchParams.get("parentId") ?? input?.parentId ?? input?.parentRid ?? "");
			if (!isFolder(parent) || isTrashed(parent)) return resourceNotFound("Compass:NotFound");
			const name = typeof input?.name === "string" ? input.name.trim() : "";
			if (!validName(name)) return invalidArgument("Compass:IllegalName");
			if (childrenOf(parent.rid).some((child) => child.name === name && !isTrashed(child))) return conflict("Compass:DuplicateName");
			await requireWrite(parent.rid);
			const now = new Date().toISOString();
			const type = typeof input?.type === "string" ? input.type : "folder";
			const rid = typeof input?.rid === "string" ? input.rid : `ri.compass.main.${type}.${crypto.randomUUID()}`;
			if (!validRid(rid)) return invalidArgument("Default:InvalidArgument", { rid });
			if (byRid(rid)) return conflict("Compass:DuplicateName", { rid });
			const created: Resource = { rid, name, type: typeOfRid(rid), parent: parent.rid, createdBy: currentUser().id, createdAt: now, updatedAt: now, ...(typeof input?.description === "string" ? { description: input.description } : {}), ...(input?.urlVariables && typeof input.urlVariables === "object" ? { urlVariables: input.urlVariables } : {}) };
			resources.push(created);
			scheduleFlush();
			return json(decorate(created));
		}
		const resource = rest.match(/^\/resources\/([^/]+)$/);
		if (resource && method === "GET") {
			const rid = decodeURIComponent(resource[1]);
			const res = lookupRid(rid) ?? installationResource(rid);
			return res
				? json({ ...decorate(res), rid })
				: resourceNotFound("Compass:NotFound", { rid });
		}
		const putResource = rest.match(/^\/(?:resources|resources-allowing-hidden|resources\/service-projects|resources-allowing-hidden\/service-projects|autosaves)\/([^/]+)$/);
		if (putResource && method === "PUT") {
			const rid = decodeURIComponent(putResource[1]);
			const payload = await body();
			const existing = byRid(rid);
			const parentRid = typeof payload?.parentRid === "string" ? payload.parentRid : (existing?.parent ?? home()?.rid ?? ROOT_RID);
			const parent = byRid(parentRid);
			const name = typeof payload?.name === "string" ? payload.name.trim() : (existing?.name ?? "");
			if (!isFolder(parent) || isTrashed(parent)) return resourceNotFound("Compass:NotFound", { rid: parentRid });
			if (!name || name.includes("/") || name === "." || name === "..") return invalidArgument("Compass:IllegalName", { name });
			if (existing && chainToRoot(parent).some((item) => item.rid === rid)) return conflict("Compass:CannotMoveResourcesDueToViolatedConstraint");
			if (childrenOf(parentRid).some((item) => item.rid !== rid && item.name === name && !isTrashed(item))) return conflict("Compass:DuplicateName", { name });
			await requireWrite(parentRid, ...(existing ? [rid] : []));
			const now = new Date().toISOString();
			if (!existing && !validRid(rid)) return invalidArgument("Default:InvalidArgument", { rid });
			const target: Resource = existing ?? { rid, name, type: typeOfRid(rid), parent: parentRid, createdBy: currentUser().id, createdAt: now, updatedAt: now };
			target.name = name;
			target.parent = parentRid;
			target.updatedAt = now;
			if (!existing) {
				target.markings = markingIdsOf(payload?.markings);
				const refused = await refuseMarkingUse(target.markings);
				if (refused) return refused;
			}
			if (payload?.urlVariables && typeof payload.urlVariables === "object" && !Array.isArray(payload.urlVariables)) target.urlVariables = payload.urlVariables;
			if (typeof payload?.isHidden === "boolean") target.isHidden = payload.isHidden;
			if (rest.startsWith("/autosaves/")) target.isAutosave = true;
			if (!existing) resources.push(target);
			scheduleFlush();
			return json(decorate(target));
		}

		if (rest === "/hierarchy/v2/all-namespace-rids")
			return json(
				[ROOT_RID, home()?.rid].filter((r): r is string => Boolean(r)),
			);

		if (
			(method === "PUT" || method === "POST") &&
			(rest === "/hierarchy/v2/batch/namespaces" ||
				rest === "/hierarchy/v2/batch/namespaces/include-trash")
		) {
			const rids = asRids(await body());
			const map: Record<string, unknown> = {};
			for (const rid of rids) {
				const res = byRid(rid);
				if (res)
					map[rid] = {
						rid,
						resource: decorate(res),
						owningOrganizations: [org.rid],
						organizationDeletionPolicy: "DELETE_WITH_LAST_ORGANIZATION",
						settings: {
							roleSetsByRoleContext: Object.fromEntries(
								[
									"MARKETPLACE_INSTALLATION",
									"ONTOLOGY",
									"PROJECT",
									"TELEMETRY",
									"USE_CASE",
								].map((context) => [context, "compass"]),
							),
						},
					};
			}
			return json(map);
		}

		if (
			method === "PUT" &&
			rest === "/hierarchy/v2/batch/resources/enrollments"
		) {
			const rids = asRids(await body());
			return json(
				Object.fromEntries(
					rids
						.filter((rid) => byRid(rid))
						.map((rid) => [rid, "ri.control-panel.main.enrollment.fossantir"]),
				),
			);
		}

		if (rest === "/hierarchy/v2/batch/resources/projects") {
			const rids = asRids(await body());
			const map: Record<string, string> = {};
			for (const rid of rids) {
				const chain = byRid(rid) ? chainToRoot(byRid(rid) as Resource) : [];
				const project = [...chain]
					.reverse()
					.find((r) => r.type === "compass-project");
				if (project) map[rid] = project.rid;
			}
			return json(map);
		}

		if (rest === "/hierarchy/projects/favorites-rids" && method === "GET") {
			return json(
				Object.keys(userFavorites()).filter(
					(rid) => byRid(rid)?.type === "compass-project",
				),
			);
		}
		if (rest === "/hierarchy/organization-rids" && method === "GET") {
			return json(["ri.multipass.main.organization.0"]);
		}
		if (rest === "/batch/groups/members" && method === "POST") {
			const rids = asRids(await body());
			const projects = resources
				.filter((resource) => resource.type === "compass-project")
				.map((resource) => resource.rid);
			return json(
				Object.fromEntries(
					rids.map((rid) => [rid, { projects }]),
				),
			);
		}

		return undefined;
	},
};

export default svc;
