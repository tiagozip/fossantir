import { beforeAll, expect, test } from "bun:test";
import { createOrganization, operationFor, READ, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { resources, transactions } from "../lib/store";
import { conjureRequest } from "./helpers/conjure-request";

const suffix = crypto.randomUUID().slice(0, 8);
const datasetName = `tenant-scope-${suffix}`;
const datasetRid = `ri.foundry.main.dataset.${datasetName}`;
let alice: CurrentUser;
let bob: CurrentUser;
let aliceOrg: string;
let bobOrg: string;

const as = (user: CurrentUser, method: string, path: string, body?: unknown) =>
	userContext.run(user, () => conjureRequest(method, path, body));
const value = async (response: Response) => {
	expect(response.status).toBe(200);
	return response.json();
};
const member = async (name: string) => {
	const { id, username } = await createUser({ username: `${name}-${suffix}`, isAdmin: false });
	return { id, username, displayName: username, email: "", isAdmin: false } as CurrentUser;
};

beforeAll(async () => {
	alice = await member("scope-alice");
	bob = await member("scope-bob");
	aliceOrg = createOrganization(`scope-a-${suffix}`).rid;
	bobOrg = createOrganization(`scope-b-${suffix}`).rid;
	setOrganizationMembers(aliceOrg, [alice.id]);
	setOrganizationMembers(bobOrg, [bob.id]);
	const stamp = new Date().toISOString();
	resources.push({ rid: datasetRid, name: datasetName, type: "dataset", parent: "ri.compass.main.folder.0", createdBy: bob.id, createdAt: stamp, updatedAt: stamp });
	transactions.push({ rid: `ri.foundry-catalog.main.transaction.${suffix}`, datasetRid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: stamp, closedAt: stamp });
});

test("organization preferences are only managed and read by that organization", async () => {
	const administrator = { ...alice, roles: ["organization-administrator"] };
	const setting = { defaultValue: { type: "string", string: "dark" }, groupRules: [] };
	const change = { crossApp: [{ preferenceId: "theme", setting }] };
	const base = "/backpack-rest/api/organization-preferences";
	expect((await as(administrator, "PUT", `${base}/${bobOrg}`, change)).status).toBe(403);
	expect(await value(await as(bob, "POST", `${base}/${bobOrg}/cross-app`, {}))).toEqual({ settings: {} });
	expect((await as(administrator, "PUT", `${base}/${aliceOrg}`, change)).status).toBe(200);
	expect(await value(await as(alice, "POST", `${base}/${aliceOrg}/cross-app`, {}))).toEqual({ settings: { theme: setting } });
	expect((await as(bob, "POST", `${base}/${aliceOrg}/cross-app`, {})).status).toBe(403);
	expect((await as(bob, "POST", `${base}/${aliceOrg}/apps`, {})).status).toBe(403);
});

test("email sentinel rules stay inside the administrator's organization", async () => {
	const administrator = { ...alice, isAdmin: true };
	expect((await as(administrator, "POST", `/email-service/api/sentinel/${bobOrg}`, "blocked")).status).toBe(403);
	expect((await as(administrator, "GET", `/email-service/api/sentinel/${bobOrg}`)).status).toBe(403);
	const rule = await value(await as(administrator, "POST", `/email-service/api/sentinel/${aliceOrg}`, "allowed"));
	expect(await value(await as(administrator, "GET", `/email-service/api/sentinel/${aliceOrg}`))).toEqual([rule]);
	expect((await as(alice, "GET", `/email-service/api/sentinel/${aliceOrg}`)).status).toBe(403);
});

test("extracts of an unreadable dataset stay hidden and keep their creator", async () => {
	const base = "/magritte-coordinator/api/extract-store";
	const sourceId = `ri.magritte.main.source.${suffix}`;
	const rid = await value(await as(bob, "POST", `${base}/extract`, { sourceId, datasetId: datasetRid, extractName: "private", extractConfig: { table: "salaries" } }));
	expect((await value(await as(fallbackUser, "POST", `${base}/extracts/metadata`, [rid])))[rid]).toMatchObject({ created: { userId: bob.id }, lastModified: { userId: bob.id } });
	const reads: [string, string, unknown?][] = [
		["GET", "/extracts"],
		["POST", "/extracts/bulk", [rid]],
		["POST", "/extracts/metadata", [rid]],
		["POST", "/extract/history", { extractId: rid }],
		["POST", "/extracts/page", { sourceId }],
		["GET", "/extracts/source"],
		["POST", "/extracts/source", [sourceId]],
	];
	for (const [method, path, body] of reads) {
		expect(await (await as(bob, method, `${base}${path}`, body)).text()).toContain(rid);
		expect(await (await as(alice, method, `${base}${path}`, body)).text()).not.toContain(rid);
	}
	expect(await value(await as(bob, "POST", `${base}/extracts/count`, [sourceId]))).toEqual({ [sourceId]: 1 });
	expect(await value(await as(alice, "POST", `${base}/extracts/count`, [sourceId]))).toEqual({ [sourceId]: 0 });
	expect((await as(bob, "GET", `${base}/extract/${rid}`)).status).toBe(200);
	expect((await as(alice, "GET", `${base}/extract/${rid}`)).status).toBe(404);
});

test("code check results follow the access of the job's dataset", async () => {
	const base = "/data-health/api/code-checks/results";
	const jobRid = `ri.foundry.main.job.${datasetName}-seed`;
	const runRid = `ri.data-health.main.code-check-run.${suffix}`;
	const publish = (user: CurrentUser, status: string, run = runRid) => as(user, "POST", `${base}/registrationRid/registration/jobRid/${jobRid}`, { runRid: run, status, definitions: [], results: [] });
	expect((await publish(bob, "PASSED")).status).toBe(200);
	expect([403, 404]).toContain((await publish(alice, "FAILED")).status);
	expect((await value(await as(bob, "POST", `${base}/batch/jobs`, { jobRids: [jobRid] }))).latestRunResultsByJob[jobRid].status).toBe("PASSED");
	expect(await value(await as(alice, "POST", `${base}/batch/jobs`, { jobRids: [jobRid] }))).toEqual({ latestRunResultsByJob: {} });
	expect(await value(await as(alice, "POST", `${base}/batch/runs`, { runRids: [runRid] }))).toEqual({ resultsByRun: {} });
	expect((await value(await as(alice, "POST", `${base}/batch/jobs/summaries`, { jobRids: [jobRid] }))).latestRunSummariesByJob[jobRid]?.total ?? 0).toBe(0);
	expect((await as(alice, "GET", `${base}/runRid/${runRid}`)).status).toBe(404);
	expect((await as(bob, "GET", `${base}/runRid/${runRid}`)).status).toBe(200);
});

test("job statistics and driver logs are not invented for unknown runs", async () => {
	const base = "/job-tracker/api";
	const known = `ri.foundry.main.job.${datasetName}-seed`;
	const unknown = `ri.foundry.main.job.missing-${suffix}`;
	const { jobStats } = await value(await as(bob, "POST", `${base}/stats/jobs`, { jobSpecIds: [known, unknown] }));
	expect(Object.keys(jobStats)).toEqual([known]);
	expect((await value(await as(bob, "GET", `${base}/stats/builds/ri.foundry.main.build.missing-${suffix}`))).estimatedDuration).toBeUndefined();
	const log = await as(bob, "POST", `${base}/jobs/driverLog`, { datasetRid, transactionRid: `ri.foundry-catalog.main.transaction.missing-${suffix}`, logType: "DRIVER" });
	expect(log.status).toBe(404);
});

test("workspace search fills its page with workspaces and recents the caller can see", async () => {
	const base = "/carbon-server/api/configuration";
	const title = `scope ${suffix}`;
	const create = async (user: CurrentUser) =>
		(await value(await as(user, "POST", `${base}/workspaces/create`, { displayMetadata: { title } }))).workspace.rid as string;
	const foreign = [await create(bob), await create(bob), await create(bob)];
	const mine = [await create(alice), await create(alice), await create(alice)];
	const later = new Date(Date.now() + 60_000).toISOString();
	for (let index = 0; index < 8; index++)
		resources.push({ rid: `ri.foundry.main.dataset.recent-${index}-${suffix}`, name: `recent-${index}`, type: "dataset", parent: "ri.compass.main.folder.0", createdBy: bob.id, createdAt: later, updatedAt: later });
	const search = async (user: CurrentUser) => value(await as(user, "POST", `${base}/workspaceV2/search`, { query: { keywords: title, limit: 3 } }));
	const found = await search(alice);
	expect(found.results.map(({ rid }: { rid: string }) => rid).sort()).toEqual(mine.sort());
	expect(found.recents).toHaveLength(8);
	expect((await search(bob)).results.map(({ rid }: { rid: string }) => rid).sort()).toEqual(foreign.sort());
});

test("loading submission check history is a read", () => {
	expect(operationFor("POST", "/foundry-ml/api/objectives/v1/objective/ri.a.b.c.d/submissions/checks/v2")).toBe(READ);
	expect(operationFor("POST", "/foundry-ml/api/objectives/v1/objective/ri.a.b.c.d/checks/v2")).not.toBe(READ);
});
