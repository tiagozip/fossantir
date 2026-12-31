import { beforeAll, beforeEach, expect, test } from "bun:test";
import { state } from "../lib/compass-state";
import { LEGACY_USER_ID, userContext } from "../lib/current-user";
import { linkTypeDefs, objectTypeDefs, principals } from "../lib/store";
import { dispatch, loadServices } from "../router";

const prefix = "/ontology-metadata/api";
const objectRid = "ri.ontology.main.object-type.permission-test";
const linkRid = `ri.ontology.main.link-type.${crypto.randomUUID()}`;
const actionRid = "ri.ontology.main.action-type.permission-test";
const interfaceRid = "ri.ontology.main.interface-type.permission-test";
const sharedRid = "ri.ontology.main.shared-property-type.permission-test";
const ruleRid = "ri.ontology.main.rule-set.permission-test";
const workflowRid = "ri.ontology.main.workflow.permission-test";
const ontologyRid = "ri.ontology.main.ontology.permission-test";
const typeGroupRid = "ri.ontology.main.type-group.permission-test";
const editorId = "00000000-0000-0000-0000-000000000091";

beforeAll(async () => {
	await loadServices();
	if (!principals.some((principal) => principal.id === editorId))
		principals.push({
			id: editorId,
			type: "user",
			username: "editor-test",
			displayName: "Editor",
			email: "editor@example.com",
		});
});
beforeEach(() => {
	for (const rid of [
		objectRid,
		linkRid,
		actionRid,
		interfaceRid,
		sharedRid,
		ruleRid,
		workflowRid,
		ontologyRid,
		typeGroupRid,
		"ri.ontology.main.package.permission-test",
	])
		delete state.roleGrants[rid];
});

const call = async (
	method: string,
	path: string,
	value?: unknown,
	userId = LEGACY_USER_ID,
) =>
	userContext.run(
		{
			id: userId,
			username: userId,
			displayName: userId,
			email: `${userId}@example.com`,
			isAdmin: userId === LEGACY_USER_ID,
		},
		async () => {
			const url = new URL(`http://localhost${prefix}${path}`);
			const response = await dispatch(
				new Request(url, {
					method,
					headers: { "content-type": "application/json" },
					body: value === undefined ? undefined : JSON.stringify(value),
				}),
				url,
				url.pathname,
			);
			if (!response) throw new Error(`unhandled ${method} ${path}`);
			return { status: response.status, data: await response.json() };
		},
	);

const entity = (type: string, rid: string) => ({ type, [type]: rid });
const addEditor = (rid = objectRid) =>
	call("POST", "/permissions/updateEntityRoles", {
		entity: entity("objectType", rid),
		grantPatches: [
			{
				patchOperation: "ADD",
				roleGrant: {
					role: "compass:edit",
					principal: { type: "user", user: editorId },
				},
			},
		],
	});

test("single and bulk permission reads derive capabilities from persisted grants", async () => {
	expect(
		(await call("GET", "/permissions/ontologyCreate")).data.canCreateOntology,
	).toBe(true);
	await addEditor();
	const editor = await call(
		"GET",
		`/permissions/objectType/${objectRid}`,
		undefined,
		editorId,
	);
	expect(editor.data).toMatchObject({
		canView: true,
		canEdit: true,
		canUpdateRoles: false,
	});
	const stranger = await call(
		"GET",
		`/permissions/objectType/${objectRid}`,
		undefined,
		"00000000-0000-0000-0000-000000000092",
	);
	expect(stranger.data.canView).toBe(false);
	const users = await call("PUT", "/permissions/objectTypes/users", {
		objectTypeRids: [objectRid],
		userIds: [editorId],
	});
	expect(users.data.objectTypePermissions[objectRid][editorId].canEdit).toBe(
		true,
	);
	const ontology = await call("PUT", "/permissions/ontologies", {
		ontologies: [{ rid: ontologyRid }],
	});
	expect(ontology.data.ontologyPermissions[ontologyRid].canUpdateOntology).toBe(
		true,
	);
});

