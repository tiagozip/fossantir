import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.sh-${suffix}`;
const dataset = `ri.foundry.main.dataset.sh-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let owner: CurrentUser;
let viewer: CurrentUser;
let outsider: CurrentUser;

const as = (user: { id: string; username: string }): CurrentUser => ({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false });
const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 501 }));
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const [o, v, x] = await Promise.all(["owner", "viewer", "outsider"].map((name) => createUser({ username: `sh-${name}-${suffix}`, isAdmin: false })));
	owner = as(o);
	viewer = as(v);
	outsider = as(x);
	setOrganizationMembers(createOrganization(`sh-a-${suffix}`).rid, [o.id, v.id]);
	setOrganizationMembers(createOrganization(`sh-b-${suffix}`).rid, [x.id]);
	const stamp = new Date().toISOString();
	resources.push({ rid: project, name: `sh-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: o.id, createdAt: stamp, updatedAt: stamp });
	resources.push({ rid: dataset, name: `shd-${suffix}`, type: "dataset", parent: project, createdBy: o.id, createdAt: stamp, updatedAt: stamp });
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: o.id } },
		{ role: "compass:view", principal: { type: "USER", id: v.id } },
	];
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("lineage settings neither expose nor reset the refresh state", async () => {
	const refreshed = await (await call(fallbackUser, "GET", "/monocle/api/refresh")).json();
	const settings = { version: "V1", layout: suffix };
	expect((await call(fallbackUser, "PUT", "/monocle/api/settings", { settings })).status).toBe(204);
	expect(await (await call(fallbackUser, "GET", "/monocle/api/refresh/status")).json()).toEqual(refreshed);
	await call(fallbackUser, "GET", "/monocle/api/refresh");
	expect(await (await call(fallbackUser, "GET", "/monocle/api/settings")).json()).toEqual({ settings });
});

test("a viewer reads lineage sources", async () => {
	expect((await call(viewer, "POST", "/monocle/api/links/source", { resourceIdentifiers: [dataset] })).status).toBe(200);
	expect((await call(outsider, "POST", "/monocle/api/links/source", { resourceIdentifiers: [dataset] })).status).toBe(404);
});

test("a viewer's visits land in their own history", async () => {
	expect((await call(viewer, "POST", `/compass/api/user-history/recently-viewed/${dataset}`)).status).toBe(200);
	expect((await call(viewer, "POST", "/compass/api/user-history/batch/recently-viewed", [dataset])).status).toBe(200);
	const rids = async (user: CurrentUser) => (await (await call(user, "GET", "/compass/api/user-history/recently-viewed")).json()).map((entry: { rid: string }) => entry.rid);
	expect(await rids(viewer)).toEqual([dataset]);
	expect(await rids(owner)).toEqual([]);
	expect((await call(outsider, "POST", `/compass/api/user-history/recently-viewed/${dataset}`)).status).toBe(404);
});

test("view counts count every visit of the caller", async () => {
	const event = { type: "viewEvent", viewEvent: { resourceRid: dataset, userId: viewer.id } };
	expect((await call(viewer, "POST", "/people/api/eventsink/create-events", { createEventRequests: [event, event, event] })).status).toBe(204);
	const counts = async (user: CurrentUser, path: string) => (await call(user, "POST", `/people/api/personal/${path}`, { resourceRids: [dataset] })).json();
	expect(await counts(viewer, "get-resource-view-counts")).toEqual({ resourceViewCounts: { [dataset]: 3 } });
	expect(await counts(viewer, "get-resource-kind-view-counts")).toEqual({ resourceKindViewCounts: { "foundry:dataset": 3 } });
	expect(await counts(owner, "get-resource-view-counts")).toEqual({ resourceViewCounts: { [dataset]: 0 } });
});
