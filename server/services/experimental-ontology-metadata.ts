import { kvGet, kvSet } from "../db";
import { authorize, READ } from "../lib/access";
import { permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { branchOf, customTypeGroups, discardBranchChanges, earliestEntityAttribution, modifyOntology, objectTraits, refreshBranches, withBranchView } from "../lib/ontology-changes";
import { allLinkTypes, allObjectTypes } from "./ontology-metadata";
import { objectSetObjectTypeRids } from "./object-set-service";
import { clearPreallocatedOntologyDescriptors } from "./marketplace-install";
import { allActionTypes } from "./objects-writeback";
import { json, type Ctx, type Service } from "../router";

const prefix = "/ai-fde/api/experimental";
const ontologyRid = "ri.ontology.main.ontology.fossantir";
const stateNamespace = "experimental-ontology-metadata";
const list = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : typeof value === "string" ? [value] : [];
const entityRids = (request: Record<string, unknown>) => list(request.entityRids ?? request.ontologyEntityRids ?? request.objectTypeRids ?? request.entities);
const knownObjectTypes = (rids: string[]) => {
	const types = allObjectTypes();
	return rids.filter((rid) => types.some((type) => type.rid === rid));
};
const updateStatus = async (rids: string[], kind: string) => {
	const known = knownObjectTypes(rids);
	const types = allObjectTypes();
	if (known.length) await modifyOntology({ objectTypes: Object.fromEntries(known.map((rid) => [rid, { type: "update", update: { rid, objectType: { ...types.find((type) => type.rid === rid), status: { type: kind, [kind]: {} } } } }])) });
	return known;
};

export default {
	name: "experimental-ontology-metadata",
	prefix,
	async handle(ctx: Ctx) {
		const request = ctx.method === "GET" ? {} : await ctx.body();
		const rest = ctx.path.slice(prefix.length);
		const branchRead = ["/bulkLoadOntologyEntitiesForObjectSetResources", "/bulkLoadOntologyEntitiesWithRelationsAndIndexingMetadata", "/ontology/loadActionTypesAndReferencedEntities", "/ontology/getAllCurrentObjectTypeIds"].includes(rest);
		const branch = branchRead ? branchOf(request?.ontologyBranchRid) : undefined;
		return withBranchView(branch, () => handle(ctx));
	},
} satisfies Service;

const handle = async ({ path, method, body }: Ctx) => {
		const rest = path.slice(prefix.length);
		const match = /^\/([^/]+)\/([^/]+)\/discardChanges$/.exec(rest);
		if (method === "POST" && match) {
			const requestedOntology = decodeURIComponent(match[1]);
			const branchRid = decodeURIComponent(match[2]);
			await refreshBranches();
			const branch = branchOf(branchRid);
			if (requestedOntology !== ontologyRid || !branch || branch.status !== "active")
				return json({ errorName: "OntologyBranch:NotFound", errorCode: "NOT_FOUND", parameters: { ontologyBranchRid: branchRid } }, 404);
			if (branch.createdBy !== currentUser().id && !currentUser().isAdmin) return permissionDenied();
			await discardBranchChanges(branchRid);
			return json({ type: "success", success: {} });
		}
		if (method === "POST" && rest === "/getObjectDbs") {
			const request = await body();
			const rids = allObjectTypes().map((type) => type.rid).sort();
			const signature = JSON.stringify(rids);
			const cached = await kvGet<{ signature: string; objectDbs: unknown[] }>(stateNamespace, "object-db-cache");
			if (cached?.signature === signature && request?.ontologyRid === ontologyRid) return json({ objectDbs: cached.objectDbs });
			const objectDbs = rids.length && (!request?.ontologyRid || request.ontologyRid === ontologyRid) ? [{ type: "highbury", rid: "ri.highbury.main.cluster.1", displayMetadata: { displayName: "Local ontology" } }] : [];
			if (request?.ontologyRid === ontologyRid) await kvSet(stateNamespace, "object-db-cache", { signature, objectDbs });
			return json({ objectDbs });
		}
		if (method === "POST" && rest === "/invalidateAllCacheEntries") {
			const cached = await kvGet<{ signature: string; objectDbs: unknown[] }>(stateNamespace, "object-db-cache");
			await kvSet(stateNamespace, "object-db-cache", { signature: "", objectDbs: [] });
			return json({ invalidatedEntries: cached ? 1 : 0 });
		}
		if (method === "GET" && rest === "/tags/migrationCompleted") {
			const dependents = await kvGet<{ entries?: Array<[string, { tags?: unknown[] }]> }>("ontology-provenance", "dependents");
			const entries = dependents?.entries ?? [];
			const migrationCompleted = entries.every(([, dependent]) => Array.isArray(dependent.tags));
			return json({ migrationCompleted });
		}
		const clearDescriptors = /^\/marketplace\/([^/]+)\/([^/]+)\/clearPreallocatedDescriptors$/.exec(rest);
		if (method === "PUT" && clearDescriptors) {
			const cleared = await clearPreallocatedOntologyDescriptors(decodeURIComponent(clearDescriptors[1]), decodeURIComponent(clearDescriptors[2]));
			if (!cleared) return json({ errorName: "Default:NotFound", errorCode: "NOT_FOUND" }, 404);
			return new Response(null, { status: 204 });
		}
		if (method === "PUT" && rest === "/ontology/earliestAttribution") {
			const request = await body();
			const rids = entityRids(request ?? {});
			const entityRid = typeof request?.entityRid === "string" ? request.entityRid : rids[0];
			const attribution = entityRid ? await earliestEntityAttribution(entityRid) : undefined;
			return json({ attribution: attribution ?? null });
		}
		if (method === "POST" && rest === "/ontology/getAllCurrentObjectTypeIds") {
			const request = await body();
			const types = !request?.ontologyRid || request.ontologyRid === ontologyRid ? allObjectTypes() : [];
			const objectTypeIds: string[] = [];
			for (const type of types) if ((await authorize(type.rid, READ)).allowed) objectTypeIds.push(type.id);
			return json({ objectTypeIds });
		}
		if (method === "POST" && ["/bulkLoadDefaultBranchOntologyEntitiesForObjectSetResources", "/bulkLoadOntologyEntitiesForObjectSetResources", "/bulkLoadOntologyEntitiesWithRelationsAndIndexingMetadata"].includes(rest)) {
			const request = await body();
			const resourceRids: string[] = Array.isArray(request?.objectSetResourceRids) ? request.objectSetResourceRids : [];
			const wanted = new Set<string>([...(Array.isArray(request?.objectTypeRids) ? request.objectTypeRids : []), ...(Array.isArray(request?.objectTypeIds) ? request.objectTypeIds : []), ...resourceRids.flatMap(objectSetObjectTypeRids)]);
			const types = allObjectTypes().filter((type) => (!resourceRids.length && !wanted.size) || wanted.has(type.rid) || wanted.has(type.id));
			const ontologyEntitiesByRid = Object.fromEntries(types.map((type) => [type.rid, type]));
			if (rest === "/bulkLoadOntologyEntitiesWithRelationsAndIndexingMetadata") {
				const indexingMetadata = await kvGet<Record<string, unknown>>("experimental-ontology-indexing", ontologyRid) ?? {};
				const relations = allLinkTypes().filter((link) => types.some((type) => JSON.stringify(link).includes(type.rid)));
				return json({ ontologyEntitiesByRid, relations, indexingMetadata });
			}
			return json({ ontologyEntitiesByRid });
		}
		if (method === "POST" && ["/ontology/loadActionTypesAndReferencedEntities", "/ontology/loadDefaultBranchActionTypesAndReferencedEntities"].includes(rest)) {
			const request = await body();
			const wanted = new Set<string>(Array.isArray(request?.actionTypeRids) ? request.actionTypeRids : []);
			const actions = allActionTypes().filter((type) => !wanted.size || wanted.has(type.metadata.rid));
			const actionText = JSON.stringify(actions);
			const referenced = allObjectTypes().filter((type) => actionText.includes(type.rid) || actionText.includes(`"objectTypeId":"${type.id}"`));
			return json({ actionTypes: Object.fromEntries(actions.map((type) => [type.metadata.rid, type])), referencedEntities: Object.fromEntries(referenced.map((type) => [type.rid, type])) });
		}
		const indexing = /^\/indexing-metadata\/([^/]+)\/modify$/.exec(rest);
		if (method === "POST" && indexing) {
			const rid = decodeURIComponent(indexing[1]);
			const request = await body();
			const before = await kvGet<Record<string, unknown>>("experimental-ontology-indexing", rid) ?? {};
			const updated = { ...before, ...request };
			await kvSet("experimental-ontology-indexing", rid, updated);
			return json({ indexingMetadata: updated });
		}
		if (method === "POST" && rest === "/indexing-metadata") {
			const request = await body();
			const rid = String(request?.ontologyRid ?? ontologyRid);
			const metadata = await kvGet<Record<string, unknown>>("experimental-ontology-indexing", rid) ?? {};
			return json({ indexingMetadata: metadata });
		}
		if (method === "POST" && rest === "/ontology/deleteObjectType") {
			const request = await body();
			const rids: string[] = Array.isArray(request?.objectTypeRids) ? request.objectTypeRids : typeof request?.objectTypeRid === "string" ? [request.objectTypeRid] : [];
			const known = knownObjectTypes(rids);
			if (known.length) await modifyOntology({ objectTypes: Object.fromEntries(known.map((rid) => [rid, { type: "delete", rid }])) });
			return json({ deletedObjectTypeRids: known });
		}
		const archive = /^\/([^/]+)\/archive-entities$/.exec(rest);
		if (method === "POST" && archive) {
			const request = await body();
			const archivedEntityRids = await updateStatus(entityRids(request), "archived");
			return json({ archivedEntityRids });
		}
		const deprecate = /^\/ontology\/([^/]+)\/deprecate$/.exec(rest);
		if (method === "POST" && deprecate) {
			const request = await body();
			const deprecatedEntityRids = await updateStatus(entityRids(request), "deprecated");
			return json({ deprecatedEntityRids });
		}
		if (method === "POST" && rest === "/batchedSyncDelete") {
			const request = await body();
			const deletedEntityRids = knownObjectTypes(entityRids(request));
			if (deletedEntityRids.length) await modifyOntology({ objectTypes: Object.fromEntries(deletedEntityRids.map((rid) => [rid, { type: "delete", rid }])) });
			return json({ deletedEntityRids });
		}
		const approve = /^\/ontologies\/([^/]+)\/approveTypeGroupMigration$/.exec(rest);
		if (method === "PUT" && approve) {
			const rid = decodeURIComponent(approve[1]);
			const approved = await kvGet<string[]>(stateNamespace, "type-group-migrations") ?? [];
			if (!approved.includes(rid)) approved.push(rid);
			await kvSet(stateNamespace, "type-group-migrations", approved);
			return json({ approved: true, ontologyRid: rid });
		}
		const unsafe = /^\/ontologies\/([^/]+)\/objectTypesWithUnsafeTypeGroups$/.exec(rest);
		if (method === "GET" && unsafe) {
			const objectTypeRids = allObjectTypes().filter((type) => (objectTraits(type.id)?.typeGroups.length ?? 0) > 1).map((type) => type.rid);
			return json({ objectTypeRids });
		}
		const assign = /^\/ontology\/([^/]+)\/assignEntitiesToTypeGroups$/.exec(rest);
		if (method === "PUT" && assign) {
			const request = await body();
			const rids = knownObjectTypes(entityRids(request));
			const typeGroupRids = list(request.typeGroupRids ?? request.typeGroups);
			const groups = customTypeGroups();
			if (typeGroupRids.some((rid) => !groups.some((group) => group.rid === rid))) return json({ errorName: "Default:InvalidArgument", errorCode: "INVALID_ARGUMENT" }, 400);
			const types = allObjectTypes();
			if (rids.length) await modifyOntology({ objectTypes: Object.fromEntries(rids.map((rid) => [rid, { type: "update", update: { rid, objectType: { ...types.find((type) => type.rid === rid), typeGroups: typeGroupRids } } }])) });
			return json({ assignments: Object.fromEntries(rids.map((rid) => [rid, typeGroupRids])) });
		}
		if (method === "POST" && rest === "/reportEvents") {
			const request = await body();
			const events = await kvGet<unknown[]>(stateNamespace, "events") ?? [];
			const additions = Array.isArray(request?.events) ? request.events : [request];
			events.push(...additions);
			await kvSet(stateNamespace, "events", events);
			return json({ accepted: additions.length, total: events.length });
		}
		if (method === "GET" && rest === "/typeGroups/migrationStatus") {
			const approvedOntologyRids = await kvGet<string[]>(stateNamespace, "type-group-migrations") ?? [];
			return json({ status: approvedOntologyRids.length ? "COMPLETED" : "PENDING", approvedOntologyRids });
		}
		return undefined;
};