test("bulk role mutation is atomic, supports dry runs, removal and editor discovery", async () => {
	const body = {
		entitiesAndGrantPatches: [objectRid, linkRid, actionRid].map(
			(rid, index) => ({
				entity: entity(
					index === 0 ? "objectType" : index === 1 ? "linkType" : "actionType",
					rid,
				),
				grantPatches: [
					{
						patchOperation: "ADD",
						roleGrant: {
							role: "compass:edit",
							principal: { type: "user", user: editorId },
						},
					},
				],
			}),
		),
	};
	expect((await call("POST", "/permissions/bulkUpdateEntityRoles", { ...body, dryRun: true })).status).toBe(200);
	expect(state.roleGrants[objectRid]).toBeUndefined();
	const invalid = { entitiesAndGrantPatches: [body.entitiesAndGrantPatches[0], { entity: entity("linkType", linkRid), grantPatches: [{ patchOperation: "BAD", roleGrant: { role: "compass:edit", principal: { type: "user", user: editorId } } }] }] };
	expect((await call("POST", "/permissions/bulkUpdateEntityRoles", invalid)).status).toBe(400);
	expect(state.roleGrants[objectRid]).toBeUndefined();
	for (const grantPatches of [[null], [{ ...body.entitiesAndGrantPatches[0].grantPatches[0], roleGrant: {role: {}, principal: { type: "user", user: editorId }} }]]) {
		const malformed = { entitiesAndGrantPatches: [body.entitiesAndGrantPatches[0], { entity: entity("actionType", actionRid), grantPatches }] };
		expect((await call("POST", "/permissions/bulkUpdateEntityRoles", malformed)).status).toBe(400);
		expect(state.roleGrants[objectRid]).toBeUndefined();
	}
	expect(
		(await call("POST", "/permissions/bulkUpdateEntityRoles", body)).status,
	).toBe(200);
	const denied = await call("POST", "/permissions/updateEntityRoles", { entity: entity("objectType", objectRid), grantPatches: [] }, editorId);
	expect(denied.status).toBe(403);
	const editors = await call("POST", "/permissions/getEditorsForObjectType", {
		objectTypeRid: objectRid,
	});
	expect(editors.data.editors).toContain(editorId);
	const suggested = await call(
		"GET",
		`/permissions/suggestRoles/objectType/${objectRid}`,
	);
	expect(suggested.data.editors).toContain(editorId);
	await call("POST", "/permissions/updateEntityRoles", {
		entity: entity("objectType", objectRid),
		grantPatches: [
			{
				patchOperation: "REMOVE",
				roleGrant: {
					role: "compass:edit",
					principal: { type: "user", user: editorId },
				},
			},
		],
	});
	expect(
		(
			await call("POST", "/permissions/getEditorsForObjectType", {
				objectTypeRid: objectRid,
			})
		).data.editors,
	).toEqual([]);
});

