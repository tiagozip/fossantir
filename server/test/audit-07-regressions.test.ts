import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { createOrganization } from "../lib/access";
import { type CurrentUser, fallbackUser } from "../lib/current-user";
import { resources } from "../lib/store";
import { loadServices } from "../router";
import { startFakeProvider } from "./llm-fake-provider";
import { removeProvider, saveProvider } from "../lib/llm-providers";
import { call, prepareFixture } from "./sec-svc-16-helpers";

const admin = fallbackUser;
const read = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const response = await call(user, method, path, data);
	expect(response.status).toBeLessThan(300);
	return response.status === 204 ? undefined : response.json();
};

beforeAll(loadServices);

test("ordered role edits return the updated roles and require an administrator", async () => {
	const base = "/multipass/api/roles/v2";
	const { roleSet } = await read(admin, "POST", `${base}/roleSets/create`, { context: "PROJECT", name: "Audit set" });
	const { createdRole } = await read(admin, "POST", `${base}/create`, { roleSetId: roleSet.id, name: "Reader" });
	const changes = [{ roleId: createdRole.id, changeSequenceNum: 0, change: { type: "enableWorkflow", enableWorkflow: { id: "compass-view-workflow" } } }];
	const edited = await read(admin, "POST", `${base}/edit/ordered`, { changes });
	expect(edited.updatedRoles[createdRole.id]).toMatchObject({ id: createdRole.id, trackedWorkflows: ["compass-view-workflow"] });
	expect((await call({ ...fallbackUser, id: "audit-outsider", isAdmin: false }, "POST", `${base}/edit/ordered`, { changes })).status).toBe(403);
});

test("a role set can be copied from the default organization role set", async () => {
	const base = "/multipass/api/roles/v2";
	const { roleSet } = await read(admin, "POST", `${base}/roleSets/create`, { context: "ORGANIZATION", name: "Copied", copyRolesFrom: "organization" });
	const names = Object.values(roleSet.roles).map((role) => (role as { displayName: string }).displayName);
	expect(names).toContain("Organization administrator");
	expect(Object.keys(roleSet.roles)).not.toContain("organization-administrator");
	const stored = await read(admin, "PUT", `${base}/roleSets`, { roleSetIds: [roleSet.id] });
	expect(Object.keys(stored.roleSets[roleSet.id].roles)).toEqual(Object.keys(roleSet.roles));
	expect((await call(admin, "POST", `${base}/roleSets/create`, { context: "PROJECT", name: "Broken", copyRolesFrom: "missing" })).status).toBe(404);
});

test("removing one organization while sharing with another keeps both changes", async () => {
	const path = "/multipass/api/organizations/permissions";
	const shared = { allowDiscoverUsers: true };
	for (let round = 0; round < 6; round++) {
		const [current, removed, kept] = ["current", "removed", "kept"].map((name) => createOrganization(`audit-${name}-${crypto.randomUUID()}`).rid);
		await read(admin, "PUT", path, [
			{ organizationRid: current, additionalPermissions: { [removed]: shared } },
			{ organizationRid: removed, additionalPermissions: { [current]: shared } },
		]);
		const deletion = () => read(admin, "DELETE", path, [{ organizationRid1: current, organizationRid2: removed }]);
		const save = () => read(admin, "PUT", path, [{ organizationRid: current, additionalPermissions: { [kept]: shared } }]);
		await Promise.all(round % 2 ? [save(), deletion()] : [deletion(), save()]);
		const state = await kvGet<{ crossOrganizationPermissions: Record<string, unknown> }>("multipass-organization-management", current);
		expect(state?.crossOrganizationPermissions).toEqual({ [kept]: shared });
	}
});

test("saving a diagram workstate reports success", async () => {
	const { alice, projectA } = await prepareFixture("workstate");
	const diagramMetadata = { name: "Flow", description: "", nodes: [], edges: [] };
	const { createdDiagramRid } = await read(alice, "POST", "/solution-design/api/diagram/create", { compassParentRid: projectA, diagramMetadata });
	const path = `/solution-design/api/diagram-workstate/${createdDiagramRid}`;
	const saved = await read(alice, "POST", path, { workstateDiagram: { rid: createdDiagramRid, diagramMetadata }, baseVersion: 1 });
	expect(saved.success).toBe(true);
	expect(await read(alice, "GET", path)).toMatchObject({ baseVersion: 1, workstateDiagram: { diagramMetadata: { name: "Flow" } } });
});

