import { afterAll, beforeAll, expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { byRid, type Resource, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { isTrashed, resourceMarkings } from "../services/compass";

const suffix = crypto.randomUUID().slice(0, 8);
const space = `ri.compass.main.folder.space-${suffix}`;
const held = `held-${suffix}`;
const foreign = `foreign-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let owner: CurrentUser;
let editor: CurrentUser;
let storedMarkings: unknown;

const member = async (name: string): Promise<CurrentUser> => {
	const { id, username } = await createUser({ username: `${name}-${suffix}`, isAdmin: false });
	return { id, username, displayName: username, email: "", isAdmin: false };
};

const call = async (user: CurrentUser, method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/compass/api${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: payload === undefined ? undefined : JSON.stringify(payload) });
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	const text = await response.text();
	return { status: response.status, data: text ? JSON.parse(text) : undefined };
};

const project = (markings: string[] = []) => {
	const rid = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const stamp = new Date().toISOString();
	resources.push({ rid, name: rid.slice(-8), type: "compass-project", parent: space, markings, createdBy: owner.id, createdAt: stamp, updatedAt: stamp } as Resource);
	state.roleGrants[rid] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:edit", principal: { type: "USER", id: editor.id } },
	];
	return rid;
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	owner = await member("mark-owner");
	editor = await member("mark-editor");
	setOrganizationMembers(createOrganization(`mark-org-${suffix}`).rid, [owner.id, editor.id]);
	storedMarkings = await kvGet("multipass-markings", "state");
	await kvSet("multipass-markings", "state", {
		markings: [
			{ id: held, categoryId: "test", isDeleted: false, access: [owner.id, editor.id] },
			{ id: foreign, categoryId: "test", isDeleted: false, access: [] },
		],
	});
	const stamp = new Date().toISOString();
	resources.push({ rid: space, name: `space-${suffix}`, type: "compass-folder", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: stamp, updatedAt: stamp } as Resource);
});

afterAll(async () => {
	if (storedMarkings) await kvSet("multipass-markings", "state", storedMarkings);
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("edit access is not enough to change the markings of a project", async () => {
	const rid = project([held]);
	const routes = (patches: unknown) => [
		["PUT", `/hierarchy/v2/projects/${rid}`, { markingPatches: patches }],
		["PUT", `/hierarchy/v2/projects/${rid}`, { organizationMarkingPatches: patches }],
		["POST", `/hierarchy/projects/${rid}`, { markingPatches: patches }],
		["POST", `/hierarchy/service-projects/${rid}`, { markingPatches: patches }],
		["POST", `/markings/${rid}`, { markingPatches: patches }],
	] as const;
	for (const [method, path, body] of routes([{ markingId: held, patchOperation: "REMOVE" }])) {
		const { status, data } = await call(editor, method, path, body);
		expect([path, status, data.errorName]).toEqual([path, 403, "Compass:NotAuthorizedToDeclassify"]);
	}
	const { status } = await call(editor, "PUT", `/hierarchy/v2/projects/${rid}`, { markingIds: [] });
	expect(status).toBe(403);
	expect(byRid(rid)?.markings).toEqual([held]);
	expect((await call(editor, "PUT", `/hierarchy/v2/projects/${rid}`, { description: "edited", markingPatches: [], organizationMarkingPatches: [], roleGrantPatches: [] })).status).toBe(200);
	expect(byRid(rid)?.description).toBe("edited");
});

test("a manager changes markings they hold and is refused the ones they do not", async () => {
	const rid = project();
	const add = (markingId: string) => call(owner, "PUT", `/hierarchy/v2/projects/${rid}`, { markingPatches: [{ markingId, patchOperation: "ADD" }] });
	expect((await add(held)).status).toBe(200);
	expect(byRid(rid)?.markings).toEqual([held]);
	expect((await add(foreign)).data.errorName).toBe("Compass:NotAuthorizedToUseMarkings");
	expect(byRid(rid)?.markings).toEqual([held]);
});

test("classification and constraint updates are applied, stored and not echoed as patches", async () => {
	const rid = project();
	const classified = await call(owner, "PUT", `/hierarchy/v2/projects/${rid}`, { cbacProjectMarkings: { cbacContainerMarkings: [held], cbacMarkingConstraint: { markingIds: [held] } }, markingPatches: [] });
	expect(classified.data.projectAccessMarkings).toEqual([held]);
	expect(classified.data.cbacMarkingConstraint).toEqual({ markingIds: [held] });
	expect(classified.data).not.toHaveProperty("cbacProjectMarkings");
	expect(classified.data).not.toHaveProperty("markingPatches");
	const cleared = await call(owner, "PUT", `/hierarchy/v2/projects/${rid}`, { cbacProjectMarkings: { cbacContainerMarkings: [] } });
	expect(cleared.data.projectAccessMarkings).toEqual([]);
	const constrained = await call(owner, "PUT", `/hierarchy/v2/projects/${rid}`, { mandatoryMarkingConstraintPatches: { type: "ALLOWED", markingPatches: [{ markingId: held, patchOperation: "ADD" }] } });
	expect(constrained.data.mandatoryMarkingConstraints).toEqual([{ type: "ALLOWED", markingIds: [held] }]);
	const blocked = await call(owner, "PUT", `/hierarchy/v2/projects/${rid}`, { projectAccessRequestConfigurationUpdate: { groupsBlockedFromAccessRequestsPatches: [{ groupId: "g1", patchOperation: "ADD" }] } });
	expect(blocked.data.accessRequestConfiguration.groupsBlockedFromAccessRequests).toEqual(["g1"]);
	const stored = await kvGet<Record<string, Record<string, unknown>>>("compass", "hierarchy-v2");
	expect(stored?.[rid].cbacMarkingConstraint).toEqual({ markingIds: [held] });
});

test("role set updates change the role set of a space", async () => {
	const { data } = await call(owner, "PUT", `/hierarchy/v2/namespaces/${space}`, { roleSetUpdates: { PROJECT: { currentRoleSet: "compass", targetRoleSet: "custom", rolesMap: {} } }, roleSetPatches: [] });
	expect(data.settings.roleSetsByRoleContext).toMatchObject({ PROJECT: "custom", ONTOLOGY: "compass" });
});

test("creating a project keeps every kind of marking and refuses one the caller lacks", async () => {
	const create = (name: string, extra: Record<string, unknown>) =>
		call(owner, "POST", "/hierarchy/v2/projects", { namespaceRid: space, name: `${name}-${suffix}`, organizationMarkingIds: [], markingIds: [], cbacContainerMarkingIds: [], roleGrants: {}, ...extra });
	const made = await create("marked", { markingIds: [held] });
	expect(made.data.projectAccessMarkings).toEqual([held]);
	expect((await call(owner, "GET", `/resources/${made.data.resource.rid}`)).status).toBe(200);
	const refused = await create("refused", { markingIds: [foreign] });
	expect([refused.status, refused.data.errorName]).toEqual([403, "Compass:NotAuthorizedToUseMarkings"]);
});

test("renaming a resource with the empty marking list the client sends keeps its markings", async () => {
	const parentRid = project();
	const { data: folder } = await call(owner, "POST", "/folders", { name: "before", parentId: parentRid, markingIds: [held] });
	const { rid } = folder;
	const { status } = await call(editor, "PUT", `/resources/${rid}`, { name: `renamed-${suffix}`, parentRid, markings: [] });
	expect(status).toBe(200);
	expect(byRid(rid)).toMatchObject({ name: `renamed-${suffix}`, markings: [held] });
});

test("a folder takes the requested markings and may reuse a trashed name", async () => {
	const parentId = project();
	const create = (markingIds: string[]) => call(owner, "POST", "/folders", { name: "plans", parentId, markingIds });
	expect((await create([foreign])).status).toBe(403);
	const first = await create([held]);
	expect(byRid(first.data.rid)?.markings).toEqual([held]);
	expect((await create([])).status).toBe(409);
	await call(owner, "POST", "/batch/trash/add", [first.data.rid]);
	expect(isTrashed(byRid(first.data.rid) as Resource)).toBe(true);
	expect((await create([])).status).toBe(200);
});

test("a project from the blank template belongs to its creator and keeps its markings", async () => {
	const home = "ri.compass.main.folder.home";
	const grants = state.roleGrants[home];
	const create = (user: CurrentUser, markingId: string) => call(user, "POST", "/hierarchy/v2/projects-from-template", {
		templateRid: "ri.compass.main.project-template.blank",
		inputs: { variableValues: { name: { type: "string", string: `template-${suffix}` } }, organizationMarkings: [markingId], cbacContainerMarkings: [], cbacMarkingConstraint: { markingIds: [held] } },
	});
	state.roleGrants[home] = [{ role: "compass:edit", principal: { type: "USER", id: owner.id } }];
	const stranger = await create(editor, held);
	const unusable = await create(owner, foreign);
	const { status, data } = await create(owner, held);
	if (grants) state.roleGrants[home] = grants;
	else delete state.roleGrants[home];
	expect(stranger.status).toBe(403);
	expect(unusable.data.errorName).toBe("Compass:NotAuthorizedToUseMarkings");
	expect(status).toBe(200);
	expect(byRid(data.resource.rid)).toMatchObject({ createdBy: owner.id, markings: [held] });
	const stored = await kvGet<Record<string, Record<string, unknown>>>("compass", "hierarchy-v2");
	expect(stored?.[data.resource.rid].cbacMarkingConstraint).toEqual({ markingIds: [held] });
});

test("tag categories keep organization markings, hide from people without them and refuse duplicate names", async () => {
	const create = (name: string, organizationMarkingIds: string[]) => call(owner, "POST", "/categories", { name: `${name}-${suffix}`, organizationMarkingIds });
	const only = `only-${suffix}`;
	const current = await kvGet<{ markings: unknown[] }>("multipass-markings", "state");
	await kvSet("multipass-markings", "state", { markings: [...(current?.markings ?? []), { id: only, categoryId: "test", isDeleted: false, access: [owner.id] }] });
	const secret = await create("secret", [only]);
	expect(secret.data.organizationMarkings).toEqual([only]);
	const names = async (user: CurrentUser) => (await call(user, "GET", "/categories")).data.values.map((item: { category: { rid: string } }) => item.category.rid);
	expect(await names(owner)).toContain(secret.data.rid);
	expect(await names(editor)).not.toContain(secret.data.rid);
	const opened = await call(owner, "PUT", `/categories/${secret.data.rid}`, { organizationMarkingPatches: [{ markingId: only, patchOperation: "REMOVE" }] });
	expect(opened.data.organizationMarkings).toEqual([]);
	expect(await names(editor)).toContain(secret.data.rid);
	const other = await create("other", []);
	expect((await call(owner, "PUT", `/categories/${other.data.rid}`, { name: `secret-${suffix}` })).status).toBe(409);
});

test("a resource says which of its markings belong to an organization", async () => {
	const { rid } = createOrganization(`listed-${suffix}`);
	const target = project([rid.split(".").pop() as string, held]);
	expect(resourceMarkings(byRid(target) as Resource)).toMatchObject([
		{ markingId: rid.split(".").pop(), isOrganization: true, organizationRid: rid },
		{ markingId: held, isOrganization: false, organizationRid: null },
	]);
});
