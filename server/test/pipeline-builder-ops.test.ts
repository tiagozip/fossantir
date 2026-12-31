import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

const prefix = "/eddie/api";
let rid = "";
const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: value === undefined ? undefined : JSON.stringify(value) }), url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	expect(response.status).toBeGreaterThanOrEqual(200);
	expect(response.status).toBeLessThan(300);
	return response.json() as Promise<any>;
};
let sandbox = "";
let version = "";
beforeAll(async () => {
	await loadServices();
	const result = await call("POST", "/pipelines-v2/create", { name: "Ops pipeline" });
	rid = result.pipeline.rid as string;
	const info = await call("GET", `/pipelines-v2/${rid}/all-information`);
	sandbox = info.sandbox.id;
	version = info.version.id;
});

test("enrollment settings and feature flags persist per enrollment", async () => {
	const enrollment = `enrollment-${crypto.randomUUID()}`;
	await call("POST", `/pipelines-v2/${enrollment}/enrollment-settings`, { newSettings: { pipelineSettings: { protectionsForPublishedSandboxes: { allowDirectPush: false } } }, newFeatureFlags: { featureFlags: [{ type: "lightweightBackendEnabled", lightweightBackendEnabled: {} }] } });
	expect((await call("GET", `/pipelines-v2/get/${enrollment}/enrollment-settings`)).newSettings.pipelineSettings.protectionsForPublishedSandboxes.allowDirectPush).toBe(false);
	expect((await call("GET", `/pipelines-v2/get/${enrollment}/enrollment-feature-flags`)).featureFlags[0].type).toBe("lightweightBackendEnabled");
});

test("sandbox heartbeats and fallback branches persist", async () => {
	const p = `/pipelines-v2/${rid}`;
	const info = await call("GET", `${p}/all-information`);
	const s = info.sandbox.id;
	await call("POST", `${p}/sandboxes/${s}/fallback-branches`, { fallbackBranches: ["test-branch"] });
	await call("POST", `${p}/sandboxes/${s}/heartbeat`, { heartbeatType: "EDITING" });
	expect((await call("GET", `${p}/sandboxes/${s}/heartbeats`)).heartbeats.at(-1).value.heartbeatType).toBe("EDITING");
	await call("POST", `${p}/sandboxes/${s}/session/session-1/session-heartbeat`, { heartbeatType: "VIEWING" });
	expect((await call("GET", `${p}/sandboxes/${s}/session-heartbeats`)).heartbeats["session-1"][0].type).toBe("VIEWING");
	const sb = await call("POST", "/pipelines-v2/lightweight-get-sandboxes-with-snapshots", { requests: [{ pipelineRid: rid, sandboxId: s }] });
	expect(sb.sandboxes[0].sandbox.id).toBe(s);
	expect(sb.sandboxes[0].sandbox.fallbackBranches).toEqual(["test-branch"]);
	const globalBranch = `ri.branch.${crypto.randomUUID()}`;
	const branched = await call("POST", `${p}/sandboxes/create-v3`, { name: "global-branch", sandboxBranchConfig: { type: "existingGlobalBranch", existingGlobalBranch: { globalBranchRid: globalBranch } } });
	const matched = await call("PUT", "/pipelines-v2/get-sandbox-with-snapshot-for-global-branch", { pipelineRid: rid, globalBranchRid: globalBranch });
	expect(matched.sandbox.id).toBe(branched.sandbox.id);
	await call("PUT", `${p}/branch/${globalBranch}/remove`);
	const after = await call("GET", `${p}/sandboxes/get/all`);
	expect(after.sandboxes.find((item: any) => item.id === branched.sandbox.id).globalBranchRid).toBeNull();
	const timeline = await call("POST", `${p}/sandboxes/${s}/timeline`, {});
	expect(timeline.versions[0].id).toBe(info.version.id);
	const heartbeatList = await call("GET", `${p}/sandboxes/${s}/heartbeats`);
	expect(heartbeatList.heartbeats.length).toBeGreaterThan(0);
	const histories = await call("GET", `${p}/versions/${info.version.id}/history`);
	expect(histories.versions[0].id).toBe(info.version.id);
	for (const suffix of ["display", "configuration", "lightweight"]) {
		const loaded = await call("GET", `${p}/versions/${info.version.id}/${suffix}`);
		expect(loaded.version.id).toBe(info.version.id);
	}
	const bulk = await call("POST", "/pipelines-v2/versions/bulk", { requests: [{ pipelineRid: rid, versionId: info.version.id }] });
	expect(bulk.versions[info.version.id].version.id).toBe(info.version.id);
	const bulkOther = await call("POST", "/pipelines-v2/versions/bulk", { requests: [{ pipelineRid: rid, versionId: "missing" }] });
	expect(bulkOther.versions[info.version.id]).toBeUndefined();
	const meta = await call("GET", `${p}/master/Spark/state/metadata`);
	expect(meta.version).toBe(info.version.id);
});

