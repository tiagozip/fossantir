import { expect, test } from "bun:test";
import { me } from "../lib/store";
import workshop from "../services/workshop";

const call = async (path: string, method = "POST", payload: unknown = {}) => {
	const url = new URL(`http://localhost/carbon-server/api${path}`);
	const response = await workshop.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${path}`);
	return { status: response.status, data: await response.json() };
};

const fn = "ri.function-registry.main.function.sum-order-amounts";
const branch = "ri.ontology.main.branch.feature";
const onBranch = { type: "rid", rid: branch };

const definition = (version: string) => ({
	widgets: {
		w1: { config: { function: { functionRid: fn, functionVersion: version } } },
	},
	variableDefinitions: {},
	derivedProperties: {},
	layout: { pages: [] },
	configuration: { targetDeviceTypes: [] },
});

const entities = {
	objectTypes: { "ri.ontology.main.object-type.orders": {} },
	linkTypes: [{ linkTypeId: "order-customer" }],
	actionTypes: [],
	functions: [{ functionRid: fn }],
	workshops: [],
	notepads: [],
	quiverDashboards: [],
};

const create = async (name: string, version = "1.0.0") => {
	const created = await call("/modules/v2", "POST", {
		defaultName: name,
		initialization: {
			fromDefinitionV2: {
				definition: definition(version),
				metadata: { title: { type: "static", static: name } },
			},
		},
	});
	return created.data.module.rid as string;
};

const save = (rid: string, payload: Record<string, unknown>) =>
	call(`/modules/v4/${rid}`, "PUT", payload);

test("branch saves stay off main until merged, and merging needs a rebase after main moves", async () => {
	const rid = await create("Branch test");
	expect((await call(`/modules/${rid}/branches`, "GET")).data).toEqual([]);
	const saved = await save(rid, {
		definition: definition("1.1.0"),
		metadata: { title: { type: "static", static: "Branch test" } },
		branch: onBranch,
	});
	expect(saved.data.success.moduleVersion).toBe("0.0.2");
	expect((await call(`/modules/${rid}/branches`, "GET")).data).toEqual([
		branch,
	]);
	const main = await call(`/modules/v2/${rid}/versions-latest`);
	expect(main.data.module.metadata.version).toBe("0.0.1");
	const onB = await call(`/modules/v2/${rid}/versions-latest`, "POST", {
		branch: onBranch,
	});
	expect(onB.data.module.metadata.version).toBe("0.0.2");
	expect(onB.data.module.metadata.branchedModuleMetadata).toEqual({
		branchRid: branch,
		latestRebaseWithMain: "0.0.1",
	});
	const batch = await call("/modules/v2/metadata", "POST", {
		requests: [
			{
				moduleRid: rid,
				moduleVersion: { type: "publishedOrLatestVersion" },
				branch: onBranch,
			},
		],
	});
	expect(batch.data.responses[0].metadata.branchedModuleMetadata.branchRid).toBe(
		branch,
	);
	const ids = await call(`/modules/branch/${branch}/module-rids`, "GET");
	expect(ids.data.moduleRidsWithAccessLevels).toEqual([
		{ moduleRid: rid, accessLevel: ["VIEW", "EDIT"] },
	]);
	expect(
		(await call("/modules/branch/ri.missing/module-rids", "GET")).data,
	).toEqual({ moduleRidsWithAccessLevels: [] });

	await save(rid, {
		definition: definition("1.0.0"),
		metadata: { title: { type: "static", static: "Main moved" } },
	});
	const stale = await call(`/modules/${rid}/merge/${branch}`);
	expect(stale.status).toBe(409);
	const rebased = await call(`/modules/${rid}/rebase/${branch}`, "POST", {
		definition: definition("1.1.0"),
		metadata: { title: { type: "static", static: "Main moved" } },
		versionOnMain: "0.0.2",
	});
	expect(rebased.data.rebasedModuleVersion).toBe("0.0.3");
	const merged = await call(`/modules/${rid}/merge/${branch}`);
	expect(merged.status).toBe(200);
	expect((await call(`/modules/${rid}/branches`, "GET")).data).toEqual([]);
	const latest = await call(`/modules/v2/${rid}/versions-latest`);
	expect(latest.data.module.metadata.version).toBe("0.0.3");
	expect(
		latest.data.module.definition.widgets.w1.config.noChange.config.function
			.functionVersion,
	).toBe("1.1.0");
	const missing = await call(`/modules/${rid}/merge/${branch}`);
	expect(missing.data.errorName).toBe("Workshop:BranchNotFound");
});

test("drafts are kept per branch", async () => {
	const rid = await create("Draft branch test");
	await save(rid, {
		definition: definition("1.0.0"),
		metadata: {},
		branch: onBranch,
	});
	await call(`/module-draft/${rid}/update`, "PUT", {
		definition: definition("1.1.0"),
		metadata: { title: "x" },
		branch: onBranch,
	});
	const main = await call(`/module-draft/${rid}`);
	expect(main.data).toEqual({});
	const draft = await call(`/module-draft/${rid}`, "POST", {
		branch: onBranch,
	});
	expect(draft.data.moduleDraft.savedBy).toBe(me.id);
	await call(`/module-draft/${rid}/clear`, "PUT", { branch: onBranch });
	expect(
		(await call(`/module-draft/${rid}`, "POST", { branch: onBranch })).data,
	).toEqual({});
	const unknown = await call(`/module-draft/${rid}`, "POST", {
		branch: { type: "rid", rid: "ri.other" },
	});
	expect(unknown.status).toBe(404);
});

test("revert copies an old version forward and duplicate creates a new module", async () => {
	const rid = await create("Revert test");
	await save(rid, {
		definition: definition("1.1.0"),
		metadata: { title: { type: "static", static: "Revert test v2" } },
	});
	const reverted = await call(`/modules/v2/revert/${rid}`, "POST", {
		version: "0.0.1",
	});
	expect(reverted.data.module.metadata.version).toBe("0.0.3");
	expect(
		reverted.data.module.definition.widgets.w1.config.noChange.config.function
			.functionVersion,
	).toBe("1.0.0");
	const history = await call(`/modules/v2/${rid}/metadata`);
	expect(history.data.results.map((m: { version: string }) => m.version)).toEqual(
		["0.0.3", "0.0.2", "0.0.1"],
	);
	const bad = await call(`/modules/v2/revert/${rid}`, "POST", {
		version: "9.9.9",
	});
	expect(bad.data.errorName).toBe("Workshop:ModuleVersionDoesNotExist");

	const copy = await call(`/modules/v2/duplicate/${rid}`, "POST", {
		version: "0.0.2",
		destinationFolderRid: "ri.compass.main.folder.dest",
	});
	expect(copy.data.module.rid).not.toBe(rid);
	expect(
		copy.data.module.definition.widgets.w1.config.noChange.config.function
			.functionVersion,
	).toBe("1.1.0");
	const copied = await call(`/modules/v2/${copy.data.module.rid}/versions-latest`);
	expect(copied.status).toBe(200);
	expect(
		(await call(`/modules/v2/duplicate/ri.workshop.main.module.nope`)).status,
	).toBe(404);
});

test("bulk publish reports one status per module", async () => {
	const rid = await create("Publish test");
	const response = await call("/modules/bulk-publish", "POST", {
		modulePublishStrategies: {
			[rid]: { type: "targetVersion", targetVersion: "0.0.1" },
			"ri.workshop.main.module.nope": {
				type: "targetVersion",
				targetVersion: "0.0.1",
			},
		},
	});
	expect(response.data.modulePublishResponse).toEqual({
		[rid]: "MODULE_SUCCESSFULLY_PUBLISHED",
		"ri.workshop.main.module.nope": "MODULE_NOT_FOUND",
	});
	const again = await call("/modules/bulk-publish", "POST", {
		modulePublishStrategies: {
			[rid]: { type: "targetVersion", targetVersion: "0.0.1" },
		},
	});
	expect(again.data.modulePublishResponse[rid]).toBe(
		"UNCHANGED_SAME_MODULE_VERSION_PUBLISHED",
	);
	const wrong = await call("/modules/bulk-publish", "POST", {
		modulePublishStrategies: {
			[rid]: { type: "targetVersion", targetVersion: "7.7.7" },
		},
	});
	expect(wrong.data.modulePublishResponse[rid]).toBe("MODULE_VERSION_NOT_FOUND");
	const deployed = await call("/modules/branch/deployed-modules");
	expect(deployed.data.modules).toContainEqual({
		moduleRid: rid,
		version: "0.0.1",
	});
	await call(`/modules/${rid}/remove-publishing`);
	const after = await call("/modules/branch/deployed-modules");
	expect(
		after.data.modules.some((m: { moduleRid: string }) => m.moduleRid === rid),
	).toBe(false);
});

test("bulk update previews and applies function version strategies", async () => {
	const rid = await create("Bulk test", "1.0.0");
	const request = {
		moduleRids: [rid, "ri.workshop.main.module.nope"],
		allowPartialUpdates: true,
		functionUpdateStrategies: { [fn]: { type: "latestVersion" } },
	};
	const preview = await call("/modules/bulk-update-preview", "POST", request);
	expect(preview.data.moduleEntities[rid].type).toBe("success");
	expect(preview.data.moduleEntities["ri.workshop.main.module.nope"]).toEqual({
		type: "failure",
		failure: "MODULE_NOT_FOUND",
	});
	expect(preview.data.bulkFunctionUpdateMap[fn].versionUpdateResponseMap).toEqual({
		"1.0.0": "SUCCESS_UPDATED",
	});
	const untouched = await call(`/modules/v2/${rid}/versions-latest`);
	expect(untouched.data.module.metadata.version).toBe("0.0.1");

	const applied = await call("/modules/bulk-update", "POST", request);
	expect(applied.data.moduleEntities[rid]).toEqual({
		type: "success",
		success: { moduleVersion: "0.0.2" },
	});
	const latest = await call(`/modules/v2/${rid}/versions-latest`);
	expect(
		latest.data.module.definition.widgets.w1.config.noChange.config.function
			.functionVersion,
	).toBe("1.1.0");
	const again = await call("/modules/bulk-update", "POST", request);
	expect(again.data.bulkFunctionUpdateMap[fn].versionUpdateResponseMap).toEqual({
		"1.1.0": "UNCHANGED_SAME_FUNCTION_VERSION",
	});

	const target = await call("/modules/bulk-update", "POST", {
		...request,
		functionUpdateStrategies: {
			[fn]: { type: "targetVersion", targetVersion: "0.0.0" },
		},
		allowPartialUpdates: false,
	});
	expect(
		target.data.bulkFunctionUpdateMap[fn].versionUpdateResponseMap["1.1.0"],
	).toBe("FAILED_TARGET_FUNCTION_VERSION_NOT_FOUND");
	expect(target.data.moduleEntities[rid].type).toBe("success");
});

test("kiosk sessions list scopes, refresh and revoke", async () => {
	const rid = await create("Kiosk test");
	await call(`/modules/${rid}/ontologyEntities/0.0.1`, "POST", {
		ontologyEntitiesUsed: entities,
	});
	await call(`/modules/${rid}/versions/0.0.1/publish`);
	const scopes = await call(`/modules/${rid}/scopes/0.0.1`, "GET");
	expect(scopes.data.kioskModeScopes.objectTypeScopes).toEqual([
		{ objectTypeId: "orders" },
	]);
	expect(scopes.data.kioskModeScopes.linkTypeScopes).toEqual([
		{ linkTypeId: "order-customer" },
	]);
	expect(scopes.data.kioskModeScopes.functionScopes).toEqual([
		{ functionRid: fn },
	]);
	expect(
		(await call(`/modules/${rid}/scopes/9.9.9`, "GET")).status,
	).toBe(404);

	const grant = await call(`/modules/${rid}/session-grant/0.0.1`, "POST", {
		sessionName: "wall display",
	});
	const { kioskModeSessionId, sessionGrantId } = grant.data;
	expect(sessionGrantId).toBeString();
	const refresh = () =>
		call(`/modules/${rid}/refresh-session/${kioskModeSessionId}`);
	expect((await refresh()).data).toEqual({
		kioskRefreshResult: "SUCCESS_VALID_AND_REFRESHED",
	});
	const stored = await call(
		`/modules/${rid}/store-token/${kioskModeSessionId}`,
		"POST",
		{},
	);
	expect(stored.status).toBe(200);
	await call(`/modules/revoke-session/${kioskModeSessionId}`);
	expect((await refresh()).data).toEqual({
		kioskRefreshResult: "FAILED_SESSION_NO_LONGER_ACTIVE",
	});
	const unknown = await call(`/modules/${rid}/refresh-session/nope`);
	expect(unknown.data.kioskRefreshResult).toBe("FAILED_MODULE_NOT_ALLOWED");
	expect(
		(await call("/modules/ri.workshop.main.module.nope/refresh-session/x")).data
			.kioskRefreshResult,
	).toBe("FAILED_MODULE_DELETED");
});

test("editors list the caller and are keyed per branch", async () => {
	const rid = await create("Editors test");
	await save(rid, {
		definition: definition("1.0.0"),
		metadata: {},
		branch: onBranch,
	});
	const result = await call(`/modules/editors/${rid}`, "POST", {
		branch: onBranch,
	});
	expect(result.data.latestModuleVersion).toBe("0.0.2");
	expect(result.data.userIds).toEqual([me.id]);
	expect(result.data.userIdsOnBranch[branch]).toEqual([me.id]);
	const main = await call(`/modules/editors/${rid}`, "POST", {});
	expect(main.data.userIds).toEqual([me.id]);
	expect(main.data.userIdsOnBranch[branch]).toEqual([me.id]);
});
