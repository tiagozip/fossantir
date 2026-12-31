import { markingIdsOf, patchMarkings, refuseMarkingUse, unusableMarkings } from "../lib/marking-changes";
import { kvGet, kvSet, pg } from "../db";
import { authorize, assertAccess, organizationOf, readabilityFor, requireWrite, visibilityFor } from "../lib/access";
import { can } from "../lib/authz";
import { currentUser } from "../lib/current-user";
import {
	type Collection,
	categoryView,
	collectionsOf,
	dropResource,
	type Deprecation,
	type RoleGrant,
	saveState,
	stampNow,
	state,
	type Tag,
	type TagCategory,
	tagsOf,
	userFavorites,
} from "../lib/compass-state";
import {
	byRid,
	childrenOf,
	me,
	org,
	type Resource,
	resources,
	scheduleFlush,
} from "../lib/store";
import {
	conflict as conjureConflict,
	invalidArgument,
	resourceNotFound,
} from "../lib/conjure";
import { json, type Service } from "../router";
import { catalogNames, derivedOf } from "./branch";
import {
	chainToRoot,
	collectionView,
	decorate,
	isTrashed,
	matchesSearch,
	operationsFor,
	pathOf,
	trashedRids,
} from "./compass";
import { handleSearchIndex, indexedMatches } from "./compass-search-index";

const PREFIX = "/compass/api";

const notFound = () => resourceNotFound("Compass:NotFound");

const invalid = (name: string) => invalidArgument(name);

const conflict = (name: string) => conjureConflict(name);

const noContent = () => new Response(null, { status: 204 });

type CompassBranch = {
	rid: string;
	name: string;
	resourceRid: string;
	classification: unknown[];
	markings: unknown[];
	created: string;
	modified: string;
};

const compassBranches = (rid: string) => kvGet<CompassBranch[]>("compass-branches", rid).then((value) => value ?? []);
const putCompassBranches = (rid: string, branches: CompassBranch[]) => kvSet("compass-branches", rid, branches);
const compassBranch = (rid: string, name: string, branchRid?: string, input: Record<string, unknown> = {}): CompassBranch => {
	const stamp = stampNow();
	return {
		rid: branchRid ?? `ri.compass.main.branch.${rid.replaceAll(".", "-")}-${name}`,
		name,
		resourceRid: rid,
		classification: Array.isArray(input.classification) ? input.classification : [],
		markings: Array.isArray(input.markings) ? input.markings : [],
		created: stamp,
		modified: stamp,
	};
};

const ridsOf = (input: unknown): string[] => {
	const raw = input as
		| {
				rids?: unknown;
				resourceRids?: unknown;
				projectRids?: unknown;
				namespaceRids?: unknown;
				requests?: Array<{ resourceRid?: unknown }>;
		  }
		| undefined;
	if (Array.isArray(raw?.requests))
		return raw.requests
			.map((req) => req?.resourceRid)
			.filter((rid): rid is string => typeof rid === "string");
	const list = Array.isArray(input) ? input : (raw?.rids ?? raw?.resourceRids ?? raw?.projectRids ?? raw?.namespaceRids);
	return Array.isArray(list)
		? list.filter((item): item is string => typeof item === "string")
		: [];
};

type DeletedRecord = { rid: string; projectRid: string | null; namespaceRid: string | null; type: string };

const deletedNamespace = "compass-permanently-deleted";
const registrationNamespace = "compass-deletion-registration";

const deletedRecord = (resource: Resource): DeletedRecord => {
	let current: Resource | undefined = resource;
	let projectRid: string | null = null;
	let namespaceRid: string | null = null;
	const seen = new Set<string>();
	while (current && !seen.has(current.rid)) {
		seen.add(current.rid);
		if (!projectRid && current.type === "compass-project") {
			projectRid = current.rid;
			namespaceRid = current.parent;
		}
		current = current.parent ? byRid(current.parent) : undefined;
	}
	return { rid: resource.rid, projectRid, namespaceRid, type: resource.type };
};

const cleanName = (value: unknown) =>
	typeof value === "string" ? value.trim() : "";

const collectionOperations = [
	"compass:write-resource",
	"compass:delete",
	"compass:edit",
	"compass:manage",
	"compass:collections:edit-settings",
	"compass:collections:delete",
	"compass:collections:add-resources",
	"compass:collections:remove-resources",
];

const collectionRecord = async (collection: Collection) => ({
	...collectionView(collection),
	securedProperties: {
		shortDescription: collection.description ?? "",
		longDescription: collection.longDescription ?? "",
		organizationMarkings: collection.organizationMarkings ?? [],
		requiredCategories: collection.requiredCategories ?? [],
		defaultGroupingCategory: collection.defaultGroupingCategory ?? null,
		isOrdered: Boolean(collection.isOrdered),
	},
	operations: [
		"compass:read-resource",
		...(await Promise.all(
			collectionOperations.map(async (operation) =>
				(await mayChange(collection.rid, collection.created.userId, operation)) ? [operation] : [],
			),
		)).flat(),
	],
});

const mayCurate = (collection: Collection, action: string) =>
	mayChange(
		collection.rid,
		collection.created.userId,
		action === "REMOVE" ? "compass:collections:remove-resources" : "compass:collections:add-resources",
	);

const descendantsOf = (rid: string): Resource[] =>
	childrenOf(rid).flatMap((child) => [child, ...descendantsOf(child.rid)]);

const applyDiff = (
	current: string[],
	diff: Record<string, string> | undefined,
	known: (rid: string) => boolean,
) => {
	const next = new Set(current);
	for (const [rid, action] of Object.entries(diff ?? {})) {
		if (!known(rid)) continue;
		if (action === "ADD") next.add(rid);
		if (action === "REMOVE") next.delete(rid);
	}
	return [...next];
};

export const grantsOf = (rid: string, owner?: string): RoleGrant[] => {
	const existing = state.roleGrants[rid];
	if (existing?.length) return existing;
	const resource = byRid(rid);
	return [
		{
			role: "compass:manage",
			principal: { type: "USER", id: owner ?? resource?.createdBy ?? me.id },
		},
	];
};

