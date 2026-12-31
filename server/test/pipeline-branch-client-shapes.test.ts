import { expect, test } from "bun:test";
import type { CurrentUser } from "../lib/current-user";
import { call, prepareFixture } from "./sec-svc-16-helpers";

type Json = Record<string, any>;
const eddie = "/eddie/api/pipelines-v2";

const read = async (user: CurrentUser, method: string, path: string, data?: unknown): Promise<any> => {
	const response = await call(user, method, path, data);
	expect({ path, status: response.status }).toEqual({ path, status: 200 });
	return response.json();
};
const refusal = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const response = await call(user, method, path, data);
	return { status: response.status, errorName: ((await response.json()) as Json).errorName };
};
const fixture = async (label: string) => {
	const base = await prepareFixture(label);
	const created = await read(base.alice, "POST", `${eddie}/create`, { name: label, parentFolder: base.projectA });
	return { ...base, rid: created.pipeline.rid as string, main: created.initialSandbox.id as string };
};

test("a branch keeps the backing branch or global branch the builder sends", async () => {
	const { alice, rid } = await fixture("backing");
	const path = `${eddie}/${rid}/sandboxes/create-v3`;
	const plain = { name: "My Work", sandboxBranchConfig: { type: "noGlobalBranch", noGlobalBranch: { backingBranch: "team/My-Work" } } };
	const { sandbox } = await read(alice, "POST", path, plain);
	expect(sandbox.backingBranch).toBe("team/My-Work");
	const listed = await read(alice, "GET", `${eddie}/${rid}/sandboxes/get/all`);
	expect(listed.sandboxes.find((item: Json) => item.id === sandbox.id).backingBranch).toBe("team/My-Work");
	expect(await refusal(alice, "POST", path, { ...plain, name: "Other" })).toEqual({ status: 409, errorName: "PipelineBuilder:BackingBranchConflict" });
	const globalBranchRid = `ri.branch..branch.${crypto.randomUUID()}`;
	const sandboxBranchConfig = { type: "existingGlobalBranch", existingGlobalBranch: { globalBranchRid } };
	expect((await read(alice, "POST", path, { name: "global", sandboxBranchConfig })).sandbox.globalBranchRid).toBe(globalBranchRid);
	expect(await refusal(alice, "POST", path, { name: "again", sandboxBranchConfig })).toEqual({ status: 409, errorName: "PipelineBuilder:SandboxAlreadyExistsForGlobalBranch" });
});

test("a viewer can look up a global branch, and a pipeline without one answers with nothing", async () => {
	const { alice, viewer, bob, rid } = await fixture("lookup");
	const path = `${eddie}/get-sandbox-with-snapshot-for-global-branch`;
	const request = { pipelineRid: rid, globalBranchRid: `ri.branch..branch.${crypto.randomUUID()}` };
	expect(await read(viewer, "PUT", path, request)).toBeNull();
	await read(alice, "POST", `${eddie}/${rid}/sandboxes/create-v3`, { name: "global", sandboxBranchConfig: { type: "existingGlobalBranch", existingGlobalBranch: { globalBranchRid: request.globalBranchRid } } });
	expect((await read(viewer, "PUT", path, request)).sandbox.globalBranchRid).toBe(request.globalBranchRid);
	expect([403, 404]).toContain((await call(bob, "PUT", path, request)).status);
});

test("a viewer reports viewing but not editing", async () => {
	const { viewer, bob, rid, main } = await fixture("heartbeat");
	const session = `${eddie}/${rid}/sandboxes/${main}/session/one/session-heartbeat`;
	await read(viewer, "POST", session, "VIEWING");
	expect((await read(viewer, "GET", `${eddie}/${rid}/sandboxes/${main}/session-heartbeats`)).heartbeats.one[0].type).toBe("VIEWING");
	expect((await call(viewer, "POST", session, "EDITING")).status).toBe(403);
	expect([403, 404]).toContain((await call(bob, "POST", session, "VIEWING")).status);
	const request = { requests: [{ pipelineRid: rid, sandboxId: main }] };
	expect((await read(viewer, "POST", `${eddie}/lightweight-get-sandboxes-with-snapshots`, request)).sandboxes).toHaveLength(1);
});

