import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { type Resource, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const folderRid = `ri.compass.main.folder.sj-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let owner: CurrentUser;
let viewer: CurrentUser;
let outsider: CurrentUser;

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
	owner = await member("sj-owner");
	viewer = await member("sj-viewer");
	outsider = await member("sj-outsider");
	setOrganizationMembers(createOrganization(`sj-org-${suffix}`).rid, [owner.id, viewer.id]);
	const stamp = new Date().toISOString();
	resources.push({ rid: folderRid, name: `sj-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: stamp, updatedAt: stamp } as Resource);
	state.roleGrants[folderRid] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const versioned = "/opus-server/api/scenario/v2/versioned";
const saveTemporary = "/opus-server/api/scenarios/v2/versioned/temporary/save";

test("a temporary scenario belongs to whoever created it", async () => {
	const { data } = await call(owner, "POST", "/opus-server/api/scenarios/v2/versioned/temporary", { actions: [] });
	const path = `${versioned}/${data.versionedScenarioRid}`;
	for (const other of [viewer, outsider]) {
		expect((await call(other, "GET", path)).status).toBe(404);
		expect((await call(other, "POST", path, { actions: [{ type: "injected" }] })).status).toBe(404);
		expect((await call(other, "POST", saveTemporary, { versionedScenarioRid: data.versionedScenarioRid, name: "stolen" })).status).toBe(404);
	}
	expect((await call(owner, "GET", path)).data.versionedScenario).toMatchObject({ latest: data.scenarioRid, temporary: true });
	expect((await call(owner, "POST", path, { actions: [] })).status).toBe(200);
});

test("a saved scenario follows the permissions of its folder", async () => {
	const { data } = await call(owner, "POST", "/opus-server/api/scenarios/v2/versioned", { name: "plan", parentRid: folderRid, actions: [] });
	const path = `${versioned}/${data.versionedScenarioRid}`;
	expect((await call(viewer, "GET", path)).data.versionedScenario.latest).toBe(data.scenarioRid);
	expect((await call(viewer, "POST", path, { actions: [{ type: "injected" }] })).status).toBe(403);
	expect((await call(viewer, "POST", saveTemporary, { versionedScenarioRid: data.versionedScenarioRid, name: "renamed" })).status).toBe(403);
	expect((await call(outsider, "GET", path)).status).toBe(404);
	expect((await call(owner, "GET", path)).data.versionedScenario).toMatchObject({ latest: data.scenarioRid, name: "plan" });
	expect((await call(viewer, "POST", "/opus-server/api/scenarios/v2/versioned", { name: "planted", parentRid: folderRid })).status).toBe(403);
});

test("compute module jobs are readable and cancellable only by people with access to the app", async () => {
	const base = "/contour-backend-multiplexer/api/module-group-multiplexer/jobs";
	const created = await call(owner, "POST", "/contour-backend-multiplexer/api/deployed-apps", { displayName: "jobs", parentFolderRid: folderRid });
	const { deployedAppRid } = created.data;
	const { data } = await call(owner, "POST", "/contour-backend-multiplexer/api/module-group-multiplexer/deployed-apps/jobs", { deployedAppRid, queryType: "add", query: { n: 1 } });
	expect((await call(owner, "GET", `${base}/${data.id}/status`)).data.type).toBe("queued");
	expect((await call(viewer, "GET", `${base}/${data.id}/status`)).data.type).toBe("queued");
	for (const [method, path, payload] of [
		["GET", `/${data.id}/status`],
		["GET", `/${data.id}/result`],
		["PUT", "/status/v2", { id: data.id }],
		["PUT", "/result/v3", { id: data.id }],
		["PUT", `/${data.id}/soft-cancel`],
		["DELETE", `/${data.id}`],
		["DELETE", "", { id: data.id }],
		["DELETE", "/v3", { id: data.id }],
	] as const) expect((await call(outsider, method, `${base}${path}`, payload)).status).toBeOneOf([403, 404]);
	expect((await call(viewer, "DELETE", `${base}/${data.id}`)).status).toBe(403);
	expect((await call(owner, "GET", `${base}/${data.id}/status`)).data.type).toBe("queued");
	expect((await call(owner, "DELETE", `${base}/${data.id}`)).status).toBeLessThan(300);
	expect((await call(owner, "GET", `${base}/${data.id}/status`)).data.type).toBe("canceled");
});
