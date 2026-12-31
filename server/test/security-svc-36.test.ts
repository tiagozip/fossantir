import { afterAll, beforeAll, expect, test } from "bun:test";
import { pg } from "../db";
import { createUser } from "../lib/accounts";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { commitToBranch, filesAt } from "../lib/code-repo";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const projectA = `ri.compass.main.folder.svc36-a-${suffix}`;
const repoA = `ri.stemma.main.repository.svc36-a-${suffix}`;
const prA = `ri.stemma.main.pull-request.svc36-a-${suffix}`;

const as = (u: { id: string; username: string }, isAdmin = false): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin,
});

let alice: CurrentUser;
let bob: CurrentUser;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 404 }));
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const a = await createUser({ username: `svc36-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `svc36-bob-${suffix}`, isAdmin: false });
	alice = as(a);
	bob = as(b);
	const orgA = createOrganization(`svc36-org-a-${suffix}`);
	const orgB = createOrganization(`svc36-org-b-${suffix}`);
	setOrganizationMembers(orgA.rid, [a.id]);
	setOrganizationMembers(orgB.rid, [b.id]);
	const stamp = new Date().toISOString();
	resources.push({ rid: projectA, name: `svc36-a-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: a.id, createdAt: stamp, updatedAt: stamp });
	resources.push({ rid: repoA, name: `repo-a-${suffix}`, type: "code-repository", parent: projectA, createdBy: a.id, createdAt: stamp, updatedAt: stamp });
	await commitToBranch(repoA, "master", "initial", new Map([["setup.py", "runtime: python3.9\n"]]));
	await commitToBranch(repoA, "feature", "feature", new Map([["setup.py", "runtime: python3.9\n"]]));
	await pg`insert into stemma_pull_requests (rid, base_repository_rid, base_branch_name, head_repository_rid, head_commitish, title, description, status, created_by)
		values (${prA}, ${repoA}, 'master', ${repoA}, 'refs/heads/feature', 'upgrade', '', 'OPEN', ${alice.id})`;
	await loadServices();
});

