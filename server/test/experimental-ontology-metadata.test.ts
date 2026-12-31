import { expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { currentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";
import ontology from "../services/ontology-metadata";
import { registerBlockSetVersion } from "../services/marketplace-install";

const ontologyRid = "ri.ontology.main.ontology.fossantir";
const call = async (method: string, path: string, input: unknown = {}, status = 200) => {
	const url = new URL(path, "http://localhost");
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(input) }), url, path);
	expect(response?.status).toBe(status);
	if (!response) throw new Error("missing response");
	return status === 204 ? null : response.json();
};
const metadata = async (path: string, input: unknown) => {
	const url = new URL(`/ontology-metadata/api${path}`, "http://localhost");
	const result = await ontology.handle({ path: url.pathname, url, method: "POST", req: new Request(url, { method: "POST" }), body: async () => input });
	expect(result?.status).toBe(200);
	if (!result) throw new Error("missing result");
	return result.json();
};

test("experimental ontology routes use shared metadata and persist changes", async () => {
	await loadServices();
	const branch = await metadata(`/ontology/branch/${ontologyRid}/createBranch`, { displayName: "experimental test" });
	const rid = branch.ontologyBranchRid;
	const group = `group_${crypto.randomUUID().replaceAll("-", "")}`;
	await metadata("/ontology/v2/modify", { ontologyBranchRid: rid, typeGroupsToCreate: { [group]: { displayMetadata: { displayName: "Test" } } } });
	const before = await metadata(`/ontology/branch/load/${rid}`, {});
	expect(Object.keys(before.ontologyBranch.branchDetails.nonDefault.branchModificationData.affectedTypeGroups)).toHaveLength(1);
	expect(await call("POST", `/ai-fde/api/experimental/${ontologyRid}/${rid}/discardChanges`)).toEqual({ type: "success", success: {} });
	const after = await metadata(`/ontology/branch/load/${rid}`, {});
	expect(after.ontologyBranch.branchDetails.nonDefault.branchModificationData.affectedTypeGroups).toEqual({});
	await call("POST", `/ai-fde/api/experimental/${ontologyRid}/missing/discardChanges`, {}, 404);

	const id = `ops053_${crypto.randomUUID().replaceAll("-", "")}`;
	const created = await metadata("/ontology/v2/modify", { objectTypes: { [id]: { type: "create", create: { objectType: { apiName: id, displayMetadata: { displayName: "Temporary" } } } } } });
	const objectRid = created.createdObjectTypes?.[id] ?? `ri.ontology.main.object-type.${id}`;
	const earliest = await call("PUT", "/ai-fde/api/experimental/ontology/earliestAttribution", { entityRid: objectRid });
	expect(earliest.attribution.ontologyVersion).toBe(created.ontologyVersion);
	expect(earliest.attribution.author).toBe(currentUser().id);
	expect(Number.isFinite(Date.parse(earliest.attribution.lastUpdatedAt))).toBe(true);
	expect(await call("PUT", "/ai-fde/api/experimental/ontology/earliestAttribution", { entityRid: "missing" })).toEqual({ attribution: null });
	const secondId = `ops053_${crypto.randomUUID().replaceAll("-", "")}`;
	const secondRid = `ri.ontology.main.object-type.${secondId}`;
	await metadata("/ontology/v2/modify", { objectTypes: { [secondId]: { type: "create", create: { objectType: { apiName: secondId, displayMetadata: { displayName: "Second" } } } } } });
	const ids = await call("POST", `/ai-fde/api/experimental/ontology/getAllCurrentObjectTypeIds`, { ontologyRid });
	expect(ids.objectTypeIds).toContain(id);
	const noIds = await call("POST", `/ai-fde/api/experimental/ontology/getAllCurrentObjectTypeIds`, { ontologyRid: "unknown" });
	expect(noIds.objectTypeIds).toEqual([]);
	const requested = { objectTypeRids: [objectRid] };
	const selected = await call("POST", `/ai-fde/api/experimental/bulkLoadOntologyEntitiesForObjectSetResources`, requested);
	expect(Object.keys(selected.ontologyEntitiesByRid)).toEqual([objectRid]);
	const defaultSelected = await call("POST", `/ai-fde/api/experimental/bulkLoadDefaultBranchOntologyEntitiesForObjectSetResources`, requested);
	expect(defaultSelected.ontologyEntitiesByRid[objectRid].id).toBe(id);

	const indexingPath = `/ai-fde/api/experimental/indexing-metadata/${ontologyRid}/modify`;
	await call("POST", indexingPath, { [objectRid]: { indexed: false } });
	const index = await call("POST", `/ai-fde/api/experimental/indexing-metadata`, { ontologyRid });
	expect(index.indexingMetadata[objectRid]).toEqual({ indexed: false });
	const related = await call("POST", `/ai-fde/api/experimental/bulkLoadOntologyEntitiesWithRelationsAndIndexingMetadata`, requested);
	expect(related.indexingMetadata[objectRid]).toEqual({ indexed: false });
	expect(related.ontologyEntitiesByRid[objectRid].id).toBe(id);

	const dbs = await call("POST", `/ai-fde/api/experimental/getObjectDbs`, { ontologyRid });
	expect(dbs.objectDbs[0].rid).toBe("ri.highbury.main.cluster.1");
	expect((await call("POST", `/ai-fde/api/experimental/getObjectDbs`, { ontologyRid: "unknown" })).objectDbs).toEqual([]);
	expect((await call("POST", `/ai-fde/api/experimental/invalidateAllCacheEntries`)).invalidatedEntries).toBe(1);
	expect(await kvGet("experimental-ontology-metadata", "object-db-cache")).toEqual({ signature: "", objectDbs: [] });
	await call("POST", `/ai-fde/api/experimental/getObjectDbs`, { ontologyRid });
	expect((await kvGet<{ objectDbs: unknown[] }>("experimental-ontology-metadata", "object-db-cache"))?.objectDbs).toHaveLength(1);
	const priorTags = await kvGet("ontology-provenance", "dependents");
	try {
		await kvSet("ontology-provenance", "dependents", { entries: [["fixture", { resource: "fixture", dependencies: [] }]] });
		expect((await call("GET", `/ai-fde/api/experimental/tags/migrationCompleted`)).migrationCompleted).toBe(false);
		await kvSet("ontology-provenance", "dependents", { entries: [["fixture", { resource: "fixture", dependencies: [], tags: [] }]] });
		expect((await call("GET", `/ai-fde/api/experimental/tags/migrationCompleted`)).migrationCompleted).toBe(true);
	} finally {
		await kvSet("ontology-provenance", "dependents", priorTags ?? { entries: [] });
	}

	const allActions = await call("POST", `/ai-fde/api/experimental/ontology/loadActionTypesAndReferencedEntities`, {});
	const actionRids = Object.keys(allActions.actionTypes);
	expect(actionRids.length).toBeGreaterThan(0);
	const defaultActions = await call("POST", `/ai-fde/api/experimental/ontology/loadDefaultBranchActionTypesAndReferencedEntities`, { actionTypeRids: actionRids.slice(0, 1) });
	expect(Object.keys(defaultActions.actionTypes)).toEqual(actionRids.slice(0, 1));

	const archived = await call("POST", `/ai-fde/api/experimental/${ontologyRid}/archive-entities`, { entityRids: [objectRid] });
	expect(archived.archivedEntityRids).toEqual([objectRid]);
	expect((await call("POST", `/ai-fde/api/experimental/bulkLoadOntologyEntitiesForObjectSetResources`, requested)).ontologyEntitiesByRid[objectRid].status.type).toBe("archived");
	const deprecated = await call("POST", `/ai-fde/api/experimental/ontology/${ontologyRid}/deprecate`, { entityRids: [objectRid] });
	expect(deprecated.deprecatedEntityRids).toEqual([objectRid]);
	expect((await call("POST", `/ai-fde/api/experimental/bulkLoadOntologyEntitiesForObjectSetResources`, requested)).ontologyEntitiesByRid[objectRid].status.type).toBe("deprecated");

	const groupIdOne = `group_${crypto.randomUUID().replaceAll("-", "")}`;
	const groupIdTwo = `group_${crypto.randomUUID().replaceAll("-", "")}`;
	const createdGroups = await metadata("/ontology/v2/modify", { typeGroupsToCreate: { [groupIdOne]: { apiName: groupIdOne }, [groupIdTwo]: { apiName: groupIdTwo } } });
	const groupOne = createdGroups.createdTypeGroups[groupIdOne];
	const groupTwo = createdGroups.createdTypeGroups[groupIdTwo];
	const groups = await call("PUT", `/ai-fde/api/experimental/ontology/${ontologyRid}/assignEntitiesToTypeGroups`, { entityRids: [objectRid], typeGroupRids: [groupOne, groupTwo] });
	expect(groups.assignments[objectRid]).toEqual([groupOne, groupTwo]);
	expect((await call("GET", `/ai-fde/api/experimental/ontologies/${ontologyRid}/objectTypesWithUnsafeTypeGroups`)).objectTypeRids).toContain(objectRid);
	const approval = await call("PUT", `/ai-fde/api/experimental/ontologies/${ontologyRid}/approveTypeGroupMigration`);
	expect(approval.approved).toBe(true);
	expect((await call("GET", `/ai-fde/api/experimental/typeGroups/migrationStatus`)).approvedOntologyRids).toContain(ontologyRid);

	const report = await call("POST", `/ai-fde/api/experimental/reportEvents`, { events: [{ kind: "index", entityRid: objectRid }] });
	expect(report.accepted).toBe(1);
	expect((await kvGet<unknown[]>("experimental-ontology-metadata", "events"))?.at(-1)).toEqual({ kind: "index", entityRid: objectRid });
	expect(await call("PUT", "/ai-fde/api/experimental/ontology/earliestAttribution", { entityRids: [objectRid] })).toEqual(earliest);

	const syncDelete = await call("POST", `/ai-fde/api/experimental/batchedSyncDelete`, { entityRids: [secondRid] });
	expect(syncDelete.deletedEntityRids).toEqual([secondRid]);
	const installationRid = `ri.marketplace.main.installation.${crypto.randomUUID()}`;
	const pendingDescriptor = `descriptor-${crypto.randomUUID()}`;
	const installations = await kvGet<unknown[]>("fossantir", "marketplace-installs") ?? [];
	await kvSet("fossantir", "marketplace-installs", [
		...installations,
		{
			rid: installationRid,
			ontologyRid,
			engine: {
				blocks: {
					[pendingDescriptor]: { status: "pending", kind: "objectType" },
					installed: { status: "installed", kind: "dataset" },
				},
				order: [pendingDescriptor, "installed"],
				remaps: { [pendingDescriptor]: objectRid },
			},
		},
	]);
	expect(await call("PUT", `/ai-fde/api/experimental/marketplace/${ontologyRid}/${installationRid}/clearPreallocatedDescriptors`, {}, 204)).toBeNull();
	const storedInstallations = await kvGet<Array<{ rid: string; engine: { blocks: Record<string, unknown>; order: string[] } }>>("fossantir", "marketplace-installs");
	const storedInstallation = storedInstallations?.find((item) => item.rid === installationRid);
	expect(storedInstallation?.engine.blocks[pendingDescriptor]).toBeUndefined();
	expect(storedInstallation?.engine.blocks.installed).toBeDefined();
	expect(storedInstallation?.engine.order).toEqual(["installed"]);
	await call("PUT", `/ai-fde/api/experimental/marketplace/${ontologyRid}/missing/clearPreallocatedDescriptors`, {}, 404);

	registerBlockSetVersion("customer-orders", {
		versionId: "customer-orders-1",
		inputs: {},
		blocks: [{ id: "pending-action", spec: { kind: "action", apiName: "ops027" } }],
	});
	const registered = await call("POST", "/marketplace/api/block-set-installation/register", { blockSetId: "customer-orders" });
	const registeredBefore = await kvGet<Array<{ rid: string; engine: { blocks: Record<string, unknown> } }>>("fossantir", "marketplace-installs");
	expect(registeredBefore?.find(({ rid }) => rid === registered.installationRid)?.engine.blocks["pending-action"]).toMatchObject({ status: "pending", kind: "action" });
	const stranger = { id: crypto.randomUUID(), username: "stranger", displayName: "stranger", email: "", isAdmin: false };
	const clearPath = `/ai-fde/api/experimental/marketplace/${ontologyRid}/${registered.installationRid}/clearPreallocatedDescriptors`;
	await userContext.run(stranger, () => call("PUT", clearPath, {}, 404));
	const registeredUntouched = await kvGet<Array<{ rid: string; engine: { blocks: Record<string, unknown> } }>>("fossantir", "marketplace-installs");
	expect(registeredUntouched?.find(({ rid }) => rid === registered.installationRid)?.engine.blocks["pending-action"]).toBeDefined();
	await call("PUT", clearPath, {}, 204);
	const registeredAfter = await kvGet<Array<{ rid: string; engine: { blocks: Record<string, unknown> } }>>("fossantir", "marketplace-installs");
	expect(registeredAfter?.find(({ rid }) => rid === registered.installationRid)?.engine.blocks).toEqual({});

	const deletion = await call("POST", `/ai-fde/api/experimental/ontology/deleteObjectType`, { objectTypeRids: [objectRid] });
	expect(deletion.deletedObjectTypeRids).toEqual([objectRid]);
	const remaining = await call("POST", `/ai-fde/api/experimental/ontology/getAllCurrentObjectTypeIds`, { ontologyRid });
	expect(remaining.objectTypeIds).not.toContain(id);
	expect(remaining.objectTypeIds).not.toContain(secondId);
});
