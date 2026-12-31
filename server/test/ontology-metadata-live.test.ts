import { beforeAll, expect, test } from "bun:test";
import { kvSet } from "../db";
import { dispatch, loadServices } from "../router";

type Json = ReturnType<typeof JSON.parse>;

const prefix = "/ontology-metadata/api";
const ont = "ri.ontology.main.ontology.fossantir";
const flight = "ri.ontology.main.object-type.flights";
const airport = "ri.ontology.main.object-type.airports";
const dataset = "ri.foundry.main.dataset.flights";

beforeAll(async () => {
	await loadServices();
});

const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }), url, url.pathname);
	expect(response?.status).toBe(200);
	if (!response) throw new Error(`no response for ${path}`);
	return response.json() as Promise<Json>;
};

test("metadata reads and writes the shared ontology", async () => {
	await kvSet("fossantir", "ontology-feature-configurations", { allowGothamTypeMappingUsage: true });
	expect((await call("GET", "/ontology/featureConfigurations")).allowGothamTypeMappingUsage).toBe(true);
	await kvSet("fossantir", "ontology-feature-configurations", { allowGothamTypeMappingUsage: false });
	expect((await call("GET", "/ontology/featureConfigurations")).allowGothamTypeMappingUsage).toBe(false);

	const created = await call("POST", "/ontology/ontology/modify", {
		sharedPropertyTypesToCreate: { liveprop: { apiName: "liveprop", type: { type: "string", string: {} } } },
		typeGroupsToCreate: { livegroup: { apiName: "livegroup" } },
		interfaceTypesToCreate: { liveinterface: { apiName: "liveinterface" } },
	});
	const shared = created.createdSharedPropertyTypes.liveprop;
	const group = created.createdTypeGroups.livegroup;
	const iface = created.createdInterfaceTypes.liveinterface;
	expect(shared).toBeTruthy();
	const update = await call("POST", "/ontology/ontology/modify", {
		objectTypes: { [flight]: { type: "update", update: { rid: flight, objectType: { apiName: "flights", typeGroups: [group], implementsInterfaces2: [{ interfaceTypeRid: iface }], propertyTypes: { origin: { id: "origin", sharedPropertyTypeId: shared } } } } } },
	});
	expect(update.ontologyVersion).not.toBe(created.ontologyVersion);
	for (const path of ["/ontology/ontology/loadEntities", "/ontology/ontology/load", "/ontology/ontology/load/all", "/ontology/ontology/load/allEntities", "/ontology/ontology/loadMergedRebaseState"]) {
		const value = await call("POST", path, { objectTypes: [flight] });
		expect(value.objectTypes.some((entry: Json) => entry.objectType.rid === flight)).toBe(true);
	}
	const bySource = await call("POST", "/ontology/ontology/bulkLoadEntitiesByDatasources", { datasourceBackingRids: [dataset, "missing"] });
	expect(bySource.entities[0][0].objectType.objectType.rid).toBe(flight);
	expect(bySource.entities[1]).toEqual([]);
	const sources = await call("POST", "/ontology/ontology/load/datasourcesV2", { objectTypes: { [flight]: update.ontologyVersion } });
	expect(sources.objectTypes[flight][0].datasource.dataset.datasetRid).toBe(dataset);
	expect((await call("POST", "/ontology/entityDelegateDataset", { objectTypeRid: flight })).datasetRid).toBe(dataset);
	expect((await call("POST", "/ontology/entityQueryableSource", { objectTypeRid: flight })).queryableSource.dataset.datasetRid).toBe(dataset);
	for (const path of ["/ontology/entityDelegateDataset", "/ontology/entityQueryableSource"]) {
		const selected = await call("POST", path, { objectTypeRid: airport });
		const missing = await call("POST", path, { objectTypeRid: "missing" });
		if (path.endsWith("entityDelegateDataset")) {
			expect(selected.datasetRid).toBe("ri.foundry.main.dataset.airports");
			expect(missing.datasetRid).toBeNull();
		} else {
			expect(selected.queryableSource.dataset.datasetRid).toBe("ri.foundry.main.dataset.airports");
			expect(missing.queryableSource).toBeNull();
		}
	}
	const selectedRebase = await call("POST", "/ontology/ontology/loadMergedRebaseState", { objectTypes: [airport] });
	expect(selectedRebase.objectTypes.map((entry: Json) => entry.objectType.rid)).toEqual([airport]);
	const branch = await call("POST", `/ontology/branch/${ont}/createBranch`, { displayName: "Rebase state branch" });
	const branchGroupId = `branch_group_${crypto.randomUUID().replaceAll("-", "")}`;
	const branchModify = await call("POST", "/ontology/ontology/modify", {
		ontologyBranchRid: branch.ontologyBranchRid,
		typeGroupsToCreate: { [branchGroupId]: { apiName: branchGroupId, displayMetadata: { displayName: "Branch group" } } },
	});
	const branchGroup = branchModify.createdTypeGroups[branchGroupId];
	expect((await call("POST", "/ontology/ontology/loadMergedRebaseState", { typeGroups: [branchGroup] })).typeGroups).toEqual([]);
	const branchRebase = await call("POST", "/ontology/ontology/loadMergedRebaseState", { branchRid: branch.ontologyBranchRid, typeGroups: [branchGroup] });
	expect(branchRebase.typeGroups.map((entry: Json) => entry.typeGroup.rid)).toEqual([branchGroup]);
	const orgBefore = await call("GET", `/ontology/ontology/${ont}/organizationRids`);
	expect(orgBefore.length).toBeGreaterThan(0);
	const markedOrg = `ri.multipass..organization.${crypto.randomUUID()}`;
	await call("PUT", "/ontology/branch/setBranchOrganizationMarkings", { organizationRidByOntologyBranchRid: { [branch.ontologyBranchRid]: markedOrg } });
	expect(await call("GET", `/ontology/ontology/${ont}/organizationRids`)).toContain(markedOrg);
	expect(await call("GET", "/ontology/ontology/missing/organizationRids")).toEqual([]);
	const refs = await call("POST", "/ontology/ontology/getOntologyRidsForEntities", { entityRids: [flight, shared, "missing"] });
	expect(refs.ontologyRids).toEqual({ [flight]: ont, [shared]: ont });
	const reverse = await call("PUT", "/ontology/ontology/load/objectTypesForSharedPropertyTypes", { sharedPropertyTypeRids: [shared] });
	expect(reverse.objectTypeRidsBySharedPropertyTypeRid[shared]).toContain(flight);
	const none = await call("PUT", "/ontology/ontology/load/objectTypesForSharedPropertyTypes", { sharedPropertyTypeRids: ["missing"] });
	expect(none.objectTypeRidsBySharedPropertyTypeRid.missing).toEqual([]);
	const grouped = await call("PUT", "/ontology/ontology/load/entitiesForTypeGroups", { typeGroupRids: [group] });
	expect(grouped.ontologyEntitiesByTypeGroupRids[group].objectTypeRids).toContain(flight);
	const version = update.ontologyVersion;
	const sharedPage = await call("PUT", `/ontology/ontology/load/${ont}/${version}/loadAllSharedPropertyTypes`, { pageSize: 100 });
	expect(sharedPage.sharedPropertyTypes.some((entry: Json) => entry.sharedPropertyType.rid === shared)).toBe(true);
	const groupPage = await call("PUT", `/ontology/ontology/load/${ont}/${version}/loadAllTypeGroups`, { pageSize: 100 });
	expect(groupPage.typeGroups.some((entry: Json) => entry.typeGroup.rid === group)).toBe(true);
	for (const path of ["/ontology/ontology/load/loadAllObjectTypes", `/ontology/ontology/load/${ont}/${version}/loadAllObjectTypes`]) {
		const page = await call("POST", path, { pageSize: 1 });
		const next = await call("POST", path, { pageSize: 1, pageToken: page.nextPageToken });
		expect(page.objectTypes).toHaveLength(1);
		expect(next.objectTypes[0].objectType.rid).not.toBe(page.objectTypes[0].objectType.rid);
	}
	for (const path of ["/ontology/ontology/actionTypesForObjectTypes", "/ontology/ontology/connectedActionTypesForObjectTypes"]) {
		const result = await call("PUT", path, { objectTypeRids: [flight, "missing"] });
		expect(result.actionTypeRidsByObjectTypeRid[flight].length).toBeGreaterThan(0);
		expect(result.actionTypeRidsByObjectTypeRid.missing).toEqual([]);
		const other = await call("PUT", path, { objectTypeRids: [airport] });
		expect(Object.keys(other.actionTypeRidsByObjectTypeRid)).toEqual([airport]);
		expect(other.actionTypeRidsByObjectTypeRid[airport].length).toBeGreaterThan(0);
		expect(other.actionTypeRidsByObjectTypeRid[airport]).not.toEqual(result.actionTypeRidsByObjectTypeRid[flight]);
	}
	const single = await call("PUT", "/ontology/ontology/actionTypesForInterfaceType", { interfaceTypeRid: iface });
	expect(single.actionTypeRids.length).toBeGreaterThan(0);
	const plural = await call("PUT", "/ontology/ontology/actionTypesForInterfaceTypes", { interfaceTypeRids: [iface, "missing"] });
	expect(plural.actionTypeRidsByInterfaceTypeRid[iface]).toEqual(single.actionTypeRids);
	expect(plural.actionTypeRidsByInterfaceTypeRid.missing).toEqual([]);
	const info = await call("POST", "/ontology/ontology/ontologies/load", { ontologyRid: ont });
	expect(info.currentOntologyVersion).toBe(version);
	const all = await call("POST", "/ontology/ontology/ontologies/load/all", {});
	expect(all.ontologies[ont].currentOntologyVersion).toBe(version);
	const bulk = await call("POST", "/ontology/ontology/ontologies/load/bulk", { ontologyRids: [ont, "missing"] });
	expect(Object.keys(bulk.ontologies)).toEqual([ont]);
	const resolved = await call("POST", "/ontology/ontology/ontologies/resolveOntologyRidsByApiNames", { apiNames: ["fossantir", "missing"] });
	expect(resolved.ontologyRidsByApiName).toEqual({ fossantir: ont });
});

test("link and relation metadata is selected from the link store", async () => {
	const result = await call("POST", "/ontology/linkTypesForObjectTypesV2", { objectTypeVersions: { [airport]: "master", missing: "master" } });
	expect(result.linkTypes[airport].length).toBeGreaterThan(0);
	expect(result.linkTypes.missing).toBeUndefined();
	const links = await call("POST", "/ontology/getLinkMetadataForObjectTypes", { objectTypes: [airport, "missing"] });
	expect(links.links[airport].length).toBeGreaterThan(0);
	expect(links.links.missing).toEqual([]);
	const relations = await call("POST", "/ontology/relationsForObjectTypes", { partialObjectTypeVersions: { airports: "master", missing: "master" } });
	expect(relations.bidirectionalRelations.airports.length).toBeGreaterThan(0);
	expect(relations.bidirectionalRelations.missing).toEqual([]);
});