const visibleCategories = async () => {
	const visible = await Promise.all(
		state.categories.map(async ({ organizationMarkings, created }) =>
			!organizationMarkings.length ||
			created.userId === currentUser().id ||
			(await unusableMarkings(organizationMarkings)).length < organizationMarkings.length),
	);
	return state.categories.filter((_, index) => visible[index]);
};

const mayChange = async (rid: string, createdBy: string, operation: string) =>
	createdBy === currentUser().id || (await can(currentUser().id, rid, operation, true));

const denied = () =>
	json(
		{
			errorCode: "PERMISSION_DENIED",
			errorName: "Default:PermissionDenied",
			errorInstanceId: crypto.randomUUID(),
			parameters: {},
		},
		{ status: 403 },
	);

export const CHANGE_PERMISSIONS = "compass:change-resource-permission";

export const requireRoleChange = async (...rids: string[]) => {
	for (const rid of rids) await assertAccess(rid, CHANGE_PERMISSIONS);
};

export const applyGrantPatches = (rid: string, patches: unknown) => {
	const list = Array.isArray(patches) ? patches : [];
	const current = [...grantsOf(rid)];
	for (const patch of list) {
		const op =
			(patch as { patchOperation?: string; operation?: string })
				?.patchOperation ?? (patch as { operation?: string })?.operation;
		const grant =
			(patch as { roleGrant?: RoleGrant })?.roleGrant ?? (patch as RoleGrant);
		if (!grant?.role || !grant?.principal?.type) continue;
		const normalized: RoleGrant = {
			role: String(grant.role),
			principal: {
				type: grant.principal.type,
				id:
					grant.principal.type === "EVERYONE"
						? ""
						: String(grant.principal.id ?? ""),
			},
		};
		const matches = (item: RoleGrant) =>
			item.role === normalized.role &&
			item.principal.type === normalized.principal.type &&
			item.principal.id === normalized.principal.id;
		if (op === "REMOVE") {
			const idx = current.findIndex(matches);
			if (idx !== -1) current.splice(idx, 1);
		} else if (!current.some(matches)) {
			current.push(normalized);
		}
	}
	state.roleGrants[rid] = current;
	saveState();
	return current;
};

const projectRecord = (project: Resource) => ({
	resource: decorate(project),
	isServiceProject: false,
	operations: operationsFor(project),
	namespaceRid: "ri.compass.main.folder.home",
	organizationRids: [],
	projectAccessMarkings: [],
	type: "PUBLIC",
	displaySettings: {},
	cbacMarkingConstraint: { markingIds: [] },
	mandatoryMarkingConstraints: [],
	defaultRoles: [],
	roleSets: [],
	markings: [],
	resourceLevelRoleGrantsAllowed: true,
	roleGrants: grantsOf(project.rid),
});

const importEntry = (rid: string) => {
	const resource = byRid(rid);
	return {
		type: "importedFileSystemResource",
		importedFileSystemResource: {
			resourceRid: rid,
			name: resource?.name ?? rid,
			path: resource ? pathOf(resource) : null,
			urlVariables: {},
			isHidden: false,
			satisfiesConstraints: true,
			isExemptFromMarkingConstraintChecks: false,
			importedAt: stampNow(),
		},
	};
};

const liveChain = (rid: string) => {
	const resource = byRid(rid);
	return resource && !isTrashed(resource) ? chainToRoot(resource).map(item => item.rid) : [];
};

const importViolation = (projectRid: string, rid: string) => {
	const chain = liveChain(rid);
	if (!chain.length) return "RESOURCE_NOT_FOUND";
	if (chain.includes(projectRid)) return "ALREADY_IN_PROJECT";
	if (liveChain(projectRid).includes(rid)) return "ANCESTOR_OF_PROJECT";
	return undefined;
};

const updateProjectImports = (projectRid: string, requested: string[]) => {
	const project = byRid(projectRid);
	if (project?.type !== "compass-project") return [];
	const wanted = requested.filter(rid => !importViolation(projectRid, rid));
	const current = state.imports[projectRid] ?? [];
	state.imports[projectRid] = [...new Set([...current, ...wanted])];
	return wanted;
};

export const addProjectImports = (projectRid: string, requested: string[]) => {
	const imported = updateProjectImports(projectRid, requested);
	if (imported.length) saveState();
	return imported;
};

const resourceTypeKey = (resource: Resource) => {
	const [, service, , type] = resource.rid.split(".");
	return `${service}:${type}`;
};

const countBy = (keys: string[]) => {
	const counts: Record<string, number> = Object.create(null);
	for (const key of keys) counts[key] = (counts[key] ?? 0) + 1;
	return counts;
};