test("schedules made in the scheduler show on the pipeline that builds the dataset", async () => {
	const { alice, viewer, rid, main, datasetA, projectA } = await fixture("schedules");
	await read(alice, "POST", `${eddie}/${rid}/sandboxes/${main}/push`, { snapshot: { targets: [{ id: "out", datasetRid: datasetA }] } });
	expect((await read(alice, "GET", `${eddie}/${rid}/schedules/${main}`)).schedules).toEqual({});
	const request = {
		name: "nightly",
		projectRids: [projectA],
		tokenMode: "USER_TOKEN",
		trigger: { type: "never" },
		action: { type: "runBuild", runBuild: { branch: "master", jobSpecSelections: [{ type: "single", single: { datasetRid: datasetA } }] } },
	};
	const [schedule] = Object.values(await read(alice, "POST", "/scheduler/api/scheduler/create-schedules", [request])) as Json[];
	expect(Object.keys((await read(viewer, "GET", `${eddie}/${rid}/schedules/${main}`)).schedules)).toEqual([schedule.rid]);
	const { sandbox } = await read(alice, "POST", `${eddie}/${rid}/sandboxes/create-v3`, { name: "side" });
	expect((await read(alice, "GET", `${eddie}/${rid}/schedules/${sandbox.id}`)).schedules).toEqual({});
	expect(await read(viewer, "PUT", `${eddie}/${rid}/can-create-schedule/${main}`, request)).toBe(false);
});

test("pushes to protected or archived branches carry the errors the builder explains", async () => {
	const { alice, rid, main } = await fixture("protected");
	const { sandbox } = await read(alice, "POST", `${eddie}/${rid}/sandboxes/create-v3`, { name: "side" });
	const push = (id: string) => refusal(alice, "POST", `${eddie}/${rid}/sandboxes/${id}/push`, { snapshot: { targets: [] } });
	await read(alice, "POST", `${eddie}/${rid}/settings`, { currentVersion: "0", newSettings: { protectionsForPublishedSandboxes: { allowDirectPush: false } } });
	expect(await push(main)).toEqual({ status: 409, errorName: "PipelineBuilder:SandboxIsProtected" });
	expect((await push(sandbox.id)).status).toBe(200);
	await read(alice, "POST", `${eddie}/${rid}/sandboxes/archive`, { sandboxesToArchive: [sandbox.id] });
	expect(await push(sandbox.id)).toEqual({ status: 409, errorName: "PipelineBuilder:SandboxIsArchived" });
});

test("ownership changes are refused off the main branch and history honours its limit", async () => {
	const { alice, rid } = await fixture("ownership");
	const { sandbox } = await read(alice, "POST", `${eddie}/${rid}/sandboxes/create-v3`, { name: "side" });
	const { newVersionId } = await read(alice, "POST", `${eddie}/${rid}/sandboxes/${sandbox.id}/push`, { snapshot: { targets: [{ id: "a" }] } });
	const version = `${eddie}/${rid}/sandboxes/${sandbox.id}/versions/${newVersionId}`;
	expect((await read(alice, "POST", `${version}/disown-targets`, { ontologyTargetsToDisown: ["a"] })).error).toEqual([{ type: "sandboxIsNotMainBranch", sandboxIsNotMainBranch: {} }]);
	expect(await refusal(alice, "POST", `${version}/reclaim-ontology-targets`, { objectTypes: ["a"], linkTypes: [] })).toEqual({ status: 400, errorName: "PipelineBuilder:CannotReclaimOntologyTargetsFromNonMainSandbox" });
	const history = `${eddie}/${rid}/versions/${newVersionId}/history`;
	expect((await read(alice, "GET", history)).versions.length).toBeGreaterThan(1);
	expect((await read(alice, "GET", `${history}?limit=1`)).versions.map((item: Json) => item.id)).toEqual([newVersionId]);
});