test("all entity permission kinds and role suggestions are computed per input", async () => {
	for (const rid of [actionRid, linkRid, interfaceRid, sharedRid, ruleRid, workflowRid, ontologyRid, typeGroupRid]) {
		state.roleGrants[rid] = [{ role: "compass:edit", principal: { type: "USER", id: editorId } }];
	}
	for (const path of [
		`/permissions/actionType/${actionRid}`,
		`/permissions/linkType/${linkRid}`,
		`/permissions/interfaceType/${interfaceRid}`,
		`/permissions/sharedPropertyType/${sharedRid}`,
		`/permissions/ruleSet/${ruleRid}`,
		`/permissions/workflow/${workflowRid}`,
		`/permissions/ontology/${ontologyRid}`,
	]) {
		const result = await call("GET", path, undefined, editorId);
		expect(result.data).toMatchObject({ canView: true, canEdit: true, canUpdateRoles: false });
	}
	for (const [path, key, rid] of [
		["/permissions/interfaceTypes", "interfaceTypeRids", interfaceRid],
		["/permissions/sharedPropertyTypes", "sharedPropertyTypeRids", sharedRid],
		["/permissions/typeGroups", "typeGroupRids", typeGroupRid],
		["/permissions/linkTypes/users", "linkTypeRids", linkRid],
		["/permissions/actionTypes/users", "actionTypeRids", actionRid],
	] as const) {
		const result = await call("PUT", path, {
			[key]: [rid],
			...(path.endsWith("users") ? { userIds: [editorId] } : {}),
		}, editorId);
		const field = `${key.slice(0, -4)}Permissions`;
		const permission = path.endsWith("users") ? result.data[field][rid][editorId] : result.data[field][rid];
		expect(permission).toMatchObject({ canView: true, canEdit: true, canUpdateRoles: false });
	}
	const source = {
		id: "permission-source",
		rid: "ri.ontology.main.object-type.permission-source",
		datasetRid: "ri.foundry.main.dataset.permission-source",
		primaryKey: "id",
		titleProperty: "id",
		displayName: "Permission source",
		pluralDisplayName: "Permission sources",
		properties: [],
	};
	objectTypeDefs.push(source);
	linkTypeDefs.push({
		id: "permission-link",
		rid: linkRid,
		fromObjectType: source.id,
		toObjectType: source.id,
		fromKey: "id",
		toKey: "id",
		cardinality: "one-to-many",
		metadata: {},
	});
	state.roleGrants[source.datasetRid] = [
		{ role: "compass:edit", principal: { type: "USER", id: editorId } },
	];
	await addEditor(linkRid);
	await addEditor(actionRid);
	const datasource = await call(
		"GET",
		`/permissions/suggestRoles/objectType/${source.rid}/datasource`,
	);
	expect(datasource.data.editors).toContain(editorId);
	for (const path of [
		`/permissions/suggestRoles/linkType/${linkRid}`,
		`/permissions/suggestRoles/actionType/${actionRid}`,
	])
		expect((await call("GET", path)).data.editors).toContain(editorId);
	const linkDatasource = await call(
		"GET",
		`/permissions/suggestRoles/linkType/${linkRid}/datasource`,
	);
	expect(linkDatasource.data.editors).toContain(editorId);
});

test("per-user permission batches preserve each entity and principal independently", async () => {
	const viewerId = "00000000-0000-0000-0000-000000000092";
	for (const [path, kind, rid] of [
		["/permissions/objectTypes/users", "objectType", objectRid],
		["/permissions/linkTypes/users", "linkType", linkRid],
		["/permissions/actionTypes/users", "actionType", actionRid],
	] as const) {
		const ungrantedRid = `${rid}-ungranted`;
		expect((await call("POST", "/permissions/updateEntityRoles", {
			entity: entity(kind, ungrantedRid),
			grantPatches: [],
		})).status).toBe(200);
		expect((await call("POST", "/permissions/updateEntityRoles", {
			entity: entity(kind, rid),
			grantPatches: [{
				patchOperation: "ADD",
				roleGrant: {
					role: "compass:edit",
					principal: { type: "user", user: editorId },
				},
			}],
		})).status).toBe(200);
		const result = await call("PUT", path, {
			[`${kind}Rids`]: [rid, ungrantedRid],
			userIds: [viewerId, editorId],
		});
		expect(result.status).toBe(200);
		const rows = result.data[`${kind}Permissions`];
		expect(Object.keys(rows).sort()).toEqual([rid, ungrantedRid].sort());
		expect(rows[rid][editorId]).toMatchObject({ canView: true, canEdit: true });
		expect(rows[rid][viewerId]).toMatchObject({ canView: false, canEdit: false });
		expect(rows[ungrantedRid][editorId]).toMatchObject({ canView: false, canEdit: false });
	}
});

test("malformed bulk selectors are rejected before looking up permissions", async () => {
	for (const [path, value] of [
		["/permissions/ontologies", { ontologies: {} }],
		["/permissions/ontologies", { ontologies: [null] }],
		["/permissions/interfaceTypes", { interfaceTypeRids: [null] }],
		["/permissions/objectTypes/users", { objectTypeRids: [objectRid], userIds: [null] }],
	] as const) {
		expect((await call("PUT", path, value)).status).toBe(400);
	}
});