test("archive, unarchive, unpublish and rebase change sandbox state", async () => {
	const p = `/pipelines-v2/${rid}`;
	const root = await call("GET", `${p}/all-information`);
	const created = await call("POST", `${p}/sandboxes/create-v3`, { name: `feature-${crypto.randomUUID()}` });
	const id = created.sandbox.id;
	await call("POST", `${p}/sandboxes/archive`, { sandboxesToArchive: [id] });
	let sandboxes = await call("GET", `${p}/sandboxes/get/all`);
	expect(sandboxes.sandboxes.find((s: any) => s.id === id).archived).toBe(true);
	await call("POST", `${p}/sandboxes/${id}/unarchive`, {});
	await call("POST", `${p}/sandboxes/unpublish/${id}`);
	sandboxes = await call("GET", `${p}/sandboxes/get/all`);
	expect(sandboxes.sandboxes.find((s: any) => s.id === id).archived).toBe(false);
	const pushed = await call("POST", `${p}/sandboxes/${id}/push`, { message: "changed", snapshot: { targets: [{ id: "target-one" }] } });
	const unpublished = await call("POST", `${p}/sandboxes/${id}/versions/${pushed.newVersionId}/disown-targets`, { ontologyTargetsToDisown: ["target-one"] });
	expect(unpublished.error[0].type).toBe("sandboxIsNotMainBranch");
	await call("POST", `${p}/sandboxes/publish/${id}`);
	const disowned = await call("POST", `${p}/sandboxes/${id}/versions/${pushed.newVersionId}/disown-targets`, { ontologyTargetsToDisown: ["target-one"] });
	expect(disowned.success).toBeTruthy();
	expect((await call("GET", `${p}/versions/${disowned.success}/configuration`)).snapshot.targets[0].ownership).toBe("disowned");
	const reclaimed = await call("POST", `${p}/sandboxes/${id}/versions/${disowned.success}/reclaim-ontology-targets`, { objectTypes: ["target-one"], linkTypes: [] });
	expect(reclaimed.newVersionId).toBeTruthy();
	expect((await call("GET", `${p}/versions/${reclaimed.newVersionId}/configuration`)).snapshot.targets[0].ownership).toBe("owned");
	const newBase = await call("POST", `${p}/sandboxes/${root.sandbox.id}/push`, { message: "new base", snapshot: { targets: [{ id: "target-two" }] } });
	const rebased = await call("POST", `${p}/sandboxes/${id}/rebase`, { versionIdToRebaseOn: newBase.newVersionId, rebaseResult: { snapshot: { targets: [{ id: "target-two" }] } } });
	expect(rebased.newVersion.id).toBeTruthy();
});

test("schedule creation and filtering uses scheduler and pipeline state", async () => {
	const p = `/pipelines-v2/${rid}`;
	const request = { name: "Nightly pipeline", trigger: { type: "never" }, action: { type: "runBuild", runBuild: { branch: "master", jobSpecSelections: [{ type: "single", single: { datasetRid: "ri.foundry.main.dataset.orders" } }] } } };
	const result = await call("PUT", `${p}/can-create-schedule`, request);
	expect(typeof result).toBe("boolean");
	const before = await call("GET", `${p}/schedules/${sandbox}`);
	expect(before.schedules).toEqual({});
	expect(await call("PUT", `${p}/can-create-schedule/${sandbox}`, request)).toBe(true);
	const created = await call("PUT", `${p}/schedule/${sandbox}`, request);
	expect(created.schedules[0].name).toBe(request.name);
	const after = await call("GET", `${p}/schedules/${sandbox}`);
	expect(Object.values(after.schedules).some((s: any) => s.name === request.name)).toBe(true);
	await call("PUT", `${p}/schedule`, { ...request, name: "Main schedule" });
	expect(Object.values((await call("GET", `${p}/schedules/${sandbox}`)).schedules).some((s: any) => s.name === "Main schedule")).toBe(true);
});

test("profile import and owner removal change pipeline metadata", async () => {
	const p = `/pipelines-v2/${rid}`;
	await call("POST", `${p}/sandboxes/${sandbox}/push`, { snapshot: { backendSettings: { computeProfile: { computeProfileId: "small", arguments: {} } } } });
	await call("POST", `${p}/compute-profile-selection`, { sandbox, preview: false });
	expect((await call("GET", p)).pipeline.computeProfileSelection.imported).toEqual(["small"]);
	await call("PUT", `${p}/remove-pipeline-service-owner`);
	expect((await call("GET", p)).pipeline.serviceOwner).toBeNull();
});

test("job grouping computes from target inputs", async () => {
	const result = await call("POST", "/pipelines-v2/resolve-job-groupings", { pipelineSnapshot: { targets: [{ id: "a", input: "same" }, { id: "b", input: "same" }, { id: "c", input: "other" }] } });
	expect(result.jobGroupings).toEqual([
		{ type: "backendDefault", backendDefault: { pipelineTargetIds: ["a", "b"] } },
		{ type: "backendDefault", backendDefault: { pipelineTargetIds: ["c"] } },
	]);
});

test("deletion removes the pipeline instead of recreating it", async () => {
	const p = `/pipelines-v2/${rid}`;
	await call("DELETE", `${p}/delete-pipeline-permamently`);
	const list = await call("POST", "/pipelines-v2/get/by-created-at", {});
	expect(list.pipelines.some((item: any) => item.rid === rid)).toBe(false);
});