const svc: Service = {
	name: "compass-extras",
	prefix: PREFIX,
	handle: async (ctx) => {
		const { path, method, body, url } = ctx;
		const rest = path.slice(PREFIX.length);
		const indexed = await handleSearchIndex(ctx);
		if (indexed) return indexed;
		const input = method === "GET" ? undefined : await body();

		if (rest === "/registry/uploaders" && method === "GET")
			return json([
				{
					url: "/vector/api/template/import-serialized",
					maxFileSizeInBytes: null,
					operation: null,
					regex: ".*\\.code-template\\.json",
					type: "filenameMatching",
				},
				{
					url: "/contour/api/macros/update-from-browser",
					maxFileSizeInBytes: null,
					operation: null,
					regex: ".*\\.macro$",
					type: "filenameMatching",
				},
				{
					url: "/foundry-templates/api/templates/import",
					maxFileSizeInBytes: null,
					operation: null,
					regex: ".*\\.template.tgz",
					type: "filenameMatching",
				},
				{
					url: "/contour/api/macros/import-legacy",
					maxFileSizeInBytes: null,
					operation: null,
					regex: ".*\\.legacy-macro$",
					type: "filenameMatching",
				},
				{
					url: "/blobster/api/salt",
					maxFileSizeInBytes: null,
					operation: "salt:blobster:create",
					regex: null,
					type: "fallback",
				},
				{
					url: "/blobster/api/foundry",
					maxFileSizeInBytes: null,
					operation: null,
					regex: ".*\\.(csv|tsv)(\\.bz2|\\.bzip2|\\.gz)?$",
					type: "filenameMatching",
				},
				{
					url: "/slate/api/documents/import",
					maxFileSizeInBytes: null,
					operation: null,
					regex: ".*\\.slate.json",
					type: "filenameMatching",
				},
			]);

		if (rest === "/categories" && method === "GET")
			return json({
				values: (await visibleCategories()).map(categoryView),
				nextPageToken: null,
			});

		if (rest === "/categories" && method === "POST") {
			const name = cleanName(input?.name);
			if (!name) return invalid("Compass:IllegalName");
			if (
				state.categories.some(
					(item) => item.name.toLowerCase() === name.toLowerCase(),
				)
			)
				return conflict("Compass:DuplicateName");
			const organizationMarkings = markingIdsOf(input?.organizationMarkingIds);
			const refused = await refuseMarkingUse(organizationMarkings);
			if (refused) return refused;
			const stamp = stampNow();
			const category: TagCategory = {
				rid: `ri.compass.main.category.${crypto.randomUUID()}`,
				name,
				shortDescription: input?.shortDescription ?? null,
				color: input?.color ?? null,
				created: stamp,
				modified: stamp,
				organizationMarkings,
			};
			state.categories.push(category);
			await saveState();
			return json(category);
		}

		const categoryPath = rest.match(/^\/categories\/([^/]+)(\/tags)?$/);
		if (categoryPath) {
			const found = state.categories.find(
				(item) => item.rid === decodeURIComponent(categoryPath[1]),
			);
			if (!found) return notFound();
			if (!categoryPath[2] && method === "PUT" && !(await mayChange(found.rid, found.created.userId, "compass:tags:edit-category")))
				return denied();
			if (categoryPath[2] && method === "POST") {
				const name = cleanName(input?.name);
				if (!name) return invalid("Compass:IllegalName");
				if (
					state.tags.some(
						(tag) =>
							tag.category === found.rid &&
							tag.name.toLowerCase() === name.toLowerCase(),
					)
				)
					return conflict("Compass:DuplicateName");
				const stamp = stampNow();
				const tag: Tag = {
					rid: `ri.compass.main.tag.${crypto.randomUUID()}`,
					name,
					shortDescription: input?.shortDescription ?? null,
					category: found.rid,
					created: stamp,
					modified: stamp,
				};
				state.tags.push(tag);
				await saveState();
				return json(tag);
			}
			if (!categoryPath[2] && method === "PUT") {
				const name = cleanName(input?.name);
				if (name && state.categories.some((item) => item.rid !== found.rid && item.name.toLowerCase() === name.toLowerCase()))
					return conflict("Compass:DuplicateName");
				const markings = patchMarkings(found.organizationMarkings, input?.organizationMarkingPatches);
				const refused = await refuseMarkingUse(markings.filter((id) => !found.organizationMarkings.includes(id)));
				if (refused) return refused;
				found.organizationMarkings = markings;
				if (name) found.name = name;
				if ("shortDescription" in (input ?? {}))
					found.shortDescription = input.shortDescription ?? null;
				if ("color" in (input ?? {})) found.color = input.color ?? null;
				found.modified = stampNow();
				await saveState();
				return json(found);
			}
		}

		const tagPath = rest.match(/^\/(?:v2\/)?tags\/([^/]+)$/);
		if (tagPath && method === "PUT") {
			const found = state.tags.find(
				(item) => item.rid === decodeURIComponent(tagPath[1]),
			);
			if (!found) return notFound();
			if (!(await mayChange(found.rid, found.created.userId, "compass:tags:edit-tag"))) return denied();
			const name = cleanName(input?.name);
			if (input?.name != null && !name) return invalid("Compass:IllegalName");
			if (input?.shortDescription != null && typeof input.shortDescription !== "string") return invalid("Default:InvalidArgument");
			if (
				name &&
				state.tags.some(
					(tag) =>
						tag.rid !== found.rid &&
						tag.category === found.category &&
						tag.name.toLowerCase() === name.toLowerCase(),
				)
			)
				return conflict("Compass:DuplicateName");
			if (name) found.name = name;
			if ("shortDescription" in (input ?? {}))
				found.shortDescription = input.shortDescription ?? null;
			found.modified = stampNow();
			await saveState();
			return json(found);
		}

		if (rest === "/batch/tags/find-tags" && method === "POST") {
			const query = cleanName(input?.query ?? input?.text ?? input?.name).toLowerCase();
			const category = input?.categoryRid;
			const visible = new Set((await visibleCategories()).map((item) => item.rid));
			return json(state.tags.filter((tag) => visible.has(tag.category) &&
				(!query || tag.name.toLowerCase().includes(query)) &&
				(typeof category !== "string" || tag.category === category),
			));
		}

		const categoryRoles = rest.match(/^\/categories\/([^/]+)\/roles$/);
		if (categoryRoles && method === "GET") {
			const rid = decodeURIComponent(categoryRoles[1]);
			const category = state.categories.find((item) => item.rid === rid);
			return category ? json(grantsOf(rid, category.created.userId)) : notFound();
		}
		const tagRoles = rest.match(/^\/tags\/([^/]+)\/roles$/);
		if (tagRoles && method === "GET") {
			const rid = decodeURIComponent(tagRoles[1]);
			const tag = state.tags.find((item) => item.rid === rid);
			return tag ? json(grantsOf(rid, tag.created.userId)) : notFound();
		}

		if (rest === "/batch/categories" && method === "POST") {
			const wanted = new Set(ridsOf(input));
			return json(
				Object.fromEntries(
					(await visibleCategories())
						.filter((item) => wanted.has(item.rid))
						.map((item) => [item.rid, item]),
				),
			);
		}

		if (rest === "/batch/tags" && method === "POST") {
			const wanted = new Set(ridsOf(input));
			return json(
				Object.fromEntries(
					state.tags
						.filter((item) => wanted.has(item.rid))
						.map((item) => [item.rid, item]),
				),
			);
		}

		if (rest === "/batch/categories" && method === "DELETE") {
			const wanted = new Set(ridsOf(input));
			for (const category of state.categories)
				if (wanted.has(category.rid) && !(await mayChange(category.rid, category.created.userId, "compass:tags:delete-category")))
					return denied();
			state.categories = state.categories.filter(
				(item) => !wanted.has(item.rid),
			);
			const gone = new Set(
				state.tags
					.filter((tag) => wanted.has(tag.category))
					.map((tag) => tag.rid),
			);
			state.tags = state.tags.filter((tag) => !gone.has(tag.rid));
			for (const [rid, tagRids] of Object.entries(state.tagged))
				state.tagged[rid] = tagRids.filter((item) => !gone.has(item));
			await saveState();
			return noContent();
		}

		if (rest === "/batch/tags" && method === "DELETE") {
			const wanted = new Set(ridsOf(input));
			for (const tag of state.tags)
				if (wanted.has(tag.rid) && !(await mayChange(tag.rid, tag.created.userId, "compass:tags:delete-tag")))
					return denied();
			state.tags = state.tags.filter((tag) => !wanted.has(tag.rid));
			for (const [rid, tagRids] of Object.entries(state.tagged))
				state.tagged[rid] = tagRids.filter((item) => !wanted.has(item));
			await saveState();
			return noContent();
		}

		if (rest === "/batch/tags/resources" && method === "PUT")
			return json(
				Object.fromEntries(
					ridsOf(input).map((rid) => [rid, tagsOf(rid).map((tag) => tag.rid)]),
				),
			);

		const tagsForResource = rest.match(/^\/tags\/resources\/([^/]+)$/);
		if (tagsForResource && method === "PUT") {
			const rid = decodeURIComponent(tagsForResource[1]);
			const resource = byRid(rid);
			if (!resource) return notFound();
			state.tagged[rid] = applyDiff(
				state.tagged[rid] ?? [],
				input?.tagsDiff,
				(tagRid) => state.tags.some((tag) => tag.rid === tagRid),
			);
			resource.updatedAt = new Date().toISOString();
			saveState();
			scheduleFlush();
			return json(state.tagged[rid]);
		}

		if (rest === "/collections" && method === "GET")
			return json({
				values: await Promise.all(state.collections.map(collectionRecord)),
				nextPageToken: null,
			});

		if (rest === "/collections" && method === "POST") {
			const name = cleanName(input?.name);
			if (!name) return invalid("Compass:IllegalName");
			if (
				state.collections.some(
					(item) => item.name.toLowerCase() === name.toLowerCase(),
				)
			)
				return conflict("Compass:DuplicateName");
			const stamp = stampNow();
			const collection: Collection = {
				rid: `ri.compass.main.collection.${crypto.randomUUID()}`,
				name,
				description: input?.shortDescription ?? null,
				created: stamp,
				modified: stamp,
				organizationMarkings: Array.isArray(input?.organizationMarkingIds)
					? input.organizationMarkingIds.filter((id: unknown): id is string => typeof id === "string")
					: [],
				resourceRids: [],
			};
			state.collections.push(collection);
			saveState();
			return json(collection.rid);
		}

		if (rest === "/collections/children" && method === "GET")
			return json({
				values: resources
					.filter((resource) => !trashedRids.has(resource.rid))
					.flatMap((resource) => {
						const cols = collectionsOf(resource.rid);
						const isPromoted = state.statuses[resource.rid] === "PROMOTED";
						if (!isPromoted && cols.length === 0) return [];
						return [
							{
								...decorate(resource),
								collections: Object.fromEntries(
									cols.map((col, idx) => [col.rid, idx]),
								),
							},
						];
					}),
				nextPageToken: null,
			});

		if (rest === "/batch/collections/resources/update" && method === "POST") {
			const diffType = String(input?.diffType ?? "ADD");
			const map =
				(input?.collectionsToUpdatingResources as
					| Record<string, string[]>
					| undefined) ?? {};
			for (const collection of state.collections)
				if (Object.hasOwn(map, collection.rid) && !(await mayCurate(collection, diffType))) return denied();
			for (const [collectionRid, rids] of Object.entries(map)) {
				const collection = state.collections.find(
					(item) => item.rid === collectionRid,
				);
				if (!collection || !Array.isArray(rids)) continue;
				const diff = Object.fromEntries(
					rids
						.filter((rid): rid is string => typeof rid === "string")
						.map((rid) => [rid, diffType]),
				);
				collection.resourceRids = applyDiff(
					collection.resourceRids,
					diff,
					() => true,
				);
			}
			saveState();
			return noContent();
		}

		if (rest === "/collections/project" && method === "POST")
			return json(
				Object.fromEntries(
					await Promise.all(
						ridsOf(input).map(async (rid) => [
							rid,
							await Promise.all(collectionsOf(rid).map(collectionRecord)),
						]),
					),
				),
			);

		if (rest === "/batch/collections" && method === "POST") {
			const wanted = new Set(ridsOf(input));
			return json(
				Object.fromEntries(
					await Promise.all(
						state.collections
							.filter((item) => wanted.has(item.rid))
							.map(async (item) => [item.rid, await collectionRecord(item)]),
					),
				),
			);
		}

		if (rest === "/batch/collections/resources" && method === "PUT")
			return json(
				Object.fromEntries(
					ridsOf(input).map((rid) => [
						rid,
						collectionsOf(rid).map((item) => item.rid),
					]),
				),
			);

		if (rest === "/batch/collections/children" && method === "POST")
			return json(
				Object.fromEntries(
					ridsOf(input).flatMap((rid) => {
						const found = state.collections.find((item) => item.rid === rid);
						return found
							? [
									[
										rid,
										{
											values: found.resourceRids.map((childRid) => ({
												childRid,
											})),
											nextPageToken: null,
										},
									],
								]
							: [];
					}),
				),
			);

		const collectionsForResource = rest.match(
			/^\/collections\/resources\/([^/]+)$/,
		);
		if (collectionsForResource && method === "PUT") {
			const rid = decodeURIComponent(collectionsForResource[1]);
			if (!byRid(rid)) return notFound();
			const collectionDiff = (input?.collectionDiff as Record<string, string> | undefined) ?? {};
			for (const collection of state.collections)
				if (Object.hasOwn(collectionDiff, collection.rid) && !(await mayCurate(collection, collectionDiff[collection.rid]))) return denied();
			for (const [collectionRid, action] of Object.entries(collectionDiff)) {
				const collection = state.collections.find(
					(item) => item.rid === collectionRid,
				);
				if (!collection) continue;
				collection.resourceRids = applyDiff(
					collection.resourceRids,
					{ [rid]: action },
					() => true,
				);
			}
			saveState();
			return json(collectionsOf(rid).map((item) => item.rid));
		}

		const collectionPath = rest.match(
			/^\/collections\/([^/]+)(\/children|\/resources\/order)?$/,
		);
		if (collectionPath) {
			const found = state.collections.find(
				(item) => item.rid === decodeURIComponent(collectionPath[1]),
			);
			if (!found) return notFound();
			if (
				(method === "PUT" || method === "DELETE") &&
				!(await mayChange(found.rid, found.created.userId, method === "DELETE" ? "compass:collections:delete" : "compass:collections:edit-settings"))
			)
				return denied();
			if (collectionPath[2] === "/children" && method === "GET")
				return json({
					values: found.resourceRids
						.filter((rid) => byRid(rid))
						.map((childRid) => ({ childRid })),
					nextPageToken: null,
				});
			if (collectionPath[2] === "/resources/order") {
				if (method === "PUT") {
					const order = Array.isArray(input?.collectionChildRids)
						? input.collectionChildRids.filter(
								(rid: unknown): rid is string => typeof rid === "string",
							)
						: [];
					const restRids = found.resourceRids.filter(
						(rid) => !order.includes(rid),
					);
					found.resourceRids = [
						...order.filter((rid: string) => found.resourceRids.includes(rid)),
						...restRids,
					];
					found.isOrdered = true;
				} else if (method === "DELETE") {
					found.isOrdered = false;
				}
				found.modified = stampNow();
				saveState();
				return noContent();
			}
			if (!collectionPath[2] && method === "PUT") {
				const name = cleanName(input?.name);
				if (name) found.name = name;
				if ("shortDescription" in (input ?? {}))
					found.description = input.shortDescription ?? null;
				if ("longDescription" in (input ?? {}))
					found.longDescription = input.longDescription ?? "";
				if (Array.isArray(input?.requiredCategories))
					found.requiredCategories = input.requiredCategories.filter(
						(rid: unknown): rid is string => typeof rid === "string",
					);
				if ("defaultGroupingCategory" in (input ?? {})) {
					const raw = input.defaultGroupingCategory;
					found.defaultGroupingCategory =
						raw && typeof raw === "object"
							? ((raw as { defaultGroupingCategory?: string | null })
									.defaultGroupingCategory ?? null)
							: typeof raw === "string"
								? raw
								: null;
				}
				if (Array.isArray(input?.organizationMarkingPatches))
					found.organizationMarkings = applyDiff(
						found.organizationMarkings ?? [],
						Object.fromEntries(
							input.organizationMarkingPatches
								.filter((patch: { markingId?: unknown }) => typeof patch?.markingId === "string")
								.map((patch: { markingId: string; patchOperation: string }) => [patch.markingId, patch.patchOperation]),
						),
						() => true,
					);
				found.modified = stampNow();
				await saveState();
				return json(await collectionRecord(found));
			}
			if (!collectionPath[2] && method === "DELETE") {
				state.collections = state.collections.filter((item) => item !== found);
				saveState();
				return noContent();
			}
		}

		if (rest === "/batch/resources/status" && method === "PUT") {
			const entries = Object.entries(
				(input?.resourceStatusRequests ?? {}) as Record<
					string,
					{ type?: string; deprecated?: Partial<Deprecation> } | null
				>,
			);
			const known = ["promoted", "deprecated", "noStatus"];
			if (entries.some(([, request]) => !known.includes(request?.type ?? "")))
				return invalidArgument();
			for (const [rid, request] of entries) {
				if (!byRid(rid)) continue;
				delete state.statuses[rid];
				delete state.deprecations[rid];
				if (request?.type === "promoted") state.statuses[rid] = "PROMOTED";
				if (request?.type !== "deprecated") continue;
				state.statuses[rid] = "DEPRECATED";
				state.deprecations[rid] = {
					...request.deprecated,
					alternativeResources: request.deprecated?.alternativeResources ?? {},
				};
			}
			saveState();
			return noContent();
		}

		if (rest === "/web-links" && method === "POST") {
			const parent = byRid(input?.parentId);
			const name = cleanName(input?.name);
			const address = cleanName(input?.address);
			if (
				!parent ||
				!["compass-folder", "compass-project"].includes(parent.type) ||
				!name ||
				name.includes("/") ||
				!address
			)
				return invalid("Compass:InvalidUrl");
			await requireWrite(parent.rid);
			if (childrenOf(parent.rid).some((item) => item.name === name))
				return conflict("Compass:DuplicateName");
			const time = new Date().toISOString();
			const resource: Resource = {
				rid: `ri.compass.main.web-link.${crypto.randomUUID()}`,
				name,
				type: "web-link",
				parent: parent.rid,
				createdBy: me.id,
				createdAt: time,
				updatedAt: time,
			};
			resources.push(resource);
			state.webLinks[resource.rid] = address;
			saveState();
			scheduleFlush();
			return json(decorate(resource));
		}

		if (
			["/trash/delete", "/trash/service-projects/delete", "/trash/unregister-from-compass"].includes(rest) &&
			method === "POST"
		) {
			const wanted = ridsOf(input);
			await requireWrite(...wanted);
			if (wanted.some((rid) => rid === "ri.compass.main.folder.0" || rid === "ri.compass.main.folder.home")) return invalid("Compass:CannotPerformReservedOperationOnOntologyResources");
			const waived =
				rest === "/trash/unregister-from-compass" ||
				url.searchParams.getAll("deleteOptions").flatMap((value) => value.split(",")).includes("DO_NOT_REQUIRE_TRASHED");
			const live = new Set(
				waived ? [] : wanted.filter((rid) => {
					const resource = byRid(rid);
					return resource && !isTrashed(resource);
				}),
			);
			const records = wanted.flatMap((rid) => {
				const resource = live.has(rid) ? undefined : byRid(rid);
				return resource ? [resource, ...descendantsOf(rid)].map(deletedRecord) : [];
			});
			for (const record of records) await kvSet(deletedNamespace, record.rid, record);
			const results = wanted.map((rid) => {
				const resource = byRid(rid);
				if (live.has(rid)) return { type: "failure", failure: { rid } };
				if (!resource) return { type: "notFound", notFound: { rid } };
				const doomed = [resource, ...descendantsOf(rid)];
				for (const item of doomed) {
					const index = resources.findIndex((entry) => entry.rid === item.rid);
					if (index >= 0) resources.splice(index, 1);
					trashedRids.delete(item.rid);
					dropResource(item.rid);
				}
				return { type: "success", success: { rid } };
			});
			await kvSet("compass", "trash", [...trashedRids]);
			scheduleFlush();
			return json(results);
		}

		if (
			method === "POST" && (rest === "/batch/trash/service-projects/add" ||
			rest === "/batch/trash/service-projects/restore")
		) {
			const rids = ridsOf(input);
			await requireWrite(...rids);
			if (rids.some((rid) => !byRid(rid) || rid === "ri.compass.main.folder.0" || rid === "ri.compass.main.folder.home")) return invalid("Compass:CannotPerformReservedOperationOnOntologyResources");
			for (const rid of rids) {
				if (rest.endsWith("/add")) trashedRids.add(rid);
				else trashedRids.delete(rid);
			}
			await kvSet("compass", "trash", [...trashedRids]);
			return json(null);
		}

		if (rest === "/trash/are-tracked-permanently-deleted-rids" && method === "PUT") {
			const entries = await Promise.all(ridsOf(input).map(async (rid) => [rid, Boolean(await kvGet<DeletedRecord>(deletedNamespace, rid))]));
			return json(Object.fromEntries(entries));
		}

		const deletedPath = rest.match(/^\/trash\/([^/]+)\/(permanently-deleted-rids|permanently-deleted-projects)$/);
		if (deletedPath && method === "GET") {
			const owner = decodeURIComponent(deletedPath[1]);
			const rows = await pg`select value from kv where namespace = ${deletedNamespace} order by key`;
			const records = rows.map((row) => row.value as DeletedRecord).filter((record) =>
				deletedPath[2] === "permanently-deleted-projects"
					? record.type === "compass-project" && record.namespaceRid === owner
					: record.projectRid === owner && record.rid !== owner,
			);
			const offset = Math.max(0, Number(url.searchParams.get("pageToken")) || 0);
			const size = Math.max(1, Math.min(1000, Number(url.searchParams.get("pageSize")) || 100));
			return json({ values: records.slice(offset, offset + size).map((record) => record.rid), nextPageToken: offset + size < records.length ? String(offset + size) : null });
		}

		const registration = rest.match(/^\/trash\/(register|unregister)-(namespaces|projects|resources)-for-deletion(-v2)?$/);
		if (registration && method === "POST") {
			for (const rid of ridsOf(input)) {
				const key = `${registration[2]}:${rid}`;
				if (registration[1] === "register") await kvSet(registrationNamespace, key, { rid, kind: registration[2] });
				else await pg`delete from kv where namespace = ${registrationNamespace} and key = ${key}`;
			}
			return noContent();
		}

		const branchAction = rest.match(
			/^\/resources\/([^/]+)\/branch(?:\/([^/]+))?$/,
		);
		if (branchAction) {
			const rid = decodeURIComponent(branchAction[1]);
			if (!byRid(rid)) return notFound();
			const existing = await compassBranches(rid);
			const requestedRid = branchAction[2] ? decodeURIComponent(branchAction[2]) : undefined;
			if (method === "DELETE") {
				const next = existing.filter((branch) => branch.rid !== requestedRid);
				if (next.length === existing.length) return notFound();
				await putCompassBranches(rid, next);
				return noContent();
			}
			const name = cleanName(input?.name) || "master";
			const found = existing.find((branch) => branch.rid === requestedRid || branch.name === name);
			const value = found ? { ...found, ...input, rid: found.rid, resourceRid: rid, modified: stampNow() } : compassBranch(rid, name, requestedRid, input);
			await putCompassBranches(rid, [...existing.filter((branch) => branch.rid !== value.rid), value]);
			return json(value);
		}

		if ((rest === "/batch/branches" || rest === "/batch/branches/patch") && (method === "POST" || method === "DELETE")) {
			const groups = input?.branches ?? input ?? {};
			const results: Record<string, unknown> = {};
			for (const [rid, values] of Object.entries(groups)) {
				if (!byRid(rid) || !Array.isArray(values)) continue;
				let existing = rest === "/batch/branches" && method === "POST" ? [] : await compassBranches(rid);
				if (method === "DELETE") existing = existing.filter((branch) => !values.includes(branch.rid));
				else {
					for (const value of values as Array<Record<string, unknown>>) {
						const name = cleanName(value?.name) || "master";
						const branchRid = typeof value?.rid === "string" ? value.rid : undefined;
						const found = existing.find((branch) => branch.rid === branchRid || branch.name === name);
						const next = found ? { ...found, ...value, rid: found.rid, resourceRid: rid, modified: stampNow() } : compassBranch(rid, name, branchRid, value);
						existing = [...existing.filter((branch) => branch.rid !== next.rid), next];
					}
				}
				await putCompassBranches(rid, existing);
				results[rid] = existing;
			}
			return method === "DELETE" ? noContent() : json({ branches: results });
		}

		if (
			rest === "/branch/protection/batch-set" ||
			rest === "/branch/protection/project/batch" ||
			rest === "/branch/protection/project/policy/create" ||
			rest === "/branch/protection/project/policy/update" ||
			rest === "/branch/protection/project/policy"
		) {
			if (method === "PUT" && rest === "/branch/protection/project/batch")
				return json(
					Object.fromEntries(
						ridsOf(input).map((rid) => [
							rid,
							{ policies: [], protectedBranches: [] },
						]),
					),
				);
			return method === "DELETE" ? noContent() : json({});
		}
		if (rest === "/branch/protection/batch-get")
			return json(
				Object.fromEntries(
					ridsOf(input).map((rid) => [
						rid,
						{ isProtected: false, protectedBranches: [] },
					]),
				),
			);
		if (rest === "/branches-for-resources" && method === "PUT")
			return json(Object.fromEntries(ridsOf(input).flatMap((rid) => {
				const resource = byRid(rid);
				if (!resource) return [];
				return [[rid, catalogNames(resource).map((name) => derivedOf(resource, name))]];
			})));
		if (rest === "/registry/default-branch-name-json" && method === "GET")
			return json((await kvGet<{ name: string }>("compass-registry", "default-branch-name"))?.name ?? "master");

		if (
			["/aggregate-field", "/compass/v0/aggregate-field"].includes(rest) &&
			method === "POST"
		) {
			const fields: string[] = Array.isArray(input?.aggregateFields)
				? input.aggregateFields
				: [];
			const query = input?.searchQuery;
			const text = typeof query?.text === "string" ? query.text.trim().toLowerCase() : "";
			const visible = await readabilityFor();
			const indexed = await indexedMatches(text);
			const live = resources.filter((resource) =>
				!isTrashed(resource) && visible(resource.rid) && matchesSearch(resource, query?.filter) &&
				(!text || indexed.has(resource.rid) || `${resource.name} ${resource.description ?? ""}`.toLowerCase().includes(text)),
			);
			return json(
				fields.map((aggregateField) => ({
					aggregateField,
					statistics:
						aggregateField === "TAGS_FIELD"
							? countBy(
									live.flatMap((resource) => state.tagged[resource.rid] ?? []),
								)
							: aggregateField === "COLLECTIONS_FIELD"
								? countBy(
										live.flatMap((resource) =>
											collectionsOf(resource.rid).map((item) => item.rid),
										),
									)
								: countBy(live.map(resourceTypeKey)),
				})),
			);
		}

		if (rest === "/roles" && method === "POST")
			return json({
				resourceRolesResultMap: Object.fromEntries(
					ridsOf(input).map((rid) => [
						rid,
						{
							disableInheritedPermissionsType: null,
							grants: grantsOf(rid),
						},
					]),
				),
			});

		const roleUpdate = rest.match(/^\/roles(?:\/v2)?\/([^/]+)$/);
		if (roleUpdate && method === "POST" && roleUpdate[1] !== "bulk") {
			const rid = decodeURIComponent(roleUpdate[1]);
			if (!byRid(rid)) return notFound();
			await requireRoleChange(rid);
			const grants = applyGrantPatches(
				rid,
				input?.grantPatches ?? input?.patches ?? input?.roleGrantPatches,
			);
			return json({ disableInheritedPermissionsType: null, grants });
		}

		if (rest === "/roles/v2/bulk" && method === "POST") {
			const updates = Array.isArray(input?.updates) ? input.updates : [];
			await requireRoleChange(
				...updates
					.map((entry: { rid?: unknown }) => entry?.rid)
					.filter((rid: unknown): rid is string => typeof rid === "string" && Boolean(byRid(rid))),
			);
			for (const entry of updates)
				if (typeof entry?.rid === "string" && byRid(entry.rid))
					applyGrantPatches(entry.rid, entry.grantPatches ?? entry.patches);
			return noContent();
		}

		const projectUpdate = rest.match(/^\/hierarchy\/projects\/([^/]+)$/);
		if (projectUpdate && method === "POST") {
			const rid = decodeURIComponent(projectUpdate[1]);
			const project = byRid(rid);
			if (project?.type !== "compass-project") return notFound();
			if (input?.roleGrantPatches) {
				await requireRoleChange(rid);
				applyGrantPatches(rid, input.roleGrantPatches);
			}
			return json(projectRecord(project));
		}

		if (rest === "/hierarchy/v2/roles/all" && method === "POST")
			return json(
				Object.fromEntries(
					ridsOf(input).map((rid) => [
						rid,
						[
							{
								role: "compass:manage",
								principal: { type: "USER", id: me.id },
							},
						],
					]),
				),
			);

		if (rest === "/hierarchy/v2/roles/effective/grants" && method === "PUT")
			return json({
				effectiveRoleGrants: Object.fromEntries(
					ridsOf(input).map((rid) => [
						rid,
						[
							{
								role: "compass:manage",
								principal: { type: "USER", id: me.id },
							},
						],
					]),
				),
			});

		if (rest === "/hierarchy/v2/roles/effective/principals" && method === "PUT")
			return json({
				effectiveRoles: Object.fromEntries(
					ridsOf(input).map((rid) => [rid, ["compass:manage"]]),
				),
			});

		if (
			rest === "/projects/previews/batch-get/granted-roles" &&
			method === "PUT"
		)
			return json(
				Object.fromEntries(
					ridsOf(input).flatMap((rid) => {
						const resource = byRid(rid);
						return resource?.type === "compass-project"
							? [[rid, [...new Set(grantsOf(rid).map((grant) => grant.role))]]]
							: [];
					}),
				),
			);

		const projectPreview = rest.match(/^\/projects\/([^/]+)\/preview$/);
		if (projectPreview) {
			const project = byRid(decodeURIComponent(projectPreview[1]));
			if (project?.type !== "compass-project") return notFound();
			if (method === "PUT") {
				await kvSet("compass-project-preview", project.rid, input ?? {});
				if (typeof input?.longDescription === "string") project.longDescription = input.longDescription;
				project.updatedAt = new Date().toISOString();
				scheduleFlush();
				return noContent();
			}
			if (method === "GET") {
				const preview =
					(await kvGet<Record<string, unknown>>(
						"compass-project-preview",
						project.rid,
					)) ?? {};
				return json({
					projectRid: project.rid,
					projectName: project.name,
					longDescription: project.longDescription ?? preview.longDescription ?? "",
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
					...preview,
				});
			}
		}

		if (rest === "/hierarchy/organization-rids" && method === "GET")
			return json([org.rid]);

		if (rest === "/batch/groups/members" && method === "POST") {
			const projects = resources
				.filter(
					(item) =>
						item.type === "compass-project" && !trashedRids.has(item.rid),
				)
				.map((item) => item.rid);
			return json(
				Object.fromEntries(
					ridsOf(input).map((rid) => [
						rid,
						{ projects: projects.filter((project) => (organizationOf(project) ?? org.rid) === rid), subGroups: [] },
					]),
				),
			);
		}

		if (rest === "/batch/projects-by-rids" && method === "POST")
			return json(
				Object.fromEntries(
					ridsOf(input).flatMap((rid) => {
						const project = byRid(rid);
						return project?.type === "compass-project"
							? [[rid, projectRecord(project)]]
							: [];
					}),
				),
			);

		if (
			(rest === "/hierarchy/v2/batch/projects" ||
				rest === "/hierarchy/v2/batch/projects-v3") &&
			method === "PUT"
		)
			return json(
				Object.fromEntries(
					ridsOf(input).flatMap((rid) => {
						const project = byRid(rid);
						return project?.type === "compass-project"
							? [[rid, projectRecord(project)]]
							: [];
					}),
				),
			);

		const projectByRid = rest.match(
			/^\/hierarchy\/(v2\/)?(service-)?projects\/([^/]+)$/,
		);
		if (projectByRid) {
			const project = byRid(decodeURIComponent(projectByRid[3]));
			if (project?.type !== "compass-project") return notFound();
			if (method === "POST" || method === "PUT") {
				const name = cleanName(input?.name);
				if (name) project.name = name;
				if (typeof input?.description === "string")
					project.description = input.description;
				project.updatedAt = new Date().toISOString();
				scheduleFlush();
			}
			return json(projectRecord(project));
		}

		if (rest === "/hierarchy/projects/favorites" && method === "GET")
			return json(
				Object.keys(userFavorites()).flatMap((rid) => {
					const project = byRid(rid);
					return project?.type === "compass-project"
						? [projectRecord(project)]
						: [];
				}),
			);

		if (rest === "/hierarchy/projects/favorites-rids" && method === "GET")
			return json(
				Object.keys(userFavorites()).flatMap((rid) =>
					byRid(rid)?.type === "compass-project" ? [{ rid }] : [],
				),
			);

		if (rest === "/hierarchy/projects/favorites" && method === "GET")
			return json(
				Object.keys(state.favorites).flatMap((rid) => {
					const project = byRid(rid);
					return project?.type === "compass-project"
						? [projectRecord(project)]
						: [];
				}),
			);

		if (rest === "/projects/imports/importing-projects" && method === "POST") {
			const entries = Object.entries(state.imports);
			const pairs = await Promise.all(ridsOf(input).map(async rid => {
				await assertAccess(rid);
				const chain = liveChain(rid);
				const projects = [];
				for (const [project, roots] of entries) {
					if (chain.some(parent => roots.includes(parent)) && liveChain(project).length && (await authorize(project)).allowed) projects.push(project);
				}
				return [rid, projects];
			}));
			return json({projectRidsbyResource: Object.fromEntries(pairs)});
		}
		if (rest === "/projects/imports/project-content-root-rids" && method === "POST") {
			const pairs = [];
			for (const rid of ridsOf(input?.projectRids ?? input)) {
				if (byRid(rid)?.type !== "compass-project") continue;
				await assertAccess(rid);
				const roots = [];
				for (const child of childrenOf(rid)) if (!isTrashed(child) && (await authorize(child.rid)).allowed) roots.push(child.rid);
				pairs.push([rid, roots]);
			}
			return json({contentRootRidsByProject: Object.fromEntries(pairs)});
		}
		const importsPath = rest.match(/^\/projects\/imports\/([^/]+)(\/(?:can-import|context|rids|(?:service-projects\/)?import))?$/);
		if (importsPath) {
			const projectRid = decodeURIComponent(importsPath[1]);
			if (byRid(projectRid)?.type !== "compass-project") return notFound();
			await assertAccess(projectRid);
			const current = state.imports[projectRid] ?? [];
			const requested = ridsOf(input);
			const op = importsPath[2];
			if (op === "/can-import" && method === "PUT") {
				await requireWrite(projectRid);
				const violations = await Promise.all(requested.map(async rid => {
					const reason = (await authorize(rid)).allowed ? importViolation(projectRid, rid) : "PERMISSION_DENIED";
					return [rid, reason ? [reason] : []];
				}));
				return json({violations: Object.fromEntries(violations)});
			}
			if (op === "/context" && method === "POST") {
				const directlyInProject = [], importedInProject = [];
				for (const rid of requested) {
					await assertAccess(rid);
					const chain = liveChain(rid);
					if (chain.includes(projectRid)) directlyInProject.push(rid);
					else if (chain.some(parent => current.includes(parent))) importedInProject.push(rid);
				}
				return json({directlyInProject, importedInProject});
			}
			if (op === "/rids" && method === "POST") {
				const values = [];
				if (input?.importType !== "EXTERNAL") for (const rid of current) if (liveChain(rid).length && (await authorize(rid)).allowed) values.push(rid);
				const start = Number(input?.pageToken ?? 0), size = Number(input?.pageSize ?? 1000);
				if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(size) || size <= 0) return invalidArgument("Default:InvalidArgument", { pageToken: input?.pageToken ?? null, pageSize: input?.pageSize ?? null });
				return json({values: values.slice(start, start + size), nextPageToken: start + size < values.length ? String(start + size) : null});
			}
			if (op && op !== "/import" && op !== "/service-projects/import") return undefined;
			if (!importsPath[2] && method === "POST") {
				const external = input?.importFilter === "EXTERNAL";
				const live = [];
				if (!external)
					for (const rid of current)
						if (byRid(rid) && !trashedRids.has(rid) && (await authorize(rid)).allowed) live.push(rid);
				return json({ values: live.map(importEntry), nextPageToken: null });
			}
			if (importsPath[2] && method === "POST") {
				await requireWrite(projectRid);
				for (const rid of requested) await assertAccess(rid);
				updateProjectImports(projectRid, requested);
				await saveState();
				return noContent();
			}
			if (importsPath[2] && method === "DELETE") {
				await requireWrite(projectRid);
				const gone = new Set(requested);
				state.imports[projectRid] = current.filter((rid) => !gone.has(rid));
				await saveState();
				return noContent();
			}
		}

		return undefined;
	},
};

export const compassExtras = svc;