test("bulk type permissions reflect role writes and isolate requested types", async () => {
	for (const [path, kind, rid] of [
		["/permissions/objectTypes", "objectType", objectRid],
		["/permissions/linkTypes", "linkType", linkRid],
		["/permissions/actionTypes", "actionType", actionRid],
	] as const) {
		state.roleGrants[rid] = [];
		const request = { [`${kind}Rids`]: [rid] };
		const field = `${kind}Permissions`;
		const before = await call("PUT", path, request, editorId);
		expect(before.status).toBe(200);
		expect(before.data[field][rid].canEdit).toBe(false);
		const write = await call("POST", "/permissions/updateEntityRoles", {
			entity: entity(kind, rid),
			grantPatches: [{
				patchOperation: "ADD",
				roleGrant: {
					role: "compass:edit",
					principal: { type: "user", user: editorId },
				},
			}],
		});
		expect(write.status).toBe(200);
		const after = await call("PUT", path, request, editorId);
		expect(after.status).toBe(200);
		expect(Object.keys(after.data[field])).toEqual([rid]);
		expect(after.data[field][rid]).toMatchObject({
			canView: true,
			canEdit: true,
			canUpdateRoles: false,
		});
		expect((await call("PUT", path, { [`${kind}Rids`]: [] }, editorId)).data[field]).toEqual({});
	}
});

test("editor discovery follows project grants until explicit entity roles are applied", async () => {
	const projectRid = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const entityRid = `ri.ontology.main.object-type.${crypto.randomUUID()}`;
	const editorGrant = {
		patchOperation: "ADD",
		roleGrant: { role: "compass:edit", principal: { type: "user", user: editorId } },
	};
	expect((await call("POST", "/permissions/updateEntityRoles", {
		entity: entity("rid", projectRid), grantPatches: [editorGrant],
	})).status).toBe(200);
	expect((await call("POST", "/permissions/moveOntologyEntities", {
		projectRid, entities: [entityRid],
	})).data.movedEntityRids).toEqual([entityRid]);
	const editors = () => call("POST", "/permissions/getEditorsForObjectType", { objectTypeRid: entityRid });
	expect((await editors()).data.editors).toEqual([editorId]);
	expect((await call("GET", `/permissions/suggestRoles/objectType/${entityRid}`)).data.editors).toEqual([editorId]);
	expect((await call("GET", `/permissions/objectType/${entityRid}`, undefined, editorId)).data.canEdit).toBe(true);
	expect((await call("POST", "/permissions/updateEntityRoles", {
		entity: entity("objectType", entityRid), grantPatches: [],
	})).status).toBe(200);
	expect((await editors()).data.editors).toEqual([]);
	expect((await call("GET", `/permissions/objectType/${entityRid}`, undefined, editorId)).data.canEdit).toBe(false);
});

test("migration authorizes the same entities that it moves", async () => {
	const projectRid = `ri.compass.main.project.${crypto.randomUUID()}`;
	state.roleGrants[projectRid] = [{ role: "compass:manage", principal: { type: "USER", id: editorId } }];
	state.roleGrants[linkRid] = [];
	const moved = await call("PUT", "/permissions/migrateEntitiesToProjects", {
		entitiesToMoveV2: { [projectRid]: [linkRid] },
	}, editorId);
	expect(moved.status).toBe(403);
	const status = await call("PUT", "/permissions/entityProjectsMigrationStatus", { entities: [linkRid] });
	expect(status.data.migrationStatus[linkRid]).toEqual({ status: "NOT_MIGRATED" });
});

test("concurrent entity additions retain both package members", async () => {
	const packageRid = `ri.ontology.main.package.${crypto.randomUUID()}`;
	const entityRids = Array.from({ length: 2 }, () => `ri.ontology.main.object-type.${crypto.randomUUID()}`);
	const path = `/permissions/packages/${packageRid}`;
	const additions = await Promise.all(entityRids.map((rid) => call("PUT", path, { entitiesToAdd: [rid] })));
	expect(additions.map((result) => result.status)).toEqual([200, 200]);
	expect((await call("PUT", path, { entitiesToAdd: [] })).data.entityRids.sort()).toEqual(entityRids.sort());
});

