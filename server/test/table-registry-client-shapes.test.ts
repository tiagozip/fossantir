import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources, schemas } from "../lib/store";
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

const typeId = `a17-${suffix}`;
const base = "/phonograph2/api";
const tableRid = `ri.phonograph2-objects.main.table.${typeId}`;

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
	schemas.push({ datasetRid, branchId: "master", fields: [{ name: "id", type: "STRING", nullable: false }] });
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("dataset lookups answer the ontology entity list and drop unregistered types", async () => {
	const lookup = async (user: CurrentUser) => (await read(user, "POST", `${base}/objects/registry/bulk/datasets`, { datasetRidAndBranchIds: [{ datasetRid, branchId: "other" }, { datasetRid, branchId: "master" }] })).ontologyEntityIds;
	const versions = async () => Object.keys((await read(owner, "GET", `${base}/objects/registry/ontology/all`)).partialObjectTypeVersions);
	expect(await lookup(owner)).toEqual([null, { type: "objectTypeId", objectTypeId: typeId }]);
	expect(await versions()).toContain(typeId);
	expect((await call(viewer, "DELETE", `${base}/objects/registry/objectTypes/${typeId}`)).status).toBe(403);
	expect((await call(owner, "DELETE", `${base}/objects/registry/objectTypes/${typeId}`)).status).toBe(204);
	expect(await lookup(owner)).toEqual([null, null]);
	expect(await versions()).not.toContain(typeId);
	expect(await read(owner, "POST", `${base}/objects/registry/bulk/objectTypes/usageMetadata`, [typeId])).toEqual({});
	expect((await call(outsider, "POST", `${base}/objects/registry/bulk/datasets`, { datasetRidAndBranchIds: [{ datasetRid, branchId: "master" }] })).status).toBe(403);
	expect((await call(owner, "POST", `${base}/objects/registry/objectTypes/${typeId}`)).status).toBe(200);
	expect(await lookup(owner)).toEqual([null, { type: "objectTypeId", objectTypeId: typeId }]);
});

test("reindex management is keyed by table and reports who may manage", async () => {
	const manage = async (user: CurrentUser) => (await read(user, "POST", `${base}/reindexJob/bulk/manage/tables`, { tableRids: [tableRid] })).reindexJobManagementInformationByTableRid[tableRid];
	expect((await manage(owner)).canManage).toBe(true);
	expect((await manage(viewer)).canManage).toBe(false);
	expect(await manage(outsider)).toBeUndefined();
	expect((await call(viewer, "POST", `${base}/reindexJob/tables/${tableRid}/manage`, { enableSchedule: false })).status).toBe(403);
	await read(owner, "POST", `${base}/reindexJob/tables/${tableRid}/manage`, { enableSchedule: false });
	expect((await manage(owner)).reindexJobsAreTriggeredAutomatically).toBe(false);
});

test("a reindex run becomes the most recent job", async () => {
	const startedAt = Date.now();
	await read(owner, "POST", `${base}/reindexJob/tables/${tableRid}`);
	const info = await read(owner, "GET", `${base}/reindexJob/tables/${tableRid}`);
	expect(Date.parse(info.mostRecentlyStartedReindexJob.finishTime)).toBeGreaterThanOrEqual(startedAt);
	expect(Date.parse(info.mostRecentSuccessfulReindexJob.finishTime)).toBeGreaterThanOrEqual(startedAt);
});
