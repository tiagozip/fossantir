import { beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { setDependencies } from "../lib/dependency-graph";
import { branches, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const projectA = `ri.compass.main.folder.dp-a-${suffix}`;
const datasetA = `ri.foundry.main.dataset.dp-a-${suffix}`;
const datasetA2 = `ri.foundry.main.dataset.dp-a2-${suffix}`;
const projectB = `ri.compass.main.folder.dp-b-${suffix}`;
const datasetB = `ri.foundry.main.dataset.dp-b-${suffix}`;
let alice: CurrentUser;
let bob: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

const call = async (user: CurrentUser, path: string, data: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(data),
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
	const a = await createUser({ username: `dp-alice-${suffix}` });
	const b = await createUser({ username: `dp-bob-${suffix}` });
	alice = as(a);
	bob = as(b);
	setOrganizationMembers(createOrganization(`dp-org-a-${suffix}`).rid, [a.id]);
	setOrganizationMembers(createOrganization(`dp-org-b-${suffix}`).rid, [b.id]);
	addDataset(datasetA, projectA, a.id);
	addDataset(datasetB, projectB, b.id);
	const at = new Date().toISOString();
	resources.push({
		rid: datasetA2,
		name: datasetA2.split(".").pop() as string,
		type: "dataset",
		parent: projectA,
		createdBy: a.id,
		createdAt: at,
		updatedAt: at,
	});
	await setDependencies(datasetA, [{ rid: datasetB }]);
	await setDependencies(datasetA2, [{ rid: datasetA }]);
});

test("dependents of a readable resource exclude other organizations", async () => {
	const own = await call(
		alice,
		"/foundry-dependency-service/api/dependencies/get-tagged-dependents-all-versions",
		{ dependencyRid: datasetA },
	);
	expect(own.body).toContain(datasetA2);
	const foreign = await call(
		bob,
		"/foundry-dependency-service/api/dependencies/get-tagged-dependents-all-versions",
		{ dependencyRid: datasetB },
	);
	expect(foreign.status).toBe(200);
	expect(foreign.body).not.toContain(datasetA);
});

test("dependencies of a readable resource exclude other organizations", async () => {
	await setDependencies(datasetB, [{ rid: datasetA }]);
	const foreign = await call(
		bob,
		"/foundry-dependency-service/api/dependencies/get-dependencies",
		{ dependentRid: datasetB },
	);
	expect(foreign.status).toBe(200);
	expect(foreign.body).not.toContain(datasetA);
	await setDependencies(datasetB, []);
});
