import { beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { branches, files, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const projectA = `ri.compass.main.folder.dsv-a-${suffix}`;
const datasetA = `ri.foundry.main.dataset.dsv-a-${suffix}`;
const projectB = `ri.compass.main.folder.dsv-b-${suffix}`;
const datasetB = `ri.foundry.main.dataset.dsv-b-${suffix}`;
let alice: CurrentUser;
let bob: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method: method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await userContext.run(user, () =>
		dispatch(req, url, url.pathname),
	);
	if (!response) throw new Error(`unhandled ${path}`);
	return { status: response.status, body: await response.text() };
};

const addDataset = (rid: string, project: string, owner: string) => {
	const at = new Date().toISOString();
	resources.push({
		rid: project,
		name: project.split(".").pop() as string,
		type: "compass-project",
		parent: "ri.compass.main.folder.0",
		createdBy: owner,
		createdAt: at,
		updatedAt: at,
	});
	resources.push({
		rid,
		name: rid.split(".").pop() as string,
		type: "dataset",
		parent: project,
		createdBy: owner,
		createdAt: at,
		updatedAt: at,
	});
	branches.push({
		id: "master",
		rid: `${rid}.branch`,
		datasetRid: rid,
		parentBranchId: null,
		createdAt: at,
	});
};

beforeAll(async () => {
	await loadServices();
	const a = await createUser({ username: `dsv-alice-${suffix}` });
	const b = await createUser({ username: `dsv-bob-${suffix}` });
	alice = as(a);
	bob = as(b);
	setOrganizationMembers(createOrganization(`dsv-org-a-${suffix}`).rid, [a.id]);
	setOrganizationMembers(createOrganization(`dsv-org-b-${suffix}`).rid, [b.id]);
	addDataset(datasetA, projectA, a.id);
	addDataset(datasetB, projectB, b.id);
	const at = new Date().toISOString();
	const txn = `ri.foundry-catalog.main.transaction.dsv-${suffix}`;
	const content = `secret_col\nclassified-${suffix}\n`;
	transactions.push({ rid: txn, datasetRid: datasetA, branchId: "master", type: "SNAPSHOT", status: "COMMITTED", startedAt: at, closedAt: at });
	files.push({ datasetRid: datasetA, transactionRid: txn, path: "data.csv", content, sizeBytes: content.length });
	schemas.push({ datasetRid: datasetA, branchId: "master", fields: [{ name: "secret_col", type: "STRING", nullable: false }] });
});

test("schema inference refuses datasets of other organizations", async () => {
	const own = await call(alice, "POST", `/foundry-schema-inference/api/datasets/${datasetA}/branches/master/schema`, {});
	expect(own.body).toContain("secret_col");
	const foreign = await call(bob, "POST", `/foundry-schema-inference/api/datasets/${datasetA}/branches/master/schema`, {});
	expect(foreign.status).toBeGreaterThanOrEqual(400);
	expect(foreign.body).not.toContain("secret_col");
	const validate = await call(bob, "POST", `/foundry-schema-inference/api/datasets/${datasetA}/branches/master/validate`, {});
	expect(validate.body).not.toContain(`classified-${suffix}`);
});

test("metadata refuses schemas and view metadata of other organizations", async () => {
	const own = await call(alice, "GET", `/foundry-metadata/api/schemas/datasets/${datasetA}/branches/master`);
	expect(own.body).toContain("secret_col");
	const foreign = await call(bob, "GET", `/foundry-metadata/api/schemas/datasets/${datasetA}/branches/master`);
	expect(foreign.body).not.toContain("secret_col");
	const batch = await call(bob, "POST", "/foundry-metadata/api/schemas/batch/schemas", [{ datasetRid: datasetA, branchId: "master" }]);
	expect(batch.body).not.toContain("secret_col");
	const wiped = await call(bob, "DELETE", `/foundry-metadata/api/schemas/datasets/${datasetA}/branches/master`);
	expect(wiped.status).toBeGreaterThanOrEqual(400);
	const still = await call(alice, "GET", `/foundry-metadata/api/schemas/datasets/${datasetA}/branches/master`);
	expect(still.body).toContain("secret_col");
	const view = await call(bob, "POST", `/foundry-metadata/api/metadata/datasets/${datasetA}/branches/master/view/namespace/foundryColumnMetadata`, { secret_col: { note: "mine" } });
	expect(view.status).toBeGreaterThanOrEqual(400);
	const batchView = await call(bob, "POST", "/foundry-metadata/api/metadata/batch/namespaced-dataset-view-metadatas", [{ datasetRid: datasetA, branchId: "master", namespace: "foundryColumnMetadata" }]);
	expect(batchView.body).not.toContain("secret_col");
});

test("file conversion refuses to write into datasets and folders of other organizations", async () => {
	const url = new URL(`http://localhost/foundry-file-conversion/api/excel/v2/import/existing/datasets/${datasetA}?fileName=x.csv&branchId=master`);
	const body = `a,b\n1,2\n`;
	const existing = await userContext.run(bob, () =>
		dispatch(new Request(url, { method: "POST", body }), url, url.pathname),
	);
	expect(existing?.status ?? 500).toBeGreaterThanOrEqual(400);
	const created = new URL(`http://localhost/foundry-file-conversion/api/excel/v2/import/new?fileName=y.csv&parentRid=${projectA}`);
	const made = await userContext.run(bob, () =>
		dispatch(new Request(created, { method: "POST", body }), created, created.pathname),
	);
	expect(made?.status ?? 500).toBeGreaterThanOrEqual(400);
	expect(resources.filter((item) => item.parent === projectA && item.name === "y")).toHaveLength(0);
});
