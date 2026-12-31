import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { type Resource, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const folderRid = `ri.compass.main.folder.cg-${suffix}`;
const datasetRid = `ri.foundry.main.dataset.cg-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let owner: CurrentUser;
let viewer: CurrentUser;
let peer: CurrentUser;

const member = async (name: string): Promise<CurrentUser> => {
	const { id, username } = await createUser({ username: `${name}-${suffix}`, isAdmin: false });
	return { id, username, displayName: username, email: "", isAdmin: false };
};

const call = async (user: CurrentUser, method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: payload === undefined ? undefined : JSON.stringify(payload) });
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	const text = await response.text();
	return { status: response.status, data: text ? JSON.parse(text) : undefined };
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	owner = await member("cg-owner");
	viewer = await member("cg-viewer");
	peer = await member("cg-peer");
	setOrganizationMembers(createOrganization(`cg-org-${suffix}`).rid, [owner.id, viewer.id, peer.id]);
	const stamp = new Date().toISOString();
	const common = { createdBy: owner.id, createdAt: stamp, updatedAt: stamp };
	resources.push(
		{ ...common, rid: folderRid, name: `cg-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0" } as Resource,
		{ ...common, rid: datasetRid, name: "readings", type: "dataset", parent: folderRid } as Resource,
	);
	state.roleGrants[folderRid] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("checks are listed only to people who can read the dataset they watch", async () => {
	const base = "/data-health/api/checks/v2";
	const agentRid = `ri.agent.main.agent.${suffix}`;
	const scheduleRid = `ri.scheduler.main.schedule.${suffix}`;
	const { data: rid } = await call(owner, "POST", base, { checkName: "freshness", participants: [{ datasetRid, branchId: "master", columnNames: [] }], subjects: [{ agentRid }], schedule: { scheduleRid } });

	for (const reader of [owner, viewer]) {
		expect((await call(reader, "GET", `${base}/${rid}`)).data.checkRid).toBe(rid);
		expect(Object.keys((await call(reader, "POST", `${base}/bulk/get`, [rid])).data)).toEqual([rid]);
		expect((await call(reader, "GET", `${base}/by-agent/${agentRid}`)).data).toHaveLength(1);
		expect((await call(reader, "POST", `${base}/by-schedule/bulk`, [scheduleRid])).data[scheduleRid]).toEqual([rid]);
	}

	expect((await call(peer, "GET", `${base}/${rid}`)).status).toBe(404);
	expect((await call(peer, "POST", `${base}/bulk/get`, [rid])).data).toEqual({});
	expect((await call(peer, "GET", `${base}/by-agent/${agentRid}`)).data).toEqual([]);
	expect((await call(peer, "GET", `${base}/by-schedule/${scheduleRid}`)).data).toEqual([]);
	expect((await call(peer, "POST", `${base}/by-schedule/bulk`, [scheduleRid])).data[scheduleRid]).toEqual([]);
	expect((await call(peer, "POST", `${base}/reindex/${rid}`)).status).toBe(404);
	expect((await call(owner, "POST", `${base}/reindex/${rid}`)).status).toBe(200);
});

const graph = { graphNodes: [{ id: "a" }], datasetBranchConfiguration: { branch: "master", fallbackBranches: [] } };

test("a shared graph link can be opened by others but only its author can save over it", async () => {
	const shared = (await call(owner, "POST", "/monocle/api/graph/v3/quick-save", graph)).data;
	expect((await call(owner, "GET", `/monocle/api/graph/v3/${shared.rid}`)).data.canWrite).toBe(true);
	expect((await call(peer, "GET", `/monocle/api/graph/v3/${shared.rid}`)).data).toMatchObject({ rid: shared.rid, canWrite: false });
	expect((await call(peer, "GET", `/monocle/api/graph/writePermission/${shared.rid}`)).data).toBe(false);
	const stolen = await call(peer, "POST", "/monocle/api/graph/v3", { rid: shared.rid, name: "stolen", graph, force: true });
	expect(stolen.status).toBe(403);
	expect((await call(owner, "GET", `/monocle/api/graph/v3/${shared.rid}`)).data).toMatchObject({ name: "Shared graph", version: shared.version });
});

test("canWrite on a saved graph follows the viewer's role", async () => {
	const saved = (await call(owner, "POST", "/monocle/api/graph/v3", { name: `graph-${suffix}`, parentFolder: folderRid, graph })).data;
	expect((await call(owner, "GET", `/monocle/api/graph/v3/${saved.rid}`)).data.canWrite).toBe(true);
	expect((await call(viewer, "GET", `/monocle/api/graph/v3/${saved.rid}`)).data.canWrite).toBe(false);
});

test("dashboard export configurations belong to a readable analysis", async () => {
	const { data: analysisId } = await call(owner, "POST", `/contour/api/analyses/create-analysis/v3?name=exports&parentFolderId=${folderRid}`);
	const rid = analysisId.rid;
	const config = { type: "pdfV1", pdfV1: { orientation: "LANDSCAPE", overrides: { boardStateOverrides: {}, parameterMap: { parameters: {} } }, timezone: "UTC" } };
	const { data: exportRid } = await call(owner, "POST", `/contour/api/dashboard/export/${rid}`, config);
	const path = `/contour/api/dashboard/export/configuration/${exportRid}`;
	expect((await call(owner, "GET", path)).data).toEqual(config);
	expect((await call(viewer, "GET", path)).status).toBe(200);
	expect((await call(peer, "GET", path)).status).toBeOneOf([403, 404]);
	expect((await call(owner, "GET", "/contour/api/dashboard/export/configuration/ri.contour.main.dashboard-export.none")).status).toBe(404);
	expect((await call(owner, "POST", "/contour/api/dashboard/export/ri.contour.main.analysis.none", config)).status).toBe(404);
});
