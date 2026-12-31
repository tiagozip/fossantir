import { beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { buildRuns } from "../lib/build-runs";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources, schemas } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const base = "/time-series-catalog/api/v3/syncs";
const datasetRid = `ri.foundry.main.dataset.sync-client-${suffix}`;
let owner: CurrentUser;
let other: CurrentUser;

const call = (user: CurrentUser, method: string, path: string, data?: unknown) =>
	userContext.run(user, async () => {
		const url = new URL(`http://localhost${base}${path}`);
		const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
		const response = await dispatch(req, url, url.pathname);
		if (!response) throw new Error(`unhandled ${method} ${path}`);
		return { status: response.status, data: response.status === 204 ? null : await response.json() };
	});

beforeAll(async () => {
	await loadServices();
	const as = (user: { id: string; username: string }): CurrentUser => ({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false });
	owner = as(await createUser({ username: `sync-owner-${suffix}` }));
	other = as(await createUser({ username: `sync-other-${suffix}` }));
	const now = new Date().toISOString();
	resources.push({ rid: datasetRid, name: `readings ${suffix}`, type: "dataset", parent: null, createdBy: owner.id, createdAt: now, updatedAt: now });
	schemas.push({ datasetRid, branchId: "master", fields: [{ name: "series", type: "STRING", nullable: false }, { name: "at", type: "LONG", nullable: false }, { name: "value", type: "DOUBLE", nullable: false }] });
});

test("allowed sync types of a dataset use the field and names the sync editor reads", async () => {
	expect((await call(owner, "GET", `/allowedSyncTypes/${datasetRid}`)).data).toEqual({ allowedSyncInputs: ["ON_DEMAND"] });
});

test("a saved sync returns the settings the editor sent", async () => {
	const { data: created } = await call(owner, "POST", "/create", { name: `meter ${suffix}` });
	const input = { id: datasetRid, seriesIdColumn: "series", valueColumn: "value", timeColumn: { type: "longType", longType: { name: "at", timeUnit: "MILLISECONDS" } }, shouldWriteToCacheDuringSyncRun: true };
	const update = {
		type: "dataset",
		dataset: {
			previousVersion: 1,
			updateInputs: { type: "replace", replace: { type: "hydrated", hydrated: [input] } },
			updateAdditionalResources: { type: "replace", replace: [datasetRid] },
			updateAssumedMarkings: { type: "replace", replace: ["marking"] },
			indexDatasetViewInputs: { type: "replace", replace: true },
			updateSparkProfiles: { type: "replace", replace: [] },
			isScheduleEnabled: true,
		},
	};
	expect((await call(owner, "POST", `/${created.syncId}/update`, update)).status).toBe(200);
	const { dataset } = (await call(owner, "GET", `/${created.syncId}/latest`)).data.configuration;
	expect(dataset.additionalResources).toEqual([datasetRid]);
	expect(dataset.assumedMarkings).toEqual(["marking"]);
	expect(dataset.indexDatasetViewInputs).toBe(true);
	expect(dataset.inputs).toEqual({ type: "hydrated", hydrated: [input] });
	expect((await call(owner, "GET", `/info/${created.syncId}`)).data.isScheduleEnabled).toBe(true);
	expect((await call(owner, "POST", `/${created.syncId}/update`, { type: "dataset", dataset: { previousVersion: 2, isScheduleEnabled: false } })).status).toBe(200);
	const info = (await call(owner, "GET", `/info/${created.syncId}`)).data;
	expect(info.isScheduleEnabled).toBe(false);
	expect(info.sync.configuration.dataset.additionalResources).toEqual([datasetRid]);
	expect(info.sync.configuration.dataset.inputs.type).toBe("hydrated");
});

test("a sync without extra resources still lists them as an array", async () => {
	const { data: created } = await call(owner, "POST", "/create", { name: `plain ${suffix}` });
	await call(owner, "PUT", `/${created.syncId}`, { type: "streaming", streaming: { isScheduleEnabled: false } });
	expect((await call(owner, "GET", `/${created.syncId}/latest`)).data.configuration.streaming.additionalResources).toEqual([]);
});

test("running a sync reports the build it created", async () => {
	const { data: created } = await call(owner, "POST", "/create", { name: `run ${suffix}` });
	const { data: run } = await call(owner, "POST", `/${created.syncId}/runs/create`, { buildType: "DEFAULT" });
	const build = buildRuns.find((item) => item.buildRid === run.createdBuild.buildRid);
	expect(build).toMatchObject({ jobRid: run.createdBuild.jobRid, datasetRid: created.syncId, status: "FAILED" });
});

test("a preallocated sync can only be created once, by the user who reserved it", async () => {
	const { data: syncId } = await call(owner, "GET", "/preallocate");
	expect((await call(other, "POST", "/create-preallocated", { syncId, name: "taken" })).status).toBe(403);
	expect((await call(owner, "POST", "/create-preallocated", { syncId, name: "mine" })).status).toBe(200);
	expect((await call(owner, "PUT", `/${syncId}`, { type: "dataset", dataset: { isScheduleEnabled: true } })).data.version).toBe(2);
	expect((await call(owner, "POST", "/create-preallocated", { syncId, name: "again" })).status).toBe(409);
	expect((await call(owner, "GET", `/${syncId}/latest`)).data).toMatchObject({ name: "mine", version: 2 });
	expect((await call(owner, "POST", "/create-preallocated", { syncId: datasetRid, name: "dataset" })).status).toBe(409);
	expect((await call(owner, "POST", "/create-preallocated", { syncId: `ri.time-series-catalog.main.sync.${crypto.randomUUID()}`, name: "unreserved" })).status).toBe(400);
});