test("a viewer cannot overwrite a diagram workstate", async () => {
	const { alice, viewer, bob, projectA } = await prepareFixture("workstate-access");
	const diagramMetadata = { name: "Private", description: "", nodes: [], edges: [] };
	const { createdDiagramRid } = await read(alice, "POST", "/solution-design/api/diagram/create", { compassParentRid: projectA, diagramMetadata });
	const path = `/solution-design/api/diagram-workstate/${createdDiagramRid}`;
	expect((await call(viewer, "POST", path, { workstateDiagram: { rid: createdDiagramRid, diagramMetadata }, baseVersion: 1 })).status).toBe(403);
	expect((await call(bob, "GET", path)).status).toBe(404);
});

test("telemetry exports resolve for real Compass projects only within the caller organization", async () => {
	const { alice, bob, projectA } = await prepareFixture("telemetry");
	const { organizationOf } = await import("../lib/access");
	const owner = organizationOf(projectA) as string;
	const base = "/foundry-telemetry-service/api/storage-config";
	const created = await read(admin, "POST", `${base}/exports/${owner}/create`, {
		typeSpecificExport: { type: "streamExport", streamExport: { streamDatasetRid: "logs", branch: "master" } },
	});
	const found = await read(alice, "POST", `${base}/projects/exports`, { projectRids: [projectA] });
	expect(found[projectA].exports.map((entry: { exportId: string }) => entry.exportId)).toEqual([created.exportId]);
	expect((await call(bob, "POST", `${base}/projects/exports`, { projectRids: [projectA] })).status).toBe(404);
});

test("artifact user categories are refused for an artifact the caller cannot read", async () => {
	const { alice, bob } = await prepareFixture("categories");
	const id = `artifact-${crypto.randomUUID()}`;
	const base = "/artifacts/api/artifact";
	await read(alice, "POST", `${base}/store_many`, { artifacts: [{ id, name: "private" }] });
	expect((await call(bob, "GET", `${base}/load/${id}`)).status).toBe(404);
	const input = { artifactGid: id, userCategories: ["FAVORITE"] };
	expect((await call(bob, "PUT", `${base}/user-categories`, input)).status).toBe(404);
	expect((await call(bob, "DELETE", `${base}/user-categories`, input)).status).toBe(404);
	await read(alice, "PUT", `${base}/user-categories`, input);
	expect((await read(alice, "GET", `${base}/load/${id}`)).userCategories).toEqual(["FAVORITE"]);
});

test("support config permissions agree with what updates allow", async () => {
	const { alice } = await prepareFixture("support-config");
	const base = "/issues/api/config";
	const open = await read(admin, "PUT", `${base}/support`, { supportTeamRid: `team-${crypto.randomUUID()}` });
	const edited = await read(admin, "PUT", `${base}/support`, { supportTeamRid: `team-${crypto.randomUUID()}`, editorIds: [alice.id] });
	const configRids = [open.rid, edited.rid];
	const mine = (await read(alice, "POST", `${base}/permissions`, { configRids })).permissions;
	const updates = await Promise.all(configRids.map((rid) => call(alice, "PUT", `${base}/support/${rid}`, { name: "renamed" })));
	expect(updates.map((response) => response.status)).toEqual([403, 200]);
	expect(configRids.map((rid) => mine[rid].canEdit)).toEqual([false, true]);
	const administrators = (await read(admin, "POST", `${base}/permissions`, { configRids })).permissions;
	expect(configRids.map((rid) => administrators[rid].canEdit)).toEqual([true, true]);
});

test("project import requests carry invokeWhenReady to the approval task", async () => {
	const { alice, projectA } = await prepareFixture("import");
	const source = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const stamp = new Date().toISOString();
	resources.push({ rid: source, name: source, type: "dataset", parent: null, createdBy: alice.id, createdAt: stamp, updatedAt: stamp });
	const request = { title: "Import", resourcesToImport: [source] };
	const path = `/compass/api/projects/${projectA}/import-resource/v2`;
	const invoked = await read(alice, "POST", path, { ...request, invokeWhenReady: true });
	const waiting = await read(alice, "POST", path, request);
	const review = async (rid: string) => {
		const { subtasks } = await read(alice, "GET", `/approvals/api/task-requests/${rid}`);
		await read(admin, "POST", `/approvals/api/task-requests/${rid}/review`, { type: "APPROVE", subtasks });
		return (await kvGet<Record<string, { status: string }>>("approvals", "tasks"))?.[rid].status;
	};
	expect(await review(invoked.rid)).toBe("APPROVED_AND_COMPLETED");
	expect(await review(waiting.rid)).toBe("APPROVED");
});

