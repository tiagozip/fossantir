import { beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { branches, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const projectA = `ri.compass.main.folder.sq-a-${suffix}`;
const datasetA = `ri.foundry.main.dataset.sq-a-${suffix}`;
const nameA = `secret_sales_${suffix.replace(/-/g, "")}`;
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
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(data),
	});
	const response = await userContext.run(user, () =>
		dispatch(req, url, url.pathname),
	);
	if (!response) throw new Error(`unhandled ${path}`);
	return { status: response.status, body: await response.text() };
};

beforeAll(async () => {
	await loadServices();
	const a = await createUser({ username: `sq-alice-${suffix}` });
	const b = await createUser({ username: `sq-bob-${suffix}` });
	alice = as(a);
	bob = as(b);
	setOrganizationMembers(createOrganization(`sq-org-a-${suffix}`).rid, [a.id]);
	setOrganizationMembers(createOrganization(`sq-org-b-${suffix}`).rid, [b.id]);
	const at = new Date().toISOString();
	resources.push({
		rid: projectA,
		name: "sq-project",
		type: "compass-project",
		parent: "ri.compass.main.folder.0",
		createdBy: a.id,
		createdAt: at,
		updatedAt: at,
	});
	resources.push({
		rid: datasetA,
		name: nameA,
		type: "dataset",
		parent: projectA,
		createdBy: a.id,
		createdAt: at,
		updatedAt: at,
	});
	branches.push({
		id: "master",
		rid: `${datasetA}.branch`,
		datasetRid: datasetA,
		parentBranchId: null,
		createdAt: at,
	});
});

test("show tables only lists datasets the caller can read", async () => {
	const own = await call(alice, "/foundry-sql-server/api/queries", {
		querySpec: { query: "show tables" },
	});
	expect(own.body).toContain(nameA);
	const foreign = await call(bob, "/foundry-sql-server/api/queries", {
		querySpec: { query: "show tables" },
	});
	expect(foreign.status).toBe(200);
	expect(foreign.body).not.toContain(nameA);
	expect(foreign.body).not.toContain(datasetA);
});