test("project migration, packages, reverts and moves persist entity locations", async () => {
	const projectRid = "ri.compass.main.folder.proj-demo";
	const migrated = await call("PUT", "/permissions/migrateEntitiesToProjects", {
		entitiesToMoveV2: {
			[projectRid]: [{ type: "objectTypeRid", objectTypeRid: objectRid }],
		},
	});
	expect(migrated.data.migrationResults[projectRid]).toEqual({
		type: "success",
		success: { entityRids: [objectRid] },
	});
	const status = await call(
		"PUT",
		"/permissions/entityProjectsMigrationStatus",
		{
			entities: [
				{ type: "objectTypeRid", objectTypeRid: objectRid },
				{ type: "linkTypeRid", linkTypeRid: linkRid },
			],
		},
	);
	expect(status.data.migrationStatus[objectRid]).toEqual({
		status: "MIGRATED",
		projectRid,
	});
	expect(status.data.migrationStatus[linkRid]).toEqual({
		status: "NOT_MIGRATED",
	});
	const moved = await call("POST", "/permissions/moveOntologyEntities", {
		projectRid,
		entities: [{ type: "linkTypeRid", linkTypeRid: linkRid }],
	});
	expect(moved.data.movedEntityRids).toEqual([linkRid]);
	expect(
		(await call("GET", `/permissions/linkType/${linkRid}`)).data.permissionModel
			.type,
	).toBe("publicProject");

	const packageRid = "ri.ontology.main.package.permission-test";
	const added = await call("PUT", `/permissions/packages/${packageRid}`, {
		entitiesToAdd: [
			{ type: "objectTypeRid", objectTypeRid: objectRid },
			{ type: "actionTypeRid", actionTypeRid: actionRid },
		],
	});
	expect(added.data.entityRids).toEqual([objectRid, actionRid]);
	const removed = await call("PUT", `/permissions/packages/${packageRid}`, {
		entitiesToRemove: [{ type: "actionTypeRid", actionTypeRid: actionRid }],
	});
	expect(removed.data.entityRids).toEqual([objectRid]);
	await call("PUT", `/permissions/packages/${packageRid}/roles`, {
		grantPatches: [
			{
				patchOperation: "ADD",
				roleGrant: {
					role: "compass:edit",
					principal: { type: "user", user: editorId },
				},
			},
		],
	});
	expect(state.roleGrants[objectRid]).toEqual([
		{ role: "compass:edit", principal: { type: "USER", id: editorId } },
	]);
	expect(state.roleGrants[actionRid]).toBeUndefined();

	const reverted = await call(
		"POST",
		"/permissions/revertPublicProjectEntity",
		{ entity: { type: "linkTypeRid", linkTypeRid: linkRid } },
	);
	expect(reverted.data.revertedEntityRids).toEqual([linkRid]);
	expect((await call("POST", "/permissions/revertPublicProjectEntity", { entity: entity("linkTypeRid", linkRid) })).data.revertedEntityRids).toEqual([]);
	expect(
		(await call("GET", `/permissions/linkType/${linkRid}`)).data.permissionModel
			.type,
	).toBe("roles");
	const bulk = await call(
		"POST",
		"/permissions/bulkRevertPublicProjectEntities",
		{
			entities: [
				{ type: "objectTypeRid", objectTypeRid: objectRid },
				{ type: "workflowRid", workflowRid },
			],
		},
	);
	expect(bulk.data.revertedEntityRids).toEqual([objectRid]);
	expect(
		(await call("PUT", "/permissions/migrateEntitiesToProjects", {})).status,
	).toBe(400);
});

