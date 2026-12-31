import { expect, test } from "bun:test";
import ontologyMetadata from "../services/ontology-metadata";

const call = async (path: string, payload: unknown = {}, method = "POST") => {
	const url = new URL(`http://localhost/ontology-metadata/api${path}`);
	const response = await ontologyMetadata.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${path}`);
	return response.json() as Promise<any>;
};

const master = "ri.ontology.main.branch.fossantir-master";
const suffix = crypto.randomUUID().slice(0, 6);
const flat = {
	ontologyBranchRid: master,
	objectTypes: {},
	linkTypes: {},
	actionTypesToCreate: {},
	actionTypesToUpdate: {},
	actionTypesToDelete: [],
	sharedPropertyTypesToCreate: {},
	sharedPropertyTypesToUpdate: {},
	sharedPropertyTypesToDelete: [],
	interfaceTypesToCreate: {},
	interfaceTypesToUpdate: {},
	interfaceTypesToDelete: [],
	typeGroupsToCreate: {},
	typeGroupsToUpdate: {},
	typeGroupsToDelete: [],
};

test("flat client modify creates shared properties, interfaces and type groups wired to an object type", async () => {
	const dry = await call("/ontology/v2/modify/dry-run", flat);
	expect(dry.type).toBe("success");
	const modified = await call("/ontology/v2/modify", {
		...flat,
		sharedPropertyTypesToCreate: {
			[`sp_${suffix}`]: {
				apiName: `sp${suffix}`,
				displayMetadata: { displayName: "Shared", description: null },
				type: { type: "string", string: {} },
			},
		},
		typeGroupsToCreate: {
			[`tg_${suffix}`]: { displayMetadata: { displayName: "Group" } },
		},
		interfaceTypesToCreate: {
			[`if_${suffix}`]: {
				apiName: `if${suffix}`,
				displayMetadata: { displayName: "Iface" },
				propertiesV3: [
					{
						interfacePropertyTypeRidOrIdInRequest: `ip_${suffix}`,
						interfacePropertyTypeModification: {
							type: "sharedPropertyBasedPropertyType",
							sharedPropertyBasedPropertyType: {
								sharedPropertyTypeRidOrIdInRequest: `sp_${suffix}`,
								requireImplementation: true,
							},
						},
					},
				],
			},
		},
	});
	const sharedRid = modified.createdSharedPropertyTypes[`sp_${suffix}`];
	const groupRid = modified.createdTypeGroups[`tg_${suffix}`];
	const interfaceRid = modified.createdInterfaceTypes[`if_${suffix}`];
	expect(sharedRid).toContain(`sp${suffix}`);
	expect(interfaceRid).toContain(`if${suffix}`);

	const objectId = `obj${suffix}`;
	await call("/ontology/v2/modify", {
		...flat,
		objectTypes: {
			[objectId]: {
				type: "create",
				create: {
					objectType: {
						objectTypeId: objectId,
						apiName: objectId,
						displayMetadata: { displayName: "Obj" },
						primaryKeys: [`ri.ontology.main.property.${objectId}.name`],
						propertyTypes: {
							name: {
								id: "name",
								apiName: "name",
								type: { type: "string", string: {} },
								sharedPropertyTypeId: { type: "rid", rid: sharedRid },
							},
						},
						typeGroups: [{ type: "rid", rid: groupRid }],
						implementsInterfaces2: [
							{
								interfaceTypeRidOrIdInRequest: { type: "rid", rid: interfaceRid },
								propertiesV2: [
									{
										interfacePropertyTypeRidOrIdInRequest: {
											type: "idInRequest",
											idInRequest: `ip_${suffix}`,
										},
										propertyImplementation: {
											type: "propertyTypeId",
											propertyTypeId: "name",
										},
									},
								],
							},
						],
					},
				},
			},
		},
	});

	const byInterface = await call(
		"/ontology/ontology/load/objectTypesForInterfaceTypes",
		{ interfaceTypeRids: [interfaceRid] },
		"PUT",
	);
	const objectRid = `ri.ontology.main.object-type.${objectId}`;
	expect(byInterface.objectTypeRidsByInterfaceTypeRid[interfaceRid]).toEqual([
		objectRid,
	]);
	const byShared = await call(
		"/ontology/ontology/load/objectTypesForSharedPropertyTypes",
		{ sharedPropertyTypeRids: [sharedRid] },
		"PUT",
	);
	expect(byShared.objectTypeRidsBySharedPropertyTypeRid[sharedRid]).toEqual([
		objectRid,
	]);
	const byGroup = await call(
		"/ontology/ontology/load/objectTypesForTypeGroups",
		{ typeGroupRids: [groupRid] },
		"PUT",
	);
	expect(byGroup.objectTypeRidsByTypeGroupRids[groupRid]).toEqual([objectRid]);

	const loaded = await call("/ontology/ontology/bulkLoadEntities", {
		objectTypes: [objectRid],
		interfaceTypes: [interfaceRid],
	});
	const object = loaded.objectTypes[0].objectType;
	expect(object.typeGroups).toEqual([groupRid]);
	expect(object.implementsInterfaces2[0].interfaceTypeRid).toBe(interfaceRid);
	expect(
		Object.values(object.propertyTypes).some(
			(property: any) => property.sharedPropertyTypeRid === sharedRid,
		),
	).toBe(true);
	const iface = loaded.interfaceTypes[0].interfaceType;
	const [property] = Object.values(iface.propertiesV3) as any[];
	expect(property.sharedPropertyBasedPropertyType.sharedPropertyType.rid).toBe(
		sharedRid,
	);
	expect(property.sharedPropertyBasedPropertyType.requireImplementation).toBe(
		true,
	);

	const pages = await call(
		"/ontology/ontology/load/ri.ontology.main.ontology.fossantir/v/loadAllInterfaceTypes",
		{ pageSize: 100 },
		"PUT",
	);
	expect(
		pages.interfaceTypes.some((item: any) => item.interfaceType.rid === interfaceRid),
	).toBe(true);
	const summary = await call(
		"/ontology/ontology/load/ri.ontology.main.ontology.fossantir/summary",
	);
	expect(summary.interfaces.visibleEntities).toBeGreaterThan(0);
	expect(summary.sharedProperties.visibleEntities).toBeGreaterThan(0);
	expect(summary.typeGroups.visibleEntities).toBeGreaterThan(0);

	await call("/ontology/v2/modify", {
		...flat,
		sharedPropertyTypesToUpdate: {
			[sharedRid]: {
				apiName: `sp${suffix}`,
				displayMetadata: { displayName: "Renamed" },
			},
		},
		interfaceTypesToDelete: [interfaceRid],
		typeGroupsToDelete: [groupRid],
	});
	const after = await call("/ontology/ontology/bulkLoadEntities", {
		sharedPropertyTypes: [sharedRid],
		interfaceTypes: [interfaceRid],
		typeGroups: [groupRid],
	});
	expect(after.sharedPropertyTypes[0].sharedPropertyType.displayMetadata.displayName).toBe(
		"Renamed",
	);
	const gone = await call(
		"/ontology/ontology/load/objectTypesForInterfaceTypes",
		{ interfaceTypeRids: [interfaceRid] },
		"PUT",
	);
	expect(gone.objectTypeRidsByInterfaceTypeRid[interfaceRid]).toEqual([]);
});

test("ontology branches isolate changes until merged", async () => {
	const created = await call(`/ontology/branch/ri.ontology.main.ontology.fossantir/createBranch`, {
		displayName: "Feature",
	});
	const rid = created.ontologyBranchRid as string;
	expect(rid).not.toBe(master);
	const loaded = await call(`/ontology/branch/load/${rid}`, {});
	expect(loaded.ontologyBranch.displayName).toBe("Feature");
	expect(loaded.ontologyBranch.branchDetails.type).toBe("nonDefault");
	const baseVersion = loaded.ontologyBranch.latestOntologyVersion;
	const mainVersion = (await call("/ontology/v2/load")).currentOntologyVersion;

	const modified = await call("/ontology/v2/modify", {
		...flat,
		ontologyBranchRid: rid,
		typeGroupsToCreate: {
			[`bg_${suffix}`]: {
				apiName: `bg${suffix}`,
				displayMetadata: { displayName: "Branch group" },
			},
		},
	});
	const groupRid = modified.createdTypeGroups[`bg_${suffix}`];
	expect(modified.ontologyVersion).not.toBe(mainVersion);
	expect((await call("/ontology/v2/load")).currentOntologyVersion).toBe(mainVersion);

	const onMain = await call("/ontology/ontology/bulkLoadEntities", {
		typeGroups: [groupRid],
	});
	expect(onMain.typeGroups).toEqual([]);
	const onBranch = await call("/ontology/ontology/bulkLoadEntities", {
		typeGroups: [groupRid],
		ontologyVersion: modified.ontologyVersion,
	});
	expect(onBranch.typeGroups).toHaveLength(1);

	const reloaded = await call(`/ontology/branch/load/${rid}`, {});
	expect(reloaded.ontologyBranch.latestOntologyVersion).not.toBe(baseVersion);
	expect(
		reloaded.ontologyBranch.branchDetails.nonDefault.branchModificationData
			.affectedTypeGroups[groupRid],
	).toBe("CREATED");

	const conflicts = await call(`/ontology/branch/${rid}/findConflicts`, {});
	expect(conflicts.conflictingEntities).toEqual({});
	const dry = await call(`/ontology/branch/${rid}/merge/dry-run`, {});
	expect(dry.status.type).toBe("success");

	const merged = await call(`/ontology/branch/service-branch/merge/${rid}`, {}, "PUT");
	expect(merged.ontologyBranch.status.type).toBe("merged");
	const afterMerge = await call("/ontology/ontology/bulkLoadEntities", {
		typeGroups: [groupRid],
	});
	expect(afterMerge.typeGroups).toHaveLength(1);
	expect((await call("/ontology/v2/load")).currentOntologyVersion).not.toBe(
		mainVersion,
	);
});

test("branches report conflicts and discard changes", async () => {
	const { ontologyBranchRid: rid } = await call(
		"/ontology/branch/ri.ontology.main.ontology.fossantir/createBranch",
		{ displayName: "Conflict" },
	);
	const id = `cg_${suffix}`;
	const spec = { apiName: `cg${suffix}`, displayMetadata: { displayName: "A" } };
	const onBranch = await call("/ontology/v2/modify", {
		...flat,
		ontologyBranchRid: rid,
		typeGroupsToCreate: { [id]: spec },
	});
	const groupRid = onBranch.createdTypeGroups[id];
	await call("/ontology/v2/modify", {
		...flat,
		typeGroupsToCreate: { [id]: spec },
	});
	const conflicts = await call(`/ontology/branch/${rid}/findConflicts`, {});
	expect(conflicts.conflictingEntities.typeGroup).toEqual([groupRid]);
	const dry = await call(`/ontology/branch/${rid}/merge/dry-run`, {});
	expect(dry.status.type).toBe("failure");
	await call(`/ontology/branch/ri.ontology.main.ontology.fossantir/${rid}/discardChanges`, {});
	const cleared = await call(`/ontology/branch/${rid}/findConflicts`, {});
	expect(cleared.conflictingEntities).toEqual({});
});

test("graphql lists interfaces, shared properties and type groups from the store", async () => {
	const gateway = (await import("../services/graphql-gateway")).default;
	const id = `gl${suffix}`;
	const created = await call("/ontology/v2/modify", {
		...flat,
		sharedPropertyTypesToCreate: {
			[id]: {
				apiName: id,
				displayMetadata: { displayName: "Listed" },
				type: { type: "string", string: {} },
			},
		},
		typeGroupsToCreate: { [id]: { displayMetadata: { displayName: "Listed" } } },
		interfaceTypesToCreate: {
			[id]: { apiName: id, displayMetadata: { displayName: "Listed" } },
		},
	});
	const run = async (name: string, variables: unknown) => {
		const url = new URL("http://localhost/graphql-gateway/api/bulk");
		const response = await gateway.handle({
			url,
			path: url.pathname,
			method: "POST",
			req: new Request(url, { method: "POST" }),
			body: async () => ({ requests: [{ name, variables }] }),
		} as never);
		const text = (await response?.text()) ?? "";
		return JSON.parse(text.trim().replace(/^data:/, "")).data;
	};
	const variables = {
		ontologyRid: "ri.ontology.main.ontology.fossantir",
		pageSize: 100,
	};
	const interfaces = await run("InterfacesListQuery", variables);
	expect(
		interfaces.ontologyInterfaces.values.map((item: any) => item.interface.rid),
	).toContain(created.createdInterfaceTypes[id]);
	expect(interfaces.ontologyInterfaces.totalNumberOfResults).toBeGreaterThan(0);
	const groups = await run("TypeGroupsListQuery", variables);
	expect(JSON.stringify(groups)).toContain(created.createdTypeGroups[id]);
	const shared = await run("SharedPropertyListQuery", variables);
	expect(JSON.stringify(shared)).toContain(created.createdSharedPropertyTypes[id]);
});
