import { kvGet } from "../db";
import { beforeAll, expect, test } from "bun:test";
import { claim, createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { commitToBranch } from "../lib/code-repo";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const projectA = `ri.compass.main.folder.s5-a-${suffix}`;
const repo = `ri.stemma.main.repository.s5-${suffix}`;
const workbook = `ri.vector.main.workbook.s5-${suffix}`;
const saltRid = `ri.blobster.main.pdf.s5-${suffix}`;
const installation = `ri.marketplace.main.installation.s5-${suffix}`;

let alice: CurrentUser;
let mallory: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await userContext.run(user, () => dispatch(req, url, decodeURIComponent(url.pathname)));
	return response ?? new Response("{}", { status: 404 });
};

const doubled = (rid: string) => rid.replaceAll(".", "%252e");

beforeAll(async () => {
	await loadServices();
	alice = as(await createUser({ username: `s5-alice-${suffix}`, isAdmin: false }));
	mallory = as(await createUser({ username: `s5-mallory-${suffix}`, isAdmin: false }));
	setOrganizationMembers(createOrganization(`s5-a-${suffix}`).rid, [alice.id]);
	setOrganizationMembers(createOrganization(`s5-b-${suffix}`).rid, [mallory.id]);
	const stamp = new Date().toISOString();
	resources.push({ rid: projectA, name: `s5-a-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: alice.id, createdAt: stamp, updatedAt: stamp });
	resources.push({ rid: repo, name: `repo-${suffix}`, type: "code-repository", parent: projectA, createdBy: alice.id, createdAt: stamp, updatedAt: stamp });
	resources.push({ rid: workbook, name: `wb-${suffix}`, type: "vector-workbook", parent: projectA, createdBy: alice.id, createdAt: stamp, updatedAt: stamp });
	await commitToBranch(repo, "master", "initial", new Map([["secret.py", "ALICE_SECRET_TOKEN"]]));
	claim(installation, "installation", alice, projectA);
}, 60000);

test("a percent-encoded repository rid does not expose another organization's code", async () => {
	expect((await call(mallory, "GET", `/code/api/repos/${repo}/contents/secret.py`)).status).toBe(404);

	const contents = await call(mallory, "GET", `/code/api/repos/${doubled(repo)}/contents/secret.py`);
	expect(await contents.text()).not.toContain("ALICE_SECRET_TOKEN");
	expect(contents.status).toBe(404);

	for (const path of [`/code/api/repos/${doubled(repo)}/files`, `/code/api/repos/${doubled(repo)}/branches`, `/code/api/repos/${doubled(repo)}/metadata`, `/code/api/repos/${doubled(repo)}`]) {
		const leaked = await call(mallory, "GET", path);
		expect(await leaked.text()).not.toContain("secret.py");
		expect(leaked.status).toBe(404);
	}

	const own = await call(alice, "GET", `/code/api/repos/${repo}/contents/secret.py`);
	expect(await own.text()).toBe("ALICE_SECRET_TOKEN");
});

test("a percent-encoded repository rid cannot branch, tag, rebase or delete another organization's repository", async () => {
	await call(mallory, "POST", `/code/api/branching/${doubled(repo)}/create-branch`, { branchName: `mal-${suffix}` });
	expect((await call(mallory, "POST", `/ai-fde/api/branching/${doubled(repo)}/create-tag`, { name: "v9.9.9" })).status).toBe(404);
	expect((await call(mallory, "POST", `/ai-fde/api/branching/functions-rebase/repository/${doubled(repo)}/branch/master`, {})).status).toBe(404);
	expect((await call(mallory, "DELETE", `/code/api/repos/${doubled(repo)}`)).status).toBe(404);
	expect(resources.some((resource) => resource.rid === repo)).toBe(true);

	const branches = await (await call(alice, "GET", `/code/api/repos/${repo}/branches`)).json();
	expect(branches.map((branch: { name: string }) => branch.name)).toEqual(["master"]);
});

test("a percent-encoded workbook rid does not expose another organization's authoring push events", async () => {
	expect((await call(alice, "POST", `/ai-fde/api/workbooks/${workbook}/branches/master/authoringPushEvents`, { commit: "alice-secret-commit" })).status).toBe(200);

	const read = await call(mallory, "GET", `/ai-fde/api/workbooks/${doubled(workbook)}/branches/master/authoringPushEvents`);
	expect(await read.text()).not.toContain("alice-secret-commit");
	await call(mallory, "POST", `/ai-fde/api/workbooks/${doubled(workbook)}/branches/master/authoringPushEvents`, { commit: "mallory" });

	const own = await (await call(alice, "GET", `/ai-fde/api/workbooks/${workbook}/branches/master/authoringPushEvents`)).json();
	expect(own.events.map((event: { payload: { commit: string } }) => event.payload.commit)).toEqual(["alice-secret-commit"]);
	const key = `${workbook}|master`;
	expect((await kvGet<unknown[]>("authoring-push-events", key))?.length).toBe(1);
});

test("a percent-encoded salt rid does not expose or overwrite another user's blobster file", async () => {
	const url = new URL(`http://localhost/blobster/api/salt?rid=${saltRid}&parent=${projectA}&filename=plan.pdf`);
	const created = await userContext.run(alice, () =>
		dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ secret: "alice salt data" }) }), url, url.pathname),
	);
	expect(created?.status).toBe(200);

	for (const path of [`/blobster/api/salt/${doubled(saltRid)}/token`, `/blobster/api/salt/${doubled(saltRid)}/metadata`]) {
		const leaked = await call(mallory, "GET", path);
		expect(await leaked.text()).not.toContain("alice salt data");
		expect(leaked.status).toBe(404);
	}
	expect((await call(mallory, "PUT", `/blobster/api/salt/${doubled(saltRid)}`, { secret: "mallory overwrote" })).status).toBe(404);

	const own = await call(alice, "GET", `/blobster/api/salt/${saltRid}/token`);
	expect(await own.json()).toEqual({ secret: "alice salt data" });
});

test("a percent-encoded installation rid does not expose or change another organization's automation settings", async () => {
	expect((await call(mallory, "PUT", `/marketplace/api/automation/settings/block-set-installations/${installation}`, { isAutoUpgradeEnabled: true })).status).toBe(404);
	await call(mallory, "PUT", `/marketplace/api/automation/settings/block-set-installations/${doubled(installation)}`, { isAutoUpgradeEnabled: true, pwned: true });

	const own = await (await call(alice, "GET", `/marketplace/api/automation/settings/block-set-installations/${installation}`)).json();
	expect(own.settings).toEqual({ isAutoUpgradeEnabled: false });
});
