import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

type Json = Record<string, any>;

const send = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost/eddie/api${path}`);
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
	return response;
};

const call = async (method: string, path: string, value?: unknown) => {
	const response = await send(method, path, value);
	expect(response.status).toBe(200);
	return response.json() as Promise<any>;
};

const persisted = async (rid: string) => {
	const state = await kvGet<Json>("eddie", "pipeline-state");
	const list = Array.isArray(state?.pipelines) ? state.pipelines : Object.values(state?.pipelines ?? {});
	return (list as Json[]).find((item) => item.rid === rid || item[0] === rid);
};

const createPipeline = async (name: string) => {
	const created = await call("POST", "/pipelines-v2/create-with-initial-display", {
		createRequest: { name, parentFolder: "project" },
	});
	return {
		rid: created.pipeline.rid as string,
		main: created.initialSandbox.id as string,
		root: created.initialVersion.id as string,
	};
};

const branchOff = async (rid: string, name: string, globalBranchRid?: string) => {
	const created = await call("POST", `/pipelines-v2/${rid}/sandboxes/create-v3`, {
		name,
		...(globalBranchRid ? { sandboxBranchConfig: { type: "existingGlobalBranch", existingGlobalBranch: { globalBranchRid } } } : {}),
	});
	return created.sandbox.id as string;
};

test("enrollment settings write is read back and drives feature flags", async () => {
	const enrollmentRid = `ri.multipass..enrollment.${crypto.randomUUID()}`;
	const lightweight = { type: "lightweightBackendEnabled", lightweightBackendEnabled: { type: "all", all: {} } };
	const { currentVersion } = await call("GET", `/pipelines-v2/get/${enrollmentRid}/enrollment-settings`);
	const update = {
		currentVersion,
		newSettings: { pipelineSettings: { protectionsForPublishedSandboxes: { allowDirectPush: false } }, userSettings: { previewDisabledByDefault: true } },
		newFeatureFlags: { featureFlags: [lightweight] },
	};
	await call("POST", `/pipelines-v2/${enrollmentRid}/enrollment-settings`, update);
	const read = await call("GET", `/pipelines-v2/get/${enrollmentRid}/enrollment-settings`);
	expect(read.newSettings).toEqual(update.newSettings);
	expect(read.newFeatureFlags).toEqual(update.newFeatureFlags);
	expect(read.currentVersion).not.toBe(currentVersion);
	expect((await send("POST", `/pipelines-v2/${enrollmentRid}/enrollment-settings`, update)).status).toBe(409);
	expect(await call("GET", `/pipelines-v2/get/${enrollmentRid}/enrollment-feature-flags`)).toEqual({ featureFlags: [lightweight] });
	const other = await call("GET", `/pipelines-v2/get/${crypto.randomUUID()}/enrollment-settings`);
	expect(other.newSettings.pipelineSettings.protectionsForPublishedSandboxes.allowDirectPush).toBe(true);
	expect(other.newFeatureFlags.featureFlags).toEqual([]);
});

test("state metadata tracks the branch head and changes after a push", async () => {
	const { rid, main, root } = await createPipeline("state metadata");
	const before = await call("GET", `/pipelines-v2/${rid}/master/Spark/state/metadata`);
	expect(before.version).toBe(root);
	expect(before.backendType).toBe("Spark");
	const pushed = await call("POST", `/pipelines-v2/${rid}/sandboxes/${main}/push`, {
		snapshot: { targets: [{ id: "t1" }] },
		message: "first",
	});
	const after = await call("GET", `/pipelines-v2/${rid}/${main}/Flink/state/metadata`);
	expect(after.version).toBe(pushed.newVersionId);
	expect(after.backendType).toBe("Flink");
	const feature = await branchOff(rid, "Feature Branch");
	const featurePush = await call("POST", `/pipelines-v2/${rid}/sandboxes/${feature}/push`, {
		snapshot: { targets: [{ id: "feature" }] },
		message: "feature changes",
	});
	const backingBranch = await call("GET", `/pipelines-v2/${rid}/feature-branch/Spark/state/metadata`);
	expect(backingBranch.version).toBe(featurePush.newVersionId);
	expect((await call("GET", `/pipelines-v2/${rid}/master/Spark/state/metadata`)).version).toBe(pushed.newVersionId);
	expect((await send("GET", `/pipelines-v2/${rid}/no-such-branch/Spark/state/metadata`)).status).toBe(404);
});

test("removing a foundry branch detaches only the matching sandbox", async () => {
	const { rid } = await createPipeline("branch removal");
	const branchRid = `ri.branch..branch.${crypto.randomUUID()}`;
	const sandboxId = await branchOff(rid, "on branch", branchRid);
	const found = await call("PUT", "/pipelines-v2/get-sandbox-with-snapshot-for-global-branch", {
		pipelineRid: rid,
		globalBranchRid: branchRid,
	});
	expect(found.sandbox.id).toBe(sandboxId);
	await call("PUT", `/pipelines-v2/${rid}/branch/${branchRid}/remove`);
	const all = await call("GET", `/pipelines-v2/${rid}/sandboxes/get/all`);
	expect(all.sandboxes.find((s: Json) => s.id === sandboxId).globalBranchRid).toBeNull();
	expect((await send("PUT", `/pipelines-v2/${rid}/branch/${branchRid}/remove`)).status).toBe(404);
});

test("schedules are validated by the scheduler, created per sandbox and listed back", async () => {
	const { rid, main } = await createPipeline("schedules");
	const feature = await branchOff(rid, "feature");
	const request = {
		name: "nightly",
		trigger: { type: "never" },
		action: {
			type: "runBuild",
			runBuild: { branch: "master", jobSpecSelections: [{ type: "single", single: { datasetRid: "ri.foundry.main.dataset.orders" } }] },
		},
	};
	expect(await call("PUT", `/pipelines-v2/${rid}/can-create-schedule`, request)).toBe(true);
	expect(await call("PUT", `/pipelines-v2/${rid}/can-create-schedule/${feature}`, request)).toBe(true);
	expect(await call("PUT", `/pipelines-v2/${rid}/can-create-schedule`, { ...request, action: { type: "runBuild", runBuild: { jobSpecSelections: [] } } })).toBe(false);
	const onMain = await call("PUT", `/pipelines-v2/${rid}/schedule`, request);
	expect(onMain.schedules[0].rid).toMatch(/^ri\.scheduler\.main\.schedule\./);
	const onFeature = await call("PUT", `/pipelines-v2/${rid}/schedule/${feature}`, { ...request, name: "feature build" });
	expect(onFeature.schedules[0].name).toBe("feature build");
	const mainList = await call("GET", `/pipelines-v2/${rid}/schedules/${main}`);
	expect(Object.values<Json>(mainList.schedules).map((s) => s.name)).toEqual(["nightly"]);
	const featureList = await call("GET", `/pipelines-v2/${rid}/schedules/${feature}`);
	expect(Object.keys(featureList.schedules)).toEqual([onFeature.schedules[0].rid]);
	expect((await send("PUT", `/pipelines-v2/${rid}/schedule/missing-sandbox`, request)).status).toBe(404);
	await call("POST", `/pipelines-v2/${rid}/sandboxes/archive`, { sandboxesToArchive: [feature] });
	expect(await call("PUT", `/pipelines-v2/${rid}/can-create-schedule/${feature}`, request)).toBe(false);
});

test("compute profile selection and service owner removal update persisted pipeline metadata", async () => {
	const { rid, main } = await createPipeline("profiles");
	const path = `/pipelines-v2/${rid}/compute-profile-selection`;
	expect(await call("POST", path, { sandbox: main, preview: true })).toEqual({ imported: [] });
	await call("POST", `/pipelines-v2/${rid}/sandboxes/${main}/push`, { snapshot: { backendSettings: { computeProfile: { computeProfileId: "profile-large", arguments: {} }, configuration: {} } } });
	expect(await call("POST", path, { sandbox: main, preview: true })).toEqual({ imported: ["profile-large"] });
	expect((await call("GET", `/pipelines-v2/${rid}`)).pipeline.computeProfileSelection).toBeNull();
	expect(await call("POST", path, { sandbox: main, preview: false })).toEqual({ imported: ["profile-large"] });
	expect((await send("POST", path, { sandbox: "missing", preview: false })).status).toBe(404);
	const meta = await call("GET", `/pipelines-v2/${rid}`);
	expect(meta.pipeline.computeProfileSelection).toEqual({ sandbox: main, imported: ["profile-large"] });
	expect(meta.pipeline.serviceOwner).toBeTruthy();
	await call("PUT", `/pipelines-v2/${rid}/remove-pipeline-service-owner`);
	expect((await call("GET", `/pipelines-v2/${rid}`)).pipeline.serviceOwner).toBeNull();
	expect(JSON.stringify(await persisted(rid))).toContain("profile-large");
});

test("metadata and schedule endpoints do not recreate a permanently deleted pipeline", async () => {
	const { rid } = await createPipeline("doomed");
	const listed = await call("POST", "/pipelines-v2/get/by-created-at", {});
	expect(listed.pipelines.some((p: Json) => p.rid === rid)).toBe(true);
	await call("DELETE", `/pipelines-v2/${rid}/delete-pipeline-permamently`);
	const after = await call("POST", "/pipelines-v2/get/by-created-at", {});
	expect(after.pipelines.some((p: Json) => p.rid === rid)).toBe(false);
	const deleted = await send("DELETE", `/pipelines-v2/${rid}/delete-pipeline-permamently`);
	expect(deleted.status).toBe(404);
	expect(await deleted.json()).toMatchObject({ errorName: "Compass:NotFound", parameters: { pipelineRid: rid } });
	expect((await send("GET", `/pipelines-v2/${rid}/master/Spark/state/metadata`)).status).toBe(404);
	expect((await send("PUT", `/pipelines-v2/${rid}/can-create-schedule`, {})).status).toBe(404);
	expect(await persisted(rid)).toBeUndefined();
});

test("heartbeats, session heartbeats and fallback branches are stored per sandbox", async () => {
	const { rid, main } = await createPipeline("heartbeats");
	const other = await branchOff(rid, "other");
	await call("POST", `/pipelines-v2/${rid}/sandboxes/${main}/heartbeat`, { heartbeatType: "EDITING" });
	await call("POST", `/pipelines-v2/${rid}/sandboxes/${main}/heartbeat`, { heartbeatType: "VIEWING" });
	const beats = await call("GET", `/pipelines-v2/${rid}/sandboxes/${main}/heartbeats`);
	expect(beats.heartbeats.map((h: Json) => h.value.heartbeatType)).toEqual(["EDITING", "VIEWING"]);
	expect((await call("GET", `/pipelines-v2/${rid}/sandboxes/${other}/heartbeats`)).heartbeats).toEqual([]);
	await call("POST", `/pipelines-v2/${rid}/sandboxes/${main}/session/s-1/session-heartbeat`, { heartbeatType: "EDITING" });
	await call("POST", `/pipelines-v2/${rid}/sandboxes/${main}/session/s-2/session-heartbeat`, { heartbeatType: "VIEWING" });
	await call("POST", `/pipelines-v2/${rid}/sandboxes/${main}/session/s-1/session-heartbeat`, { heartbeatType: "VIEWING" });
	const sessions = await call("GET", `/pipelines-v2/${rid}/sandboxes/${main}/session-heartbeats`);
	expect(Object.entries<Json>(sessions.heartbeats).map(([sessionId, [beat]]) => [sessionId, beat.type])).toEqual([
		["s-2", "VIEWING"],
		["s-1", "VIEWING"],
	]);
	const fallback = await call("POST", `/pipelines-v2/${rid}/sandboxes/${other}/fallback-branches`, {
		fallbackBranches: ["develop", "master"],
	});
	expect(fallback.fallbackBranches).toEqual(["develop", "master"]);
	const all = await call("GET", `/pipelines-v2/${rid}/sandboxes/get/all`);
	expect(all.sandboxes.find((s: Json) => s.id === other).fallbackBranches).toEqual(["develop", "master"]);
	expect((await send("POST", `/pipelines-v2/${rid}/sandboxes/${other}/fallback-branches`, { fallbackBranches: "x" })).status).toBe(400);
	expect(JSON.stringify(await persisted(rid))).toContain("develop");
});

test("timeline, history and version reads follow pushed versions", async () => {
	const { rid, main, root } = await createPipeline("versions");
	const first = await call("POST", `/pipelines-v2/${rid}/sandboxes/${main}/push`, {
		snapshot: { targets: [{ id: "a" }] },
		display: { nodes: ["a"] },
		message: "one",
	});
	const second = await call("POST", `/pipelines-v2/${rid}/sandboxes/${main}/push`, {
		snapshot: { targets: [{ id: "a" }, { id: "b" }] },
		message: "two",
	});
	const timeline = await call("POST", `/pipelines-v2/${rid}/sandboxes/${main}/timeline`, {});
	expect(timeline.versions.map((v: Json) => v.id)).toEqual([second.newVersionId, first.newVersionId, root]);
	const history = await call("GET", `/pipelines-v2/${rid}/versions/${first.newVersionId}/history`);
	expect(history.versions.map((v: Json) => v.id)).toEqual([first.newVersionId, root]);
	const display = await call("GET", `/pipelines-v2/${rid}/versions/${first.newVersionId}/display`);
	expect(display.display).toEqual({ nodes: ["a"] });
	const configuration = await call("GET", `/pipelines-v2/${rid}/versions/${second.newVersionId}/configuration`);
	expect(configuration.snapshot.targets.map((t: Json) => t.id)).toEqual(["a", "b"]);
	const lightweight = await call("GET", `/pipelines-v2/${rid}/versions/${second.newVersionId}/lightweight`);
	expect(lightweight.version.id).toBe(second.newVersionId);
	expect(lightweight.details.message).toBe("two");
	expect((await send("GET", `/pipelines-v2/${rid}/versions/missing/history`)).status).toBe(404);
});

test("archive, unarchive and unpublish change sandbox flags", async () => {
	const { rid } = await createPipeline("archive");
	const feature = await branchOff(rid, "feature");
	await call("POST", `/pipelines-v2/${rid}/sandboxes/publish/${feature}`);
	expect((await call("GET", `/pipelines-v2/${rid}`)).pipeline.publishedSandboxes).toContain(feature);
	await call("POST", `/pipelines-v2/${rid}/sandboxes/unpublish/${feature}`);
	expect((await call("GET", `/pipelines-v2/${rid}`)).pipeline.publishedSandboxes).not.toContain(feature);
	await call("POST", `/pipelines-v2/${rid}/sandboxes/archive`, { sandboxesToArchive: [feature] });
	const archived = await call("GET", `/pipelines-v2/${rid}/sandboxes/get/all`);
	expect(archived.sandboxes.find((s: Json) => s.id === feature).archived).toBe(true);
	await call("POST", `/pipelines-v2/${rid}/sandboxes/${feature}/unarchive`, {});
	const restored = await call("GET", `/pipelines-v2/${rid}/sandboxes/get/all`);
	expect(restored.sandboxes.find((s: Json) => s.id === feature).archived).toBe(false);
});

test("disown and reclaim ontology targets create versions with changed ownership, rebase merges a new base", async () => {
	const { rid, main } = await createPipeline("ontology targets");
	const feature = await branchOff(rid, "feature");
	await call("POST", `/pipelines-v2/${rid}/sandboxes/publish/${feature}`);
	const pushed = await call("POST", `/pipelines-v2/${rid}/sandboxes/${feature}/push`, {
		snapshot: { targets: [{ id: "object-a" }, { id: "object-b" }] },
		message: "targets",
	});
	const disowned = await call("POST", `/pipelines-v2/${rid}/sandboxes/${feature}/versions/${pushed.newVersionId}/disown-targets`, {
		ontologyTargetsToDisown: ["object-a"],
	});
	const afterDisown = await call("GET", `/pipelines-v2/${rid}/versions/${disowned.success}/configuration`);
	expect(afterDisown.snapshot.targets.map((t: Json) => t.ownership ?? null)).toEqual(["disowned", null]);
	const bad = await send("POST", `/pipelines-v2/${rid}/sandboxes/${feature}/versions/${disowned.success}/disown-targets`, {
		ontologyTargetsToDisown: ["missing"],
	});
	expect(bad.status).toBe(400);
	const reclaimed = await call("POST", `/pipelines-v2/${rid}/sandboxes/${feature}/versions/${disowned.success}/reclaim-ontology-targets`, {
		objectTypes: ["object-a"],
		linkTypes: [],
	});
	const afterReclaim = await call("GET", `/pipelines-v2/${rid}/versions/${reclaimed.newVersionId}/configuration`);
	expect(afterReclaim.snapshot.targets[0].ownership).toBe("owned");
	const base = await call("POST", `/pipelines-v2/${rid}/sandboxes/${main}/push`, {
		snapshot: { targets: [{ id: "base-target" }] },
		message: "base",
	});
	const rebased = await call("POST", `/pipelines-v2/${rid}/sandboxes/${feature}/rebase`, {
		versionIdToRebaseOn: base.newVersionId,
		rebaseResult: { snapshot: { targets: [{ id: "base-target" }, { id: "object-a" }] } },
	});
	expect(rebased.newVersion.parentId).toBe(base.newVersionId);
	const merged = await call("GET", `/pipelines-v2/${rid}/versions/${rebased.newVersion.id}/configuration`);
	expect(merged.snapshot.targets.map((t: Json) => t.id)).toEqual(["base-target", "object-a"]);
	const again = await send("POST", `/pipelines-v2/${rid}/sandboxes/${feature}/rebase`, { versionIdToRebaseOn: base.newVersionId });
	expect(again.status).toBe(400);
});
