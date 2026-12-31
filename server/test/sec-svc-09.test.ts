import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { branches, files, type Resource, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.s9-${suffix}`;
const dataset = `ri.foundry.main.dataset.s9-${suffix}`;

const as = (u: { id: string; username: string }, isAdmin = false): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin,
});

let owner: CurrentUser;
let outsider: CurrentUser;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 599 }));
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const o = await createUser({ username: `s9-owner-${suffix}`, isAdmin: false });
	const x = await createUser({ username: `s9-outsider-${suffix}`, isAdmin: false });
	owner = as(o);
	outsider = as(x);
	setOrganizationMembers(createOrganization(`s9-a-${suffix}`).rid, [o.id]);
	setOrganizationMembers(createOrganization(`s9-b-${suffix}`).rid, [x.id]);
	const now = new Date().toISOString();
	const resource = (rid: string, type: Resource["type"], parent: string) =>
		resources.push({ rid, name: rid.split(".").pop() as string, type, parent, createdBy: o.id, createdAt: now, updatedAt: now });
	resource(project, "compass-project", "ri.compass.main.folder.0");
	resource(dataset, "dataset", project);
	branches.push({ id: "master", rid: `ri.foundry.main.branch.s9-${suffix}`, datasetRid: dataset, parentBranchId: null, createdAt: now });
	const txn = `ri.foundry.main.transaction.s9-${suffix}`;
	transactions.push({ rid: txn, datasetRid: dataset, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
	const content = "id,salary_secret\n1,9\n";
	files.push({ path: "part-0.csv", datasetRid: dataset, transactionRid: txn, sizeBytes: content.length, content });
	schemas.push({
		datasetRid: dataset,
		branchId: "master",
		fields: [
			{ name: "id", type: "INTEGER", nullable: true },
			{ name: "salary_secret", type: "STRING", nullable: true },
		],
	});
	state.roleGrants[project] = [{ role: "compass:manage", principal: { type: "USER", id: o.id } }];
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const converter = "/ai-fde/api/contour-converter/from-latitude-set-description/v2";

test("contour converter refuses the schema of a dataset the caller cannot read", async () => {
	const request = { latitudeSetDescription: { type: "initial", identifier: `${dataset}:master` }, parameterInfoList: [] };
	const allowed = await call(owner, "POST", converter, request);
	expect(allowed.status).toBe(200);
	expect(JSON.stringify(await allowed.json())).toContain("salary_secret");
	const denied = await call(outsider, "POST", converter, request);
	expect(JSON.stringify(await denied.json())).not.toContain("salary_secret");
	expect([403, 404]).toContain(denied.status);
});

test("ordinary users cannot rewrite the organization marking permissions", async () => {
	const victim = `s9-victim-${suffix}`;
	const grant = await call(outsider, "POST", "/multipass/api/authz/markings/access/update", [
		{ markingId: "0000", principalIdsToGrant: [victim], principalIdsToRevoke: [] },
	]);
	expect(grant.status).toBe(403);
	const guests = await call(owner, "POST", "/multipass/api/authz/markings/access/organizations", {
		organizationRids: ["ri.multipass..organization.0000"],
	});
	expect(JSON.stringify(await guests.json())).not.toContain(victim);
	const edit = await call(outsider, "PUT", "/multipass/api/authz/markings/markings/0000", {
		permissionsToAdd: { USE: [{ principalId: victim }] },
	});
	expect(edit.status).toBe(403);
	const info = await call(owner, "GET", "/multipass/api/authz/markings/markings/0000");
	expect(JSON.stringify(await info.json())).not.toContain(victim);
});

test("marking administrators and admins can still edit the organization marking", async () => {
	const principal = `s9-granted-${suffix}`;
	const marking = { ...owner, roles: ["organization-marking-administrator"] };
	const granted = await call(marking, "POST", "/multipass/api/authz/markings/access/update", [
		{ markingId: "0000", principalIdsToGrant: [principal], principalIdsToRevoke: [] },
	]);
	expect(granted.status).toBe(204);
	const guests = await call(owner, "POST", "/multipass/api/authz/markings/access/organizations", {
		organizationRids: ["ri.multipass..organization.0000"],
	});
	expect(JSON.stringify(await guests.json())).toContain(principal);
	const admin = { ...owner, isAdmin: true };
	const edit = await call(admin, "PUT", "/multipass/api/authz/markings/markings/0000", {
		permissionsToAdd: { USE: [{ principalId: principal }] },
	});
	expect(edit.status).toBe(200);
});

test("container transforms of a deployment need access to its container", async () => {
	const { deployments } = await import("../services/code-workspaces");
	const deploymentRid = `ri.foundry-container-service.main.deployment.s9-${suffix}`;
	deployments.push({
		deploymentRid,
		containerRid: project,
		branch: "master",
		versionId: null,
		externalId: null,
		status: "RUNNING",
		sessionToken: "t",
		url: "",
		createdBy: owner.id,
		createdAt: new Date().toISOString(),
	});
	const base = `/foundry-container-service/api/deployments/${deploymentRid}/transforms`;
	const saved = await call(owner, "POST", `${base}/t1`, { definition: { sql: "select secret_plan" } });
	expect(saved.status).toBe(200);
	expect((await call(owner, "GET", base)).status).toBe(200);
	const read = await call(outsider, "GET", `${base}/t1`);
	expect(JSON.stringify(await read.json())).not.toContain("secret_plan");
	const list = await call(outsider, "GET", base);
	expect(JSON.stringify(await list.json())).not.toContain("secret_plan");
	const write = await call(outsider, "POST", `${base}/t1`, { definition: { sql: "evil" } });
	expect([403, 404]).toContain(write.status);
	const del = await call(outsider, "DELETE", `${base}/t1`);
	expect([403, 404]).toContain(del.status);
	const after = await call(owner, "GET", `${base}/t1`);
	expect(JSON.stringify(await after.json())).toContain("secret_plan");
});
