import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { buildRuns } from "../lib/build-runs";
import { type CurrentUser, userContext } from "../lib/current-user";
import { files, resources, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const projectA = `ri.compass.main.folder.ua-a-${suffix}`;
const datasetA = `ri.foundry.main.dataset.ua-a-${suffix}`;
const projectB = `ri.compass.main.folder.ua-b-${suffix}`;
const datasetB = `ri.foundry.main.dataset.ua-b-${suffix}`;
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
	const now = new Date(Date.now() - 2 * 86_400_000).toISOString();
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
	const a = await createUser({ username: `ua-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `ua-bob-${suffix}`, isAdmin: false });
	alice = as(a);
	bob = as(b);
	const orgA = createOrganization(`ua-org-a-${suffix}`);
	const orgB = createOrganization(`ua-org-b-${suffix}`);
	setOrganizationMembers(orgA.rid, [a.id]);
	setOrganizationMembers(orgB.rid, [b.id]);
	add(projectA, "compass-project", "ri.compass.main.folder.0", a.id);
	add(datasetA, "dataset", projectA, a.id);
	add(projectB, "compass-project", "ri.compass.main.folder.0", b.id);
	add(datasetB, "dataset", projectB, b.id);
	const started = new Date(Date.now() - 86_400_000).toISOString();
	const finished = new Date(Date.now() - 86_000_000).toISOString();
	for (const datasetRid of [datasetA, datasetB]) {
		const key = datasetRid.split(".").pop();
		const txn = `ri.foundry-catalog.main.transaction.${key}`;
		transactions.push({ rid: txn, datasetRid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: started, closedAt: finished });
		files.push({ path: "p.csv", datasetRid, transactionRid: txn, sizeBytes: 64, content: "a\n1\n" });
		buildRuns.push({
			buildRid: `ri.foundry.main.build.ua-${key}`,
			jobRid: `ri.foundry.main.job.ua-${key}`,
			datasetRid,
			branch: "master",
			status: "SUCCEEDED",
			startedAt: started,
			finishedAt: finished,
			transactionRid: txn,
		});
	}
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const entity = "ri.resource-policy-manager..resource-management-enrollment.fossantir";
const range = { timeBucketRange: { bucketPeriod: "DAILY", range: { startInclusive: new Date(Date.now() - 7 * 86_400_000).toISOString(), endInclusive: new Date().toISOString() } } };

test("the usage summary table does not attribute another organization's projects", async () => {
	const response = await call(bob, "POST", `/usage-aggregator/api/usage/table/model/${entity}/usage/summary`, {
		aggregation: ["KEEP_SUMMARY_ATTRIBUTION", "KEEP_INVOICED_DIMENSION", "KEEP_CATEGORY"],
		...range,
	});
	const text = await response.text();
	expect(text).not.toContain(projectA);
	expect(text).not.toContain(datasetA);
	expect(text).toContain(projectB);
});

test("granular usage rows do not name another organization's datasets", async () => {
	const response = await call(bob, "POST", `/usage-aggregator/api/usage/table/model/${entity}/usage/granular`, range);
	const text = await response.text();
	expect(text).not.toContain(datasetA);
	expect(text).toContain(datasetB);
});

test("top resources does not rank another organization's datasets", async () => {
	const response = await call(bob, "POST", `/usage-aggregator/api/usage/table/model/${entity}/top-resources`, {
		rankWindow: "LAST_7_DAYS",
		filter: { invoicedDimension: "FOUNDRY_COMPUTE" },
	});
	const text = await response.text();
	expect(text).not.toContain(datasetA);
	expect(text).toContain(datasetB);
});

test("the project usage table refuses another organization's project scope", async () => {
	const response = await call(bob, "POST", `/usage-aggregator/api/usage/table/model/project/${projectA}/usage/summary`, {
		aggregation: ["KEEP_SUMMARY_ATTRIBUTION"],
		...range,
	});
	const text = await response.text();
	expect(text).not.toContain(datasetA);
	expect([403, 404]).toContain(response.status);
});

test("the legacy totals and project usage do not count another organization's data", async () => {
	const storage = async (user: CurrentUser, path: string) =>
		((await (await call(user, "GET", path)).json()) as { totals: { storageBytes: number } }).totals.storageBytes;
	const bobBefore = await storage(bob, "/usage-aggregator/api/metrics");
	const aliceBefore = await storage(alice, "/usage-aggregator/api/metrics");
	files.push({ path: "q.csv", datasetRid: datasetA, transactionRid: `ri.foundry-catalog.main.transaction.ua-a-${suffix}`, sizeBytes: 1000, content: "" });
	expect(await storage(bob, "/usage-aggregator/api/metrics")).toBe(bobBefore);
	expect(await storage(alice, "/usage-aggregator/api/metrics")).toBe(aliceBefore + 1000);
	const project = await call(bob, "GET", `/usage-aggregator/api/projects/${projectA}/usage`);
	expect([403, 404]).toContain(project.status);
	expect(await storage(alice, `/usage-aggregator/api/projects/${projectA}/usage`)).toBe(1064);
});