test("structured outputs resolve by handoff context id and expose only variable updates", async () => {
	const { alice, bob } = await prepareFixture("handoff");
	const fake = startFakeProvider();
	const stamp = new Date().toISOString();
	await saveProvider({ id: "audit-handoff", name: "Audit", type: "anthropic", baseUrl: fake.url, apiKey: "test", keyHint: null, models: ["fake-claude-agent"], createdAt: stamp, updatedAt: stamp });
	try {
		const base = "/aip-agents/api/terminal/sessions";
		const { sessionRid } = await read(alice, "PUT", base, { profile: {} });
		const handoffContextId = crypto.randomUUID();
		await read(alice, "POST", `${base}/${sessionRid}/continue`, {
			userInput: { type: "contextualPlainTextWithAttachments", contextualPlainTextWithAttachments: { context: "", attachments: [], message: { text: "hello", handoffContextId } } },
		});
		const path = `${base}/${sessionRid}/handoff/${handoffContextId}`;
		expect((await read(alice, "GET", path)).node.userInput.contextualPlainTextWithAttachments.message.handoffContextId).toBe(handoffContextId);
		expect(await read(alice, "GET", `${path}/structured-outputs`)).toEqual({ outputs: [] });
		expect((await call(bob, "GET", `${path}/structured-outputs`)).status).toBe(404);
	} finally {
		await removeProvider("audit-handoff");
		fake.stop();
	}
});

test("schedules on hidden datasets are not readable and creation checks need write access", async () => {
	const { alice, bob, viewer, datasetA, projectA } = await prepareFixture("schedules");
	const base = "/scheduler/api/scheduler";
	const request = {
		name: "secret refresh",
		description: "",
		projectRids: [projectA],
		tokenMode: "USER_TOKEN",
		trigger: { type: "time", time: { time: { cronExpression: "0 0 12 * * ?", timeZone: "UTC" } } },
		action: { type: "runBuild", runBuild: { branch: "master", jobSpecSelections: [{ type: "single", single: { datasetRid: datasetA } }] } },
	};
	expect(await read(alice, "POST", `${base}/schedules/can-create-schedule`, request)).toBe(true);
	expect(await read(viewer, "POST", `${base}/schedules/can-create-schedule`, request)).toBe(false);
	const [schedule] = Object.values(await read(alice, "POST", `${base}/create-schedules`, [request])) as { rid: string; versionRid: string }[];
	const run = await read(alice, "POST", `${base}/schedules/${schedule.rid}/run`);
	expect((await read(viewer, "GET", `${base}/schedules/${schedule.rid}`)).name).toBe("secret refresh");
	expect((await read(viewer, "GET", `${base}/runs/${schedule.rid}`)).runs).toHaveLength(1);
	for (const path of [`schedules/${schedule.rid}`, `schedules/${schedule.rid}/state`, `versions/${schedule.versionRid}`, `runs/${schedule.rid}`, `runs/single/${run.rid}`, `results/${run.result.succeeded?.resultRid ?? "missing"}`, `resolve-schedule/${schedule.rid}`])
		expect({ path, status: (await call(bob, "GET", `${base}/${path}`)).status }).toEqual({ path, status: 404 });
	for (const [path, body] of [
		["get-schedules", [schedule.rid]],
		["get-schedule-states", [schedule.rid]],
		["get-schedule-versions", [schedule.versionRid]],
		["get-next-run-times", [schedule.rid]],
	] as const) {
		expect(Object.keys(await read(alice, "POST", `${base}/${path}`, body))).toHaveLength(1);
		expect(await read(bob, "POST", `${base}/${path}`, body)).toEqual({});
	}
	expect((await read(bob, "POST", `${base}/recent-runs-bulk`, { scheduleRids: [schedule.rid] }))[schedule.rid] ?? []).toEqual([]);
	expect((await read(alice, "POST", `${base}/search-schedules-2`, { postFilter: { nameOrRid: schedule.rid } })).values).toHaveLength(1);
	expect((await read(bob, "POST", `${base}/search-schedules-2`, { postFilter: { nameOrRid: schedule.rid } })).values).toEqual([]);
	const listed = await read(bob, "POST", `${base}/get-schedules-by-user`, { userId: alice.id });
	expect(listed).toEqual([]);
	expect(resources.some((resource) => resource.rid === datasetA)).toBe(true);
	await read(alice, "POST", `${base}/delete-schedules`, [schedule.rid]);
});