test("grants sent by the share dialog apply the ontology roles they name", async () => {
	const rid = `ri.ontology.main.object-type.${crypto.randomUUID()}`;
	const [viewer, editor, owner, discoverer, outsider] = Array.from({ length: 5 }, () => crypto.randomUUID());
	const added = [viewer, editor, owner, discoverer, outsider];
	for (const id of added)
		principals.push({ id, type: "user", username: id, displayName: id, email: `${id}@example.com` });
	const patch = (role: string, id: string, patchOperation = "ADD") => ({
		patchOperation,
		roleGrant: { role, principal: { type: "user", user: { user: id } } },
	});
	const update = (grantPatches: unknown[], userId?: string) =>
		call("POST", "/permissions/updateEntityRoles", { entity: entity("objectType", rid), grantPatches }, userId);
	expect((await update([
		patch("ontology:view", viewer),
		patch("ontology:edit", editor),
		patch("ontology:manage", owner),
		patch("ontology:discover", discoverer),
	])).status).toBe(200);
	const read = async (id: string) => (await call("GET", `/permissions/objectType/${rid}`, undefined, id)).data;
	expect(await read(viewer)).toMatchObject({ canView: true, canEdit: false, canUpdateRoles: false });
	expect(await read(editor)).toMatchObject({ canView: true, canEdit: true, canUpdateRoles: false });
	expect(await read(owner)).toMatchObject({ canView: true, canEdit: true, canUpdateRoles: true });
	expect(await read(discoverer)).toMatchObject({ canView: false, canEdit: false, canUpdateRoles: false });
	expect((await read(viewer)).permissionModel.roles.grants).toContainEqual({
		role: "ontology:edit",
		principal: { type: "user", user: { user: editor } },
	});
	expect((await read(outsider)).permissionModel.roles.grants).toEqual([]);
	expect((await update([patch("ontology:manage", editor)], editor)).status).toBe(403);
	expect((await update([
		patch("ontology:view", viewer, "REMOVE"),
		{ patchOperation: "ADD", roleGrant: { role: "ontology:edit", principal: { type: "everyone", everyone: {} } } },
		{ patchOperation: "ADD", roleGrant: { role: "ontology:edit", principal: { type: "group", group: { group: "analysts" } } } },
	], owner)).status).toBe(200);
	const suggested = await call("GET", `/permissions/suggestRoles/objectType/${rid}`);
	expect(suggested.data).toEqual({ editors: [editor, "analysts"], owners: [owner] });
	principals.splice(0, principals.length, ...principals.filter((item) => !added.includes(item.id)));
	delete state.roleGrants[rid];
});

test("unrestricted ontology roles keep their view, edit and manage rights", async () => {
	const rid = `ri.ontology.main.object-type.${crypto.randomUUID()}`;
	const [manager, editor] = [crypto.randomUUID(), crypto.randomUUID()];
	state.roleGrants[rid] = [
		{ role: "ontology:unrestricted", principal: { type: "USER", id: manager } },
		{ role: "ontology:unrestricted-edit", principal: { type: "USER", id: editor } },
	];
	for (const id of [manager, editor])
		principals.push({ id, type: "user", username: id, displayName: id, email: `${id}@example.com` });
	const read = async (id: string) => (await call("GET", `/permissions/objectType/${rid}`, undefined, id)).data;
	expect(await read(manager)).toMatchObject({ canView: true, canEdit: true, canUpdateRoles: true });
	expect(await read(editor)).toMatchObject({ canView: true, canEdit: true, canUpdateRoles: false });
	principals.splice(0, principals.length, ...principals.filter(({ id }) => ![manager, editor].includes(id)));
	delete state.roleGrants[rid];
});

test("grant holders and migration status stay hidden from users who cannot view the type", async () => {
	const rid = `ri.ontology.main.object-type.${crypto.randomUUID()}`;
	const outsider = "00000000-0000-0000-0000-000000000092";
	await addEditor(rid);
	expect((await call("GET", `/permissions/suggestRoles/objectType/${rid}`, undefined, outsider)).status).toBe(403);
	expect((await call("POST", "/permissions/getEditorsForObjectType", { objectTypeRid: rid }, outsider)).status).toBe(403);
	const status = (userId?: string) =>
		call("PUT", "/permissions/entityProjectsMigrationStatus", { entities: [{ type: "objectTypeRid", objectTypeRid: rid }] }, userId);
	expect((await status(outsider)).data.migrationStatus).toEqual({});
	expect((await status(editorId)).data.migrationStatus).toEqual({ [rid]: { status: "NOT_MIGRATED" } });
	delete state.roleGrants[rid];
});
