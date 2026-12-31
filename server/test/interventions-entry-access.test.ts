import { afterAll, beforeAll, expect, test } from "bun:test";
import { kvSet } from "../db";
import { loadServices } from "../router";
import { reloadInterventionState } from "../services/interventions";
import { accessFixture } from "./access-fixture";

const fixture = await accessFixture("entries");
const { owner, other, admin, call, suffix } = fixture;
const privateProject = fixture.project("private", owner);
const secret = fixture.resource("dataset", "secret", privateProject, owner.id);
const otherProject = fixture.project("other", other);
const nested = fixture.resource("dataset", "nested", fixture.resource("compass-folder", "folder", otherProject, other.id), other.id);
const rid = `ri.interventions.main.intervention.${suffix}`;
const original = structuredClone(await reloadInterventionState());
const base = `/interventions/api/interventions/${rid}`;

beforeAll(async () => {
	await loadServices();
	await kvSet("interventions", "state", { ...original, interventions: [...original.interventions, { ...original.interventions[0], rid, key: suffix, entryType: "DATASET_AND_BRANCH", resources: [] }] });
	await reloadInterventionState();
	expect((await call(owner, "PUT", `${base}/resources`, { id: `${secret}:master`, compassRid: secret, assigneeIds: [owner.id] })).status).toBe(200);
});

afterAll(async () => {
	await kvSet("interventions", "state", original);
	await reloadInterventionState();
	fixture.cleanup();
});

const secretEntry = async () => (await call(owner, "GET", `${base}/resources/${secret}`)).data;

test("an entry on another user's dataset cannot be overwritten by naming a dataset the caller owns", async () => {
	const forged = { id: `${secret}:master`, compassRid: nested, status: "COMPLETE" };
	expect((await call(other, "PUT", `${base}/resources`, forged)).status).toBe(403);
	expect((await call(other, "PUT", `${base}/resources/batch`, { resources: [forged] })).status).toBe(403);
	expect(await secretEntry()).toMatchObject({ compassRid: secret, status: "PENDING" });
});

test("entries record the project that holds the dataset, not its folder", async () => {
	const saved = await call(other, "PUT", `${base}/resources`, { id: `${nested}:master`, compassRid: nested });
	expect(saved.data.projectRid).toBe(otherProject);
	const listed = await call(other, "POST", `${base}/resources/search`, { searchQuery: { projectRids: [otherProject] } });
	expect(listed.data.values.map((item: { id: string }) => item.id)).toEqual([`${nested}:master`]);
});

test("stats count only the entries the caller can read", async () => {
	for (const route of ["calculate", "search"]) {
		expect((await call(other, "POST", `${base}/stats/${route}`, {})).data.stats.numPendingResources.nonIgnored).toBe(1);
		expect((await call(admin, "POST", `${base}/stats/${route}`, {})).data.stats.numPendingResources.nonIgnored).toBe(2);
	}
	const ignored = await call(other, "PUT", `${base}/resources/ignored`, { idsToIgnore: [`${nested}:master`] });
	expect(ignored.data.stats.numPendingResources).toEqual({ nonIgnored: 0, ignored: 1 });
});

test("an empty bulk reassignment changes nothing", async () => {
	const result = await call(admin, "PUT", `${base}/resources/reassign`, { resourceIds: [], assignees: ["someone"] });
	expect(result.data.updated).toEqual([]);
	expect((await secretEntry()).assigneeIds).toEqual([owner.id]);
});