afterAll(async () => {
	await pg`delete from stemma_pull_requests where rid = ${prA}`;
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("a foreign user cannot commit to a repository through a pull request upgrade", async () => {
	const before = filesAt(repoA, "feature").get("setup.py");
	expect(before).toContain("3.9");
	const response = await call(bob, "POST", `/repository-bootstrapper/api/upgrade/pull-requests/${prA}`);
	expect(filesAt(repoA, "feature").get("setup.py")).toBe(before);
	expect([403, 404]).toContain(response.status);
});

test("the repository owner can still run the pull request upgrade", async () => {
	const response = await call(alice, "POST", `/repository-bootstrapper/api/upgrade/pull-requests/${prA}`);
	expect(response.status).toBeLessThan(400);
	expect(filesAt(repoA, "feature").get("setup.py")).toContain("3.11");
});

const adminUser = (): CurrentUser => ({ id: crypto.randomUUID(), username: `svc36-admin-${suffix}`, displayName: "admin", email: "", isAdmin: true });

test("an ordinary user cannot edit or delete usage accounts or resource queues", async () => {
	const admin = adminUser();
	const created = await call(admin, "POST", "/resource-policy-manager/api/usage-accounts/v2", { displayName: `acct-${suffix}` });
	expect(created.status).toBe(200);
	const account = (await created.json()).usageAccount.rid as string;
	const queued = await call(admin, "POST", "/resource-policy-manager/api/resource-queues", { displayName: `queue-${suffix}` });
	expect(queued.status).toBe(200);
	const queue = (await queued.json()).rid as string;
	const path = `/resource-policy-manager/api/usage-accounts/v2/${encodeURIComponent(account)}`;
	expect((await call(bob, "PUT", path, { displayName: "pwned" })).status).toBe(403);
	expect((await call(bob, "DELETE", path)).status).toBe(403);
	expect((await call(bob, "POST", "/resource-policy-manager/api/usage-accounts/v2", { displayName: "rogue" })).status).toBe(403);
	expect((await call(bob, "POST", "/resource-policy-manager/api/resource-queues/update", { rid: queue, restricted: true })).status).toBe(403);
	expect((await call(bob, "DELETE", "/resource-policy-manager/api/resource-queues", { rid: queue })).status).toBe(403);
	const read = await (await call(admin, "POST", "/resource-policy-manager/api/usage-accounts/v2/visible/batch", { usageAccountRids: [account] })).json();
	expect(read.usageAccountsWithPermissionsByRid[account].usageAccount.displayName).toBe(`acct-${suffix}`);
	const queueAfter = await (await call(admin, "GET", `/resource-policy-manager/api/resource-queues/${encodeURIComponent(queue)}`)).json();
	expect(queueAfter.restricted).toBeUndefined();
	expect((await call(admin, "DELETE", path)).status).toBe(200);
});

test("resource queues and usage accounts do not expose another organization's resources", async () => {
	const base = "/resource-policy-manager/api";
	const queueRid = `ri.resource-policy-manager.main.resource-queue.${projectA}`;
	const all = await (await call(bob, "POST", `${base}/resource-queues/all`, {})).json();
	expect(JSON.stringify(all)).not.toContain(`svc36-a-${suffix}`);
	expect(JSON.stringify(all)).not.toContain(projectA);
	const single = await call(bob, "GET", `${base}/resource-queues/${queueRid}`);
	expect(single.status).toBe(404);
	const permitted = await call(bob, "GET", `${base}/resource-queues/with-permissions/${queueRid}`);
	expect(permitted.status).toBe(404);
	const scoped = await call(bob, "POST", `${base}/resource-queues/scope`, projectA);
	expect(scoped.status).toBe(404);
	const anyScope = await (await call(bob, "POST", `${base}/resource-queues/scope`, {})).json();
	expect(JSON.stringify(anyScope)).not.toContain(`svc36-a-${suffix}`);
	const namespaces = await (await call(bob, "PUT", `${base}/usage-accounts/v2/namespaces`, [])).json();
	expect(JSON.stringify(namespaces)).not.toContain(projectA);
	const own = await call(alice, "GET", `${base}/resource-queues/${queueRid}`);
	expect(own.status).toBe(200);
	expect((await own.json()).displayName).toBe(`svc36-a-${suffix}`);
});

test("a foreign user cannot read a restricted view's schema or metadata over a dataset they lack", async () => {
	const stamp = new Date().toISOString();
	const datasetA = `ri.foundry.main.dataset.svc36rv-${suffix}`;
	const viewA = `ri.gps.main.restricted-view.svc36-${suffix}`;
	resources.push({ rid: datasetA, name: `ds-${suffix}`, type: "dataset", parent: projectA, createdBy: alice.id, createdAt: stamp, updatedAt: stamp });
	const { registerRestrictedView } = await import("../services/row-level-policy-service-api");
	userContext.run(alice, () => registerRestrictedView(viewA, { datasetRid: datasetA, branchId: "master", name: `rv-${suffix}` }));
	await loadServices();
	expect((await call(bob, "GET", `/restricted-view/views/${viewA}/schema`)).status).toBe(404);
	expect((await call(bob, "GET", `/restricted-view/views/${viewA}/metadata`)).status).toBe(404);
	const own = await call(alice, "GET", `/restricted-view/views/${viewA}/metadata`);
	expect(own.status).toBe(200);
	expect((await own.json()).datasetRid).toBe(datasetA);
});

test("an ordinary user cannot read, tamper with or delete revdb imports", async () => {
	const admin = adminUser();
	const base = "/ai-fde/api/revdb-import";
	const importRid = `ri.revdb-import.svc36-${suffix}`;
	const namespaceRid = `svc36-ns-${suffix}`;
	const created = await call(admin, "PUT", `${base}/enable`, { importRid, namespaceRid, sourceSecret: "revdb-password" });
	expect(created.status).toBe(200);
	expect((await call(bob, "GET", `${base}/${importRid}`)).status).toBe(403);
	expect((await call(bob, "GET", `${base}/${namespaceRid}/all`)).status).toBe(403);
	expect((await call(bob, "PUT", `${base}/${importRid}/config`, { sourceSecret: "attacker" })).status).toBe(403);
	expect((await call(bob, "PUT", `${base}/${importRid}/pause`)).status).toBe(403);
	expect((await call(bob, "DELETE", `${base}/${importRid}`)).status).toBe(403);
	expect((await call(bob, "PUT", `${base}/enable`, { importRid: `rogue-${suffix}`, namespaceRid })).status).toBe(403);
	const still = await call(admin, "GET", `${base}/${importRid}`);
	expect(still.status).toBe(200);
	expect(await still.json()).toMatchObject({ importRid, namespaceRid, state: "ENABLED", sourceSecret: "revdb-password" });
});

test("welcome page update content is only readable through the resource that owns it", async () => {
	const base = "/carbon-server/api/resource-updates";
	const contentRid = `ri.updates.main.content.svc36-${suffix}`;
	const content = { resourceRid: projectA, contentRid, title: "Internal rollout", description: "secret plan" };
	const written = await call(alice, "PUT", `${base}/${projectA}/write`, {
		updates: [{ type: "archivableWelcomePageUpdateContent", archivableWelcomePageUpdateContent: { welcomePageUpdateContent: content, toBeArchived: false } }],
	});
	expect(written.status).toBe(204);
	const own = await call(alice, "GET", `${base}/${contentRid}/content`);
	expect(own.status).toBe(200);
	expect((await own.json()).content).toEqual(content);
	const stolen = await call(bob, "GET", `${base}/${contentRid}/content`);
	expect(stolen.status).toBe(404);
	expect(await stolen.text()).not.toContain("secret plan");
});
