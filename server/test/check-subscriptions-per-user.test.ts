import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let owner: CurrentUser;
let viewer: CurrentUser;
let outsider: CurrentUser;
const project = `ri.compass.main.folder.a17-${suffix}`;
const datasetRid = `ri.foundry.main.dataset.a17-${suffix}`;

const as = (user: { id: string; username: string }): CurrentUser => ({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false });
const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 599 }));
};
const read = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const response = await call(user, method, path, data);
	expect(response.status).toBe(200);
	return response.json();
};

let checkRid = "";
const base = "/data-health/api/notifications";

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	owner = as(await createUser({ username: `a17-owner-${suffix}`, isAdmin: false }));
	viewer = as(await createUser({ username: `a17-viewer-${suffix}`, isAdmin: false }));
	outsider = as(await createUser({ username: `a17-outsider-${suffix}`, isAdmin: false }));
	const now = new Date().toISOString();
	resources.push({ rid: project, name: `a17-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: now, updatedAt: now });
	resources.push({ rid: datasetRid, name: `a17-${suffix}`, type: "dataset", parent: project, createdBy: owner.id, createdAt: now, updatedAt: now });
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
	checkRid = await read(owner, "POST", "/data-health/api/checks/v2", {
		checkName: "freshness",
		participants: [{ datasetRid, branchId: "master", columnNames: [] }],
	});
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const severityOf = async (user: CurrentUser) => (await read(user, "POST", `${base}/subscribed/permission`, [checkRid]))[checkRid];

test("a subscription belongs to the user who made it", async () => {
	await read(owner, "POST", `${base}/subscribe/${encodeURIComponent(checkRid)}?severity=CRITICAL`);
	expect(await severityOf(owner)).toBe("CRITICAL");
	expect(await severityOf(viewer)).toBe("none");
	expect((await read(viewer, "POST", `${base}/subscribed/all`)).checks).toEqual({});
	expect((await read(owner, "POST", `${base}/subscribed/all`)).checks).toEqual({ [checkRid]: "CRITICAL" });
	await read(viewer, "POST", `${base}/subscribe/${checkRid}?severity=MODERATE`);
	expect(await severityOf(owner)).toBe("CRITICAL");
	await read(viewer, "POST", `${base}/unsubscribe/${checkRid}`);
	expect(await severityOf(viewer)).toBe("none");
	expect(await severityOf(owner)).toBe("CRITICAL");
	expect((await read(viewer, "POST", `${base}/subscribed/users?severity=CRITICAL`, [checkRid]))[checkRid]).toEqual([owner.id]);
});

test("a subscription made by an owner reaches the subscribed user and can be withdrawn", async () => {
	await read(owner, "POST", `${base}/subscribe/users/${checkRid}/v2`, { severity: "MODERATE", usersAndGroupsToSubscribe: { users: [viewer.id], groups: [] } });
	expect(await severityOf(viewer)).toBe("MODERATE");
	await read(owner, "POST", `${base}/unsubscribe/users/${checkRid}/v2`, { usersAndGroupsToUnsubscribe: { users: [viewer.id], groups: [] } });
	expect(await severityOf(viewer)).toBe("none");
});

test("subscribers of a check on an unreadable dataset stay hidden", async () => {
	await read(owner, "POST", `${base}/subscribe/${checkRid}?severity=CRITICAL`);
	expect((await read(outsider, "POST", `${base}/subscribed/users?severity=CRITICAL`, [checkRid]))[checkRid]).toEqual([]);
	expect((await read(outsider, "POST", `${base}/subscribed/users/v2`, { checkRids: [checkRid], severity: "CRITICAL" })).subscribedUsersAndGroups[checkRid]).toEqual({ users: [], groups: [] });
	expect((await read(viewer, "POST", `${base}/subscribed/users/v2`, { checkRids: [checkRid], severity: "CRITICAL" })).subscribedUsersAndGroups[checkRid].users).toEqual([owner.id]);
});

test("subscription management on a monitoring view follows write access to the view", async () => {
	const view = await read(owner, "POST", "/data-health/api/monitoring/views", { name: `a17-${suffix}`, parentFolderRid: project });
	const path = `${base}/manage/permission?monitoringViewRid=${view.monitoringViewRid}`;
	expect(await read(owner, "GET", path)).toBe(true);
	expect((await call(outsider, "GET", path)).status).toBe(403);
	expect(await read(viewer, "GET", path)).toBe(false);
	expect(await read(fallbackUser, "GET", `${base}/manage/permission?monitoringViewRid=missing`)).toBe(false);
});
