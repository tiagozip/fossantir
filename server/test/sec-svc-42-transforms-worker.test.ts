import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { buildRuns } from "../lib/build-runs";
import { resources, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const projectA = `ri.compass.main.folder.tw-a-${suffix}`;
const datasetA = `ri.foundry.main.dataset.tw-a-${suffix}`;
const projectB = `ri.compass.main.folder.tw-b-${suffix}`;
const datasetB = `ri.foundry.main.dataset.tw-b-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let alice: CurrentUser;
let bob: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

const add = (rid: string, type: "dataset" | "compass-project", parent: string | null, createdBy: string) => {
	const now = new Date().toISOString();
	resources.push({ rid, name: `${rid.split(".").pop()}`, type, parent, createdBy, createdAt: now, updatedAt: now });
};

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 404 }));
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const a = await createUser({ username: `tw-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `tw-bob-${suffix}`, isAdmin: false });
	alice = as(a);
	bob = as(b);
	const orgA = createOrganization(`tw-org-a-${suffix}`);
	const orgB = createOrganization(`tw-org-b-${suffix}`);
	setOrganizationMembers(orgA.rid, [a.id]);
	setOrganizationMembers(orgB.rid, [b.id]);
	add(projectA, "compass-project", "ri.compass.main.folder.0", a.id);
	add(datasetA, "dataset", projectA, a.id);
	add(projectB, "compass-project", "ri.compass.main.folder.0", b.id);
	add(datasetB, "dataset", projectB, b.id);
	const now = new Date().toISOString();
	for (const datasetRid of [datasetA, datasetB])
		transactions.push({
			rid: `ri.foundry-catalog.main.transaction.${datasetRid.split(".").pop()}`,
			datasetRid,
			branchId: "master",
			status: "COMMITTED",
			type: "SNAPSHOT",
			startedAt: now,
			closedAt: now,
		});
	for (const datasetRid of [datasetA, datasetB])
		buildRuns.push({
			buildRid: `ri.foundry.main.build.run-${datasetRid.split(".").pop()}`,
			jobRid: `ri.foundry.main.job.run-${datasetRid.split(".").pop()}`,
			datasetRid,
			branch: "master",
			status: "RUNNING",
			startedAt: now,
			finishedAt: "",
		});
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const base = "/transforms-worker/api/job-status/queue-state";

test("the default queue only lists jobs on datasets the caller may read", async () => {
	const response = await call(bob, "GET", `${base}/queue-rid/default`);
	const text = await response.text();
	expect(text).toContain(`run-tw-b-${suffix}`);
	expect(text).not.toContain(`tw-a-${suffix}`);
});

test("a queue rid built from another organization's dataset is refused or empty", async () => {
	for (const rid of [datasetA, encodeURIComponent(datasetA).replaceAll(".", "%2E"), `ri.resource-policy-manager.main.resource-queue.${datasetA}`]) {
		const response = await call(bob, "GET", `${base}/queue-rid/${rid}`);
		const text = await response.text();
		expect(text).not.toContain(`run-tw-a-${suffix}`);
		expect([403, 404]).toContain(response.status);
	}
});

test("job status by job rid does not reveal another organization's queue", async () => {
	const response = await call(bob, "GET", `${base}/v2/ri.foundry.main.job.run-tw-a-${suffix}`);
	const text = await response.text();
	expect(text).not.toContain(`tw-a-${suffix}`);
	expect(JSON.parse(text).isSupported).toBe(false);
	const own = await call(alice, "GET", `${base}/v2/ri.foundry.main.job.run-tw-a-${suffix}`);
	expect(JSON.parse(await own.text()).isSupported).toBe(true);
});

test("successful versions only list runs the caller may read", async () => {
	const response = await call(bob, "POST", "/transforms-worker/api/adjudication-info/successful-versions", {});
	const text = await response.text();
	expect(text).toContain(datasetB);
	expect(text).not.toContain(datasetA);
	const own = await call(alice, "POST", "/transforms-worker/api/adjudication-info/successful-versions", {});
	expect(await own.text()).toContain(datasetA);
});
