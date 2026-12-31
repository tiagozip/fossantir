import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { buildRuns } from "../lib/build-runs";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.srm-${suffix}`;
const dataset = `ri.foundry.main.dataset.srm-${suffix}`;
const locator = `srm-job-${suffix}`;
const jobRid = `ri.foundry.main.job.${locator}`;

const as = (id: string, username: string): CurrentUser => ({ id, username, displayName: username, email: "", isAdmin: false });
let alice: CurrentUser;
let bob: CurrentUser;

const jstack = `"main" #1 prio=5 tid=0x1 nid=0x2 runnable
   java.lang.Thread.State: RUNNABLE
	at org.example.Secret.query(Secret.java:1)
`;

const at = (user: CurrentUser, method: string, path: string, body?: string, type = "text/plain") => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, body, headers: body === undefined ? {} : { "content-type": type } });
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) as Response);
};

const call = (user: CurrentUser, method: string, path: string, body?: string) =>
	at(user, method, `/spark-reporter/api/metrics${path}`, body);

const previousEnforce = process.env.FOSSANTIR_ENFORCE_AUTHZ;

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	const a = await createUser({ username: `srm-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `srm-bob-${suffix}`, isAdmin: false });
	alice = as(a.id, a.username);
	bob = as(b.id, b.username);
	setOrganizationMembers(createOrganization(`srm-a-${suffix}`).rid, [a.id]);
	setOrganizationMembers(createOrganization(`srm-b-${suffix}`).rid, [b.id]);
	const now = new Date().toISOString();
	resources.push({ rid: project, name: `srm-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: a.id, createdAt: now, updatedAt: now });
	resources.push({ rid: dataset, name: `srm-ds-${suffix}`, type: "dataset", parent: project, createdBy: a.id, createdAt: now, updatedAt: now });
	buildRuns.push({ buildRid: `ri.foundry.main.build.srm-${suffix}`, jobRid, datasetRid: dataset, branch: "master", status: "SUCCEEDED", startedAt: now, finishedAt: now });
	state.roleGrants[project] = [{ role: "compass:manage", principal: { type: "USER", id: a.id } }];
});

afterAll(() => {
	if (previousEnforce === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previousEnforce;
});

test("diagnostics of a job are limited to users who can access its dataset", async () => {
	expect((await call(alice, "PUT", `/stack-trace/${locator}/driver-jstack`, jstack)).status).toBe(200);
	const own = await call(alice, "GET", `/stack-trace/${locator}/driver-jstack`);
	expect(own.status).toBe(200);
	expect(JSON.stringify(await own.json())).toContain("org.example.Secret.query");

	const leaked = await call(bob, "GET", `/stack-trace/${locator}/driver-jstack`);
	expect([403, 404]).toContain(leaked.status);
	expect(await leaked.text()).not.toContain("org.example.Secret.query");
	expect([403, 404]).toContain((await call(bob, "GET", `/stack-trace/${locator}`)).status);
	expect([403, 404]).toContain((await call(bob, "GET", `/executors/${locator}`)).status);

	const spoofed = await call(bob, "PUT", `/stack-trace/${locator}/driver-jstack`, jstack.replace("Secret", "Spoof"));
	expect([403, 404]).toContain(spoofed.status);
	const after = await call(alice, "GET", `/stack-trace/${locator}/driver-jstack`);
	expect(JSON.stringify(await after.json())).not.toContain("Spoof");
});

test("job progress, plans and the spark ui stay inside the dataset's access", async () => {
	const plan = JSON.stringify({ nodes: [{ name: `scan ${dataset}` }] });
	expect((await at(alice, "PUT", `/spark-reporter/api/queryplan/v3/${locator}/1`, plan, "application/json")).status).toBe(204);
	expect((await at(alice, "POST", `/spark-reporter/api/jobs/${locator}/start`, JSON.stringify({ at: 1 }), "application/json")).status).toBe(204);

	const ownPlan = await at(alice, "GET", `/spark-reporter/api/queryplan/v3/${locator}/1`);
	expect(ownPlan.status).toBe(200);
	expect(JSON.stringify(await ownPlan.json())).toContain(dataset);

	const leakedPlan = await at(bob, "GET", `/spark-reporter/api/queryplan/v3/${locator}/1`);
	expect([403, 404]).toContain(leakedPlan.status);
	expect(await leakedPlan.text()).not.toContain(`scan ${dataset}`);

	expect([403, 404]).toContain((await at(bob, "GET", `/spark-reporter/api/${locator}`)).status);
	expect((await at(alice, "GET", `/spark-reporter/api/${locator}`)).status).toBe(200);

	const bobBatch = await at(bob, "POST", "/spark-reporter/api/batch", JSON.stringify([locator]), "application/json");
	expect(await bobBatch.json()).toEqual({});

	const aliceBatch = await at(alice, "POST", "/spark-reporter/api/batch", JSON.stringify([locator]), "application/json");
	expect(Object.keys(await aliceBatch.json())).toEqual([locator]);

	const spoofPlan = await at(bob, "PUT", `/spark-reporter/api/queryplan/v3/${locator}/1`, JSON.stringify({ nodes: [{ name: "spoof" }] }), "application/json");
	expect([403, 404]).toContain(spoofPlan.status);

	const build = `ri.foundry.main.build.srm-${suffix}`;
	const bobUi = await at(bob, "GET", "/spark-ui/api/v1/applications");
	expect(JSON.stringify(await bobUi.json())).not.toContain(build);
	const aliceUi = await at(alice, "GET", "/spark-ui/api/v1/applications");
	expect(JSON.stringify(await aliceUi.json())).toContain(build);
	expect((await at(bob, "GET", `/spark-ui/api/v1/applications/${build}`)).status).toBe(404);
	expect((await at(alice, "GET", `/spark-ui/api/v1/applications/${build}`)).status).toBe(200);
});

test("spark module records can only be changed by their creator or an admin", async () => {
	const module = `srm-module-${suffix}`;
	const send = (user: CurrentUser, path: string, body: unknown) =>
		at(user, "POST", `/spark-reporter/api${path}`, JSON.stringify(body), "application/json");
	const info = async () => (await at(alice, "GET", `/spark-reporter/api/module/job/${locator}`)).json();

	expect((await send(alice, "/module/v2", { rid: module, version: "1", createdBy: bob.id })).status).toBe(204);
	expect((await send(alice, `/module/job/${locator}`, module)).status).toBe(204);
	expect((await send(alice, `/module/${module}`, 4)).status).toBe(204);
	const before = await info();
	expect(before).toMatchObject({ rid: module, version: "1", maxJobConcurrency: 4 });

	for (const [path, body] of [
		["/module", { rid: module, version: "spoof" }],
		["/module/v2", { rid: module, version: "spoof", createdBy: bob.id }],
		[`/module/${module}`, 99],
		[`/spark-module/${module}/executors`, 99],
		[`/${module}/finish`, { timestamp: 1 }],
	] as const) expect((await send(bob, path, body)).status).toBe(403);
	expect(await info()).toEqual(before);
	expect([403, 404]).toContain((await at(bob, "GET", `/spark-reporter/api/module/job/${locator}`)).status);
	expect([403, 404]).toContain((await send(bob, `/module/job/${locator}`, module)).status);

	expect((await send(alice, `/spark-module/${module}/executors`, 3)).status).toBe(204);
	const admin = { ...as(crypto.randomUUID(), "root"), isAdmin: true };
	expect((await send(admin, `/${module}/finish`, { timestamp: 2 })).status).toBe(204);
	expect(await info()).toMatchObject({ version: "1", executorCount: 3, finished: { timestamp: 2 } });
});