test("branches are visible to people on them, editable by granted editors and hidden from strangers", async () => {
	const { alice, viewer, bob, datasetA, suffix } = await prepareFixture("branches");
	const base = "/branch-service/api/branch";
	const { branchRecord } = await read(alice, "POST", `${base}/create-v2`, { name: `shared-${suffix}`, resourceRids: [datasetA] });
	const load = `${base}/load/${branchRecord.rid}`;
	expect((await read(viewer, "PUT", load, {})).branchRecord.displayName).toBe(branchRecord.displayName);
	expect((await call(bob, "PUT", load, {})).status).toBe(404);
	expect((await read(bob, "PUT", `${base}/batch-get-branches`, { branchRids: [branchRecord.rid] })).branchRecords).toEqual({});
	expect((await read(bob, "PUT", `${base}/dropdown-search`, { query: branchRecord.name })).branches).toEqual([]);
	expect(await read(bob, "GET", `${base}/branch-from-dataset-branch-id/${branchRecord.name}`)).toEqual({});
	const { proposal } = await read(alice, "POST", `${base}/proposal/create-v2`, { branchRid: branchRecord.rid, title: "ship" });
	expect((await read(viewer, "PUT", `${base}/proposal/load/${proposal.rid}`, {})).proposal.title).toBe("ship");
	expect((await call(bob, "PUT", `${base}/proposal/load/${proposal.rid}`, {})).status).toBe(404);
	const mine = `${base}/branch-from-dataset-branch-id-for-user/${branchRecord.name}`;
	const rename = () => call(viewer, "PUT", `${base}/update/${branchRecord.rid}`, { description: "edited" });
	expect(await read(viewer, "GET", mine)).toEqual({});
	expect((await rename()).status).toBe(403);
	await read(alice, "PUT", `${base}/roles/${branchRecord.rid}`, { roleGrants: [{ role: "EDITOR", principal: { type: "USER", id: viewer.id } }] });
	expect(await read(viewer, "GET", mine)).toEqual({ branchRid: branchRecord.rid });
	expect((await rename()).status).toBe(200);
	expect((await read(viewer, "PUT", `${base}/dropdown-search`, { query: "master", resourceRid: datasetA })).branches[0].name).toBe("master");
});

test("a branch with more than a hundred resources lists all of them at once", async () => {
	const { alice, datasetA, projectA, suffix } = await prepareFixture("many");
	const { resources } = await import("../lib/store");
	const now = new Date().toISOString();
	const extra = Array.from({ length: 120 }, (_, index) => `ri.foundry.main.dataset.many-${index}-${suffix}`);
	for (const rid of extra) resources.push({ rid, name: rid, type: "dataset", parent: projectA, createdBy: alice.id, createdAt: now, updatedAt: now });
	const { branchRecord } = await read(alice, "POST", "/branch-service/api/branch/create-v2", { name: `many-${suffix}`, resourceRids: [datasetA, ...extra] });
	const listed = await read(alice, "PUT", `/branch-service/api/branch/branch-resources/${branchRecord.rid}`, {});
	expect(listed.branchedResources).toHaveLength(121);
	expect(listed.nextPageToken).toBeNull();
});

test("a saved compass branch is found by name on one resource as it is in bulk", async () => {
	const { alice, projectA } = await prepareFixture("compass");
	const saved = { rid: `ri.compass.main.branch.${crypto.randomUUID()}`, name: "draft" };
	await read(alice, "POST", "/compass/api/batch/branches", { branches: { [projectA]: [saved] } });
	const bulk = await read(alice, "POST", "/compass/api/resources/batch/branches-by-name", { rids: [projectA], names: ["draft"] });
	expect(bulk.branchesByName[0].branchesByName.draft[0].branch.rid).toBe(saved.rid);
	const single = await read(alice, "POST", `/compass/api/resources/${projectA}/branches-by-name`, ["draft"]);
	expect(single.branchesByName.draft[0].branch).toMatchObject(saved);
});
