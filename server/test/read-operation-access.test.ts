import { afterAll, beforeAll, expect, test } from "bun:test";
import { state } from "../lib/compass-state";
import type { CurrentUser } from "../lib/current-user";
import { resources } from "../lib/store";
import { loadServices } from "../router";
import { call, newUser } from "./sec-svc-21-helpers";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.reads-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let owner: CurrentUser;
let viewer: CurrentUser;
let outsider: CurrentUser;
let modelRid = "";
let versionRid = "";
let analysisRid = "";
let workbookRid = "";

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	[owner, viewer, outsider] = await Promise.all(["reads-owner", "reads-viewer", "reads-outsider"].map((name) => newUser(name)));
	const at = new Date().toISOString();
	resources.push({ rid: project, name: project, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: at, updatedAt: at });
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
	const model = await call(owner, "POST", "/models/api/model/v2", { type: "byParentRidName", byParentRidName: { name: `reads-${suffix}`, parentRid: project } });
	modelRid = (await model.json()).modelRid;
	const version = await call(owner, "POST", `/models/api/model/${modelRid}/versions`, { branch: "master" });
	versionRid = (await version.json()).rid;
	const analysis = await call(owner, "POST", "/quiver/api/analysis/v1/create", { value: "{}", parentRid: project, name: `reads-${suffix}` });
	analysisRid = (await analysis.json()).rid;
	const workbook = await call(owner, "POST", "/hubble-server/api/insight/workbook/create", { name: `reads-${suffix}`, parentRid: project, workbook: { analysisTabs: [] } });
	workbookRid = (await workbook.json()).workbookRid;
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("a viewer can ask which permissions and markings a resource has", async () => {
	const base = "/monocle/api/permissions";
	for (const operation of ["containers", "data"]) {
		const response = await call(viewer, "POST", `${base}/${operation}`, { rids: [project] });
		expect(response.status).toBe(200);
		expect((await response.json()).permissions[project]).toBe("VIEW");
	}
	for (const operation of ["markings", "markings-with-changes", "operations-with-changes", "operations-with-changes/shared"])
		expect((await call(viewer, "POST", `${base}/${operation}`, { rids: [project], operations: ["compass:view", "compass:edit"] })).status).toBe(200);
	expect((await call(outsider, "POST", `${base}/data`, { rids: [project] })).status).toBe(403);
});

test("a viewer can resolve and search versions of a model but not add one", async () => {
	const base = `/models/api/model/${modelRid}`;
	const resolved = await call(viewer, "PUT", `${base}/resolved-branch`, { branches: ["feature", "master"] });
	expect(resolved.status).toBe(200);
	expect((await resolved.json()).modelVersionRidAndBranch).toEqual({ modelVersionRid: versionRid, branch: "master" });
	const found = await call(viewer, "PUT", "/models/api/model/model-version-search", { modelRid, branch: "master" });
	expect(found.status).toBe(200);
	expect((await found.json()).rid).toBe(versionRid);
	expect((await call(viewer, "PUT", `/models/api/model/${versionRid}/usage`, { modelRid })).status).toBe(200);
	expect((await call(viewer, "POST", `${base}/versions`, { branch: "master" })).status).toBe(403);
	expect((await call(outsider, "PUT", `${base}/resolved-branch`, { branches: ["master"] })).status).toBe(403);
	expect((await call(outsider, "PUT", "/models/api/model/model-version-search", { modelRid })).status).toBe(403);
});

test("a viewer can open the history and join the session of an analysis but not save it", async () => {
	const base = "/quiver/api/analysis/v1";
	const history = await call(viewer, "POST", `${base}/analysisHistory/${analysisRid}`, { size: 10 });
	expect(history.status).toBe(200);
	expect((await history.json()).history).toHaveLength(1);
	const session = await call(viewer, "POST", `${base}/session/${analysisRid}`, {});
	expect(session.status).toBe(200);
	expect((await session.json()).map((entry: { user: { id: string } }) => entry.user.id)).toContain(viewer.id);
	expect((await call(viewer, "POST", `${base}/update/${analysisRid}`, { value: "{}" })).status).toBe(403);
	expect((await call(outsider, "POST", `${base}/analysisHistory/${analysisRid}`, {})).status).toBe(403);
	expect((await call(outsider, "POST", `${base}/session/${analysisRid}`, {})).status).toBe(403);
});

test("a viewer can list container profiles for a project but not import one", async () => {
	const base = "/spark-configuration-service/api/profiles";
	const listed = await call(viewer, "POST", `${base}/containers`, { projectRid: project });
	expect(listed.status).toBe(200);
	const [profile] = await listed.json();
	expect(profile.isImported).toBe(false);
	expect((await call(viewer, "POST", `${base}/importContainer`, { projectRid: project, profileName: profile.name })).status).toBe(403);
	expect((await call(outsider, "POST", `${base}/containers`, { projectRid: project })).status).toBe(403);
});

test("a viewer keeps private stashes of a workbook they cannot save", async () => {
	const base = "/hubble-server/api/insight/workbook-stash";
	const context = { branch: { type: "default" }, saved: { savedWorkbookRid: workbookRid, parentWorkbookVersion: 0 } };
	const saved = await call(viewer, "POST", `${base}/save`, { tabs: [{ n: 1 }], metadata: { name: "mine" }, context });
	expect(saved.status).toBe(200);
	const { locator } = await saved.json();
	expect((await call(viewer, "POST", `${base}/update`, { locator, tabs: [{ n: 2 }], context })).status).toBe(200);
	expect((await (await call(viewer, "POST", `${base}/load`, { locator, callerBranch: { type: "default" } })).json()).tabs).toEqual([{ n: 2 }]);
	expect((await call(viewer, "POST", `${base}/recents/by-workbook/drop`, { workbookRids: [workbookRid] })).status).toBe(200);
	expect((await call(viewer, "POST", `${base}/load`, { locator })).status).toBe(404);
	expect((await call(outsider, "POST", `${base}/save`, { tabs: [], context })).status).toBe(403);
	expect((await call(viewer, "POST", `/hubble-server/api/insight/workbook/${workbookRid}/update`, { workbookTabUpdates: [], parentWorkbookVersion: 0, newWorkbookVersion: 1 })).status).toBe(403);
});
