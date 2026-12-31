import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { commitToBranch, filesOf } from "../lib/code-repo";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { flush, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.rb-${suffix}`;
const empty = `ri.stemma.main.repository.rb-empty-${suffix}`;
const seeded = `ri.stemma.main.repository.rb-seeded-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let owner: CurrentUser;
let outsider: CurrentUser;
let viewer: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

const call = async (user: CurrentUser, method: string, path: string, data: unknown, pad = 0) => {
	const url = new URL(`http://localhost${path}`);
	const text = JSON.stringify(pad && !Array.isArray(data) ? { ...(data as object), padding: "x".repeat(pad) } : data);
	const req = new Request(url, { method, headers: { "content-type": "application/json", "content-length": String(text.length) }, body: text });
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response(null, { status: 404 }));
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	owner = as(await createUser({ username: `rb-owner-${suffix}`, isAdmin: false }));
	outsider = as(await createUser({ username: `rb-outsider-${suffix}`, isAdmin: false }));
	viewer = as(await createUser({ username: `rb-viewer-${suffix}`, isAdmin: false }));
	const time = new Date().toISOString();
	resources.push({ rid: project, name: `rb-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: time, updatedAt: time });
	for (const rid of [empty, seeded]) resources.push({ rid, name: rid.split(".").pop() as string, type: "code-repository", parent: project, createdBy: owner.id, createdAt: time, updatedAt: time });
	await flush();
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
	await loadServices();
	await userContext.run(owner, () => commitToBranch(seeded, "master", "seed", new Map([["config/secret-plan.json", "{"]])));
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const render = { ownerResourceRid: empty, templateId: "python-functions", templateFileId: "python-functions-example" };

test("render-template cannot commit into a repository the caller cannot write, even with a large body", async () => {
	for (const user of [outsider, viewer]) {
		const response = await call(user, "PUT", "/repository-bootstrapper/api/templates/render-template", render, 1_100_000);
		expect(response.status).toBeGreaterThanOrEqual(400);
	}
	expect(filesOf(empty).size).toBe(0);
	const allowed = await call(owner, "PUT", "/repository-bootstrapper/api/templates/render-template", render, 1_100_000);
	expect(allowed.status).toBe(200);
	expect(filesOf(empty).size).toBe(1);
});

test("repository validation does not reveal file paths of a repository the caller cannot read", async () => {
	const response = await call(outsider, "POST", "/repository-bootstrapper/api/validate/create-block-version-for-repo", { repositoryRid: seeded }, 1_100_000);
	expect(response.status).toBeGreaterThanOrEqual(400);
	expect(await response.text()).not.toContain("secret-plan");
	const mine = await call(viewer, "POST", "/repository-bootstrapper/api/validate/create-block-version-for-repo", { repositoryRid: seeded }, 1_100_000);
	expect(mine.status).toBe(200);
	expect(await mine.text()).toContain("secret-plan");
});

test("bulk metadata upgrade reads are refused for repositories the caller cannot read, even with a large body", async () => {
	const response = await call(outsider, "POST", "/repository-bootstrapper/api/repos/upgrade-metadata/all", { repositoryRids: [seeded, "x".repeat(1_100_000)] });
	expect(response.status).toBeGreaterThanOrEqual(400);
	const mine = await call(viewer, "POST", "/repository-bootstrapper/api/repos/upgrade-metadata/all", { repositoryRids: [seeded, "x".repeat(1_100_000)] });
	expect(mine.status).toBe(200);
	expect(Object.keys(await mine.json())).toContain(seeded);
});
