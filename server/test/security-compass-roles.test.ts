import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

let owner: CurrentUser;
let editor: CurrentUser;
let project: string;
let child: string;

const as = (user: { id: string; username: string }): CurrentUser => ({
	id: user.id,
	username: user.username,
	displayName: user.username,
	email: "",
	isAdmin: false,
});

const push = (rid: string, type: "compass-project" | "compass-folder", parent: string, createdBy: string) => {
	const now = new Date().toISOString();
	resources.push({ rid, name: rid.split(".").pop() as string, type, parent, createdBy, createdAt: now, updatedAt: now });
};

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const manageGrant = (rid: string, userId: string) =>
	(state.roleGrants[rid] ?? []).some(
		(grant) => grant.role === "compass:manage" && grant.principal.type === "USER" && grant.principal.id === userId,
	);

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	const o = await createUser({ username: `sr-owner-${suffix}`, isAdmin: false });
	const e = await createUser({ username: `sr-editor-${suffix}`, isAdmin: false });
	owner = as(o);
	editor = as(e);
	project = `ri.compass.main.folder.sr-p-${suffix}`;
	child = `ri.foundry.main.dataset.sr-d-${suffix}`;
	push(project, "compass-project", "ri.compass.main.folder.0", owner.id);
	push(child, "compass-folder", project, owner.id);
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:edit", principal: { type: "USER", id: editor.id } },
	];
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const escalation = [
	{
		name: "POST /compass/api/roles/v2/{rid}",
		method: "POST",
		path: () => `/compass/api/roles/v2/${project}`,
		body: (userId: string) => ({
			grantPatches: [{ patchOperation: "ADD", roleGrant: { role: "compass:manage", principal: { type: "USER", id: userId } } }],
		}),
	},
	{
		name: "POST /compass/api/roles/{rid}",
		method: "POST",
		path: () => `/compass/api/roles/${project}`,
		body: (userId: string) => ({
			grantPatches: [{ patchOperation: "ADD", roleGrant: { role: "compass:manage", principal: { type: "USER", id: userId } } }],
		}),
	},
	{
		name: "POST /compass/api/roles/v2/bulk",
		method: "POST",
		path: () => "/compass/api/roles/v2/bulk",
		body: (userId: string) => ({
			updates: [
				{
					rid: project,
					grantPatches: [{ patchOperation: "ADD", roleGrant: { role: "compass:manage", principal: { type: "USER", id: userId } } }],
				},
			],
		}),
	},
	{
		name: "POST /compass/api/hierarchy/projects/{rid}",
		method: "POST",
		path: () => `/compass/api/hierarchy/projects/${project}`,
		body: (userId: string) => ({
			roleGrantPatches: [{ patchOperation: "ADD", roleGrant: { role: "compass:manage", principal: { type: "USER", id: userId } } }],
		}),
	},
	{
		name: "PUT /compass/api/hierarchy/v2/projects/{rid}",
		method: "PUT",
		path: () => `/compass/api/hierarchy/v2/projects/${project}`,
		body: (userId: string) => ({
			roleGrantPatches: [{ patchOperation: "ADD", roleGrant: { role: "compass:manage", principal: { type: "USER", id: userId } } }],
		}),
	},
];

for (const route of escalation) {
	test(`${route.name} refuses an editor granting themselves manage`, async () => {
		const response = await call(editor, route.method, route.path(), route.body(editor.id));
		expect(response.status).toBe(403);
		expect(manageGrant(project, editor.id)).toBe(false);
	});
}

test("the owner can still change role grants", async () => {
	const response = await call(owner, "POST", `/compass/api/roles/v2/${project}`, {
		grantPatches: [{ patchOperation: "ADD", roleGrant: { role: "compass:view", principal: { type: "USER", id: editor.id } } }],
	});
	expect(response.status).toBe(200);
	const grants = state.roleGrants[project] ?? [];
	expect(grants.some((grant) => grant.role === "compass:view" && grant.principal.id === editor.id)).toBe(true);
});

test("an editor cannot create role grants on a child resource either", async () => {
	const response = await call(editor, "POST", `/compass/api/roles/v2/${child}`, {
		grantPatches: [{ patchOperation: "ADD", roleGrant: { role: "compass:manage", principal: { type: "USER", id: editor.id } } }],
	});
	expect(response.status).toBe(403);
	expect(manageGrant(child, editor.id)).toBe(false);
});

test("a viewer cannot create a web link inside a project", async () => {
	const viewer = as(await createUser({ username: `sr-viewer-${suffix}`, isAdmin: false }));
	state.roleGrants[project] = [...(state.roleGrants[project] ?? []), { role: "compass:view", principal: { type: "USER", id: viewer.id } }];
	const before = resources.filter((item) => item.parent === project).length;
	const response = await call(viewer, "POST", "/compass/api/web-links", { parentId: project, name: `wl-${suffix}`, address: "https://example.com" });
	expect(response.status).toBe(403);
	expect(resources.filter((item) => item.parent === project).length).toBe(before);
	const allowed = await call(editor, "POST", "/compass/api/web-links", { parentId: project, name: `wl-ok-${suffix}`, address: "https://example.com" });
	expect(allowed.status).toBe(200);
});

test("users cannot rename or delete tags, categories and collections created by someone else", async () => {
	const created = await call(owner, "POST", "/compass/api/categories", { name: `sr-cat-${suffix}` });
	const category = (await created.json()).rid as string;
	const tag = (await (await call(owner, "POST", `/compass/api/categories/${category}/tags`, { name: `sr-tag-${suffix}` })).json()).rid as string;
	const collection = (await (await call(owner, "POST", "/compass/api/collections", { name: `sr-col-${suffix}` })).json()) as string;
	expect((await call(editor, "PUT", `/compass/api/categories/${category}`, { name: "renamed" })).status).toBe(403);
	expect((await call(editor, "PUT", `/compass/api/tags/${tag}`, { name: "renamed" })).status).toBe(403);
	expect((await call(editor, "PUT", `/compass/api/collections/${collection}`, { name: "renamed" })).status).toBe(403);
	expect((await call(editor, "DELETE", `/compass/api/collections/${collection}`)).status).toBe(403);
	expect((await call(editor, "DELETE", "/compass/api/batch/tags", { rids: [tag] })).status).toBe(403);
	expect((await call(editor, "DELETE", "/compass/api/batch/categories", { rids: [category] })).status).toBe(403);
	expect(state.categories.find((item) => item.rid === category)?.name).toBe(`sr-cat-${suffix}`);
	expect(state.tags.find((item) => item.rid === tag)?.name).toBe(`sr-tag-${suffix}`);
	expect(state.collections.find((item) => item.rid === collection)?.name).toBe(`sr-col-${suffix}`);
	expect((await call(owner, "PUT", `/compass/api/tags/${tag}`, { name: `sr-tag2-${suffix}` })).status).toBe(200);
	expect((await call(owner, "DELETE", `/compass/api/collections/${collection}`)).status).toBe(204);
	expect((await call(owner, "DELETE", "/compass/api/batch/categories", { rids: [category] })).status).toBe(204);
	expect(state.categories.some((item) => item.rid === category)).toBe(false);
	expect(state.collections.some((item) => item.rid === collection)).toBe(false);
});
