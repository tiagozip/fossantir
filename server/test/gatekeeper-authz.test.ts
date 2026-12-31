import { afterAll, beforeAll, expect, test } from "bun:test";
import { changeMembers, createGroup, createUser } from "../lib/accounts";
import { can, explain, resolvePrincipal } from "../lib/authz";
import { state } from "../lib/compass-state";
import { userContext } from "../lib/current-user";
import { kvSet } from "../db";
import { resources } from "../lib/store";
import gatekeeper from "../services/gatekeeper";

const mk = (
	rid: string,
	parent: string | null,
	createdBy: string,
	type: "compass-folder" | "dataset" = "dataset",
) => {
	resources.push({
		rid,
		name: rid,
		type,
		parent,
		createdBy,
		createdAt: new Date().toISOString(),
		updatedAt: new Date().toISOString(),
	});
	return rid;
};

const callGatekeeper = async (path: string, method: string, data?: unknown) => {
	const url = new URL(`http://localhost:5320/multipass/api/authz${path}`);
	const response = await gatekeeper.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => data,
	});
	if (!response) throw new Error(`No response for ${path}`);
	return response.json();
};

type TestUser = Awaited<ReturnType<typeof createUser>>;

const asUser = <T>(user: TestUser, fn: () => Promise<T>) =>
	userContext.run(
		{
			id: user.id,
			username: user.username,
			displayName: user.displayName,
			email: user.email,
			isAdmin: false,
		},
		fn,
	);

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.az-project-${suffix}`;
const sub = `ri.compass.main.folder.az-sub-${suffix}`;
const sealed = `ri.compass.main.folder.az-sealed-${suffix}`;
const inProject = `ri.foundry.main.dataset.az-a-${suffix}`;
const inSub = `ri.foundry.main.dataset.az-b-${suffix}`;
const inSealed = `ri.foundry.main.dataset.az-c-${suffix}`;
const loose = `ri.foundry.main.dataset.az-d-${suffix}`;

let owner: TestUser;
let viewer: TestUser;
let editor: TestUser;
let discoverer: TestUser;
let groupMember: TestUser;
let outsider: TestUser;
let orgAdmin: TestUser;
let customHolder: TestUser;
let team: Awaited<ReturnType<typeof createGroup>>;

const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

beforeAll(async () => {
	owner = await createUser({ username: `az-owner-${suffix}`, isAdmin: false });
	viewer = await createUser({
		username: `az-viewer-${suffix}`,
		isAdmin: false,
	});
	editor = await createUser({
		username: `az-editor-${suffix}`,
		isAdmin: false,
	});
	discoverer = await createUser({
		username: `az-disc-${suffix}`,
		isAdmin: false,
	});
	groupMember = await createUser({
		username: `az-member-${suffix}`,
		isAdmin: false,
	});
	outsider = await createUser({
		username: `az-outsider-${suffix}`,
		isAdmin: false,
	});
	orgAdmin = await createUser({
		username: `az-admin-${suffix}`,
		isAdmin: true,
	});
	customHolder = await createUser({
		username: `az-custom-${suffix}`,
		isAdmin: false,
	});
	team = await createGroup(`az-team-${suffix}`, "team");
	await changeMembers(team.id, [groupMember.id], []);

	mk(project, null, owner.id, "compass-folder");
	mk(sub, project, owner.id, "compass-folder");
	mk(sealed, project, owner.id, "compass-folder");
	mk(inProject, project, owner.id);
	mk(inSub, sub, owner.id);
	mk(inSealed, sealed, owner.id);
	mk(loose, null, owner.id);

	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
		{ role: "compass:edit", principal: { type: "USER", id: editor.id } },
		{
			role: "compass:discover",
			principal: { type: "USER", id: discoverer.id },
		},
		{ role: "compass:edit", principal: { type: "GROUP", id: team.id } },
	];
	state.roleGrants[sub] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
	state.roleGrants[sealed] = [];
});

afterAll(() => {
	for (const rid of [project, sub, sealed]) delete state.roleGrants[rid];
	for (const rid of [project, sub, sealed, inProject, inSub, inSealed, loose]) {
		const idx = resources.findIndex((r) => r.rid === rid);
		if (idx !== -1) resources.splice(idx, 1);
	}
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const strict = (user: { id: string }, rid: string, op: string) =>
	can(user.id, rid, op, true);

test("viewer, editor, owner and discoverer get the operations of their role", async () => {
	expect(await strict(viewer, project, "compass:read-resource")).toBe(true);
	expect(await strict(viewer, project, "compass:write-resource")).toBe(false);
	expect(await strict(editor, project, "compass:write-resource")).toBe(true);
	expect(
		await strict(editor, project, "compass:change-resource-permission"),
	).toBe(false);
	expect(
		await strict(owner, project, "compass:change-resource-permission"),
	).toBe(true);
	expect(await strict(discoverer, project, "compass:discover")).toBe(true);
	expect(await strict(discoverer, project, "compass:read-resource")).toBe(
		false,
	);
	expect(await strict(outsider, project, "compass:discover")).toBe(false);
});

test("grants inherit down the folder tree", async () => {
	expect(await strict(editor, inProject, "compass:write-resource")).toBe(true);
	expect(await strict(discoverer, inProject, "compass:discover")).toBe(true);
	expect(await strict(discoverer, inProject, "compass:read-resource")).toBe(
		false,
	);
	expect(await strict(outsider, inProject, "compass:read-resource")).toBe(
		false,
	);
	const why = await explain(
		editor.id,
		inProject,
		"compass:write-resource",
		true,
	);
	expect(why.via).toBe("grant");
	expect(why.inherited).toBe(true);
	expect(why.definedAt).toBe(project);
});

test("a nearer grant list overrides the ancestor", async () => {
	expect(await strict(viewer, inSub, "compass:read-resource")).toBe(true);
	expect(await strict(editor, inSub, "compass:read-resource")).toBe(false);
	expect(await strict(owner, inSub, "compass:write-resource")).toBe(true);
	expect(await strict(discoverer, inSub, "compass:discover")).toBe(false);
});

test("an empty grant list removes inherited access", async () => {
	expect(await strict(viewer, inSealed, "compass:read-resource")).toBe(false);
	expect(await strict(editor, inSealed, "compass:write-resource")).toBe(false);
	expect(await strict(groupMember, inSealed, "compass:read-resource")).toBe(
		false,
	);
	const why = await explain(viewer.id, inSealed, "compass:read-resource", true);
	expect(why.allowed).toBe(false);
	expect(why.via).toBe("denied");
});

test("group membership grants access and leaving removes it", async () => {
	expect(await strict(groupMember, project, "compass:write-resource")).toBe(
		true,
	);
	expect(await strict(groupMember, inProject, "compass:write-resource")).toBe(
		true,
	);
	expect(
		await strict(groupMember, project, "compass:change-resource-permission"),
	).toBe(false);
	await changeMembers(team.id, [], [groupMember.id]);
	expect(await strict(groupMember, project, "compass:write-resource")).toBe(
		false,
	);
	await changeMembers(team.id, [groupMember.id], []);
	expect(await strict(groupMember, project, "compass:write-resource")).toBe(
		true,
	);
});

test("explicit removal of a grant revokes the operation", async () => {
	const before = state.roleGrants[project];
	state.roleGrants[project] = before.filter(
		(g) => g.principal.id !== editor.id,
	);
	expect(await strict(editor, inProject, "compass:write-resource")).toBe(
		false,
	);
	state.roleGrants[project] = before;
	expect(await strict(editor, inProject, "compass:write-resource")).toBe(true);
});

test("creators own resources without grants and admins can do everything", async () => {
	expect(
		await strict(owner, loose, "compass:change-resource-permission"),
	).toBe(true);
	expect(await strict(outsider, loose, "compass:read-resource")).toBe(false);
	expect(
		await strict(orgAdmin, loose, "compass:change-resource-permission"),
	).toBe(true);
	expect(await strict(orgAdmin, inSealed, "compass:write-resource")).toBe(
		true,
	);
	expect((await explain(orgAdmin.id, loose, "compass:view", true)).via).toBe(
		"admin",
	);
	expect((await explain(owner.id, loose, "compass:view", true)).via).toBe(
		"owner",
	);
});

test("organization roles add organization operations on any resource", async () => {
	expect(await strict(orgAdmin, loose, "multipass:create-group")).toBe(true);
	expect(await strict(outsider, loose, "multipass:create-group")).toBe(false);
});

test("custom roles resolve to their own operation lists", async () => {
	const roleId = `az-custom-role-${suffix}`;
	await kvSet("multipass-roles", "state", {
		roleSets: {},
		order: [roleId],
		roles: {
			[roleId]: {
				id: roleId,
				operations: ["compass:view-hidden-resource"],
				isDeleted: false,
			},
		},
	});
	state.roleGrants[sub] = [
		...state.roleGrants[sub],
		{ role: roleId, principal: { type: "USER", id: customHolder.id } },
	];
	expect(await strict(customHolder, inSub, "compass:view-hidden-resource")).toBe(
		true,
	);
	expect(await strict(customHolder, inSub, "compass:read-resource")).toBe(
		false,
	);
	await kvSet("multipass-roles", "state", {
		roleSets: {},
		order: [],
		roles: {},
	});
});

test("unset enforcement flag keeps the permissive defaults", async () => {
	delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	expect(await can(outsider.id, loose, "compass:write-resource")).toBe(true);
	expect(await can(outsider.id, loose, "compass:change-resource-permission")).toBe(
		false,
	);
	expect(await can(outsider.id, loose, "foundry:read-data")).toBe(true);
});

test("gatekeeper batch endpoints follow the flag", async () => {
	const body = {
		requests: [
			{
				resource: loose,
				operations: ["compass:write-resource", "foundry:read-data"],
			},
		],
	};
	delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	const open = await asUser(outsider, () =>
		callGatekeeper("/batch/operations", "POST", body),
	);
	expect(open.resourceToOperationsMap[loose]).toEqual([
		"compass:write-resource",
		"foundry:read-data",
	]);
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const closed = await asUser(outsider, () =>
		callGatekeeper("/batch/operations", "POST", body),
	);
	expect(closed.resourceToOperationsMap[loose]).toEqual([]);
	const access = await asUser(outsider, () =>
		callGatekeeper("/batch/access?operations=compass:read-resource", "POST", [
			loose,
			inProject,
		]),
	);
	expect(access).toEqual({ [loose]: false, [inProject]: false });
	const ownerAccess = await asUser(owner, () =>
		callGatekeeper("/batch/access?operations=compass:read-resource", "POST", [
			loose,
			inProject,
		]),
	);
	expect(ownerAccess).toEqual({ [loose]: true, [inProject]: true });
	const viewerDetail = await asUser(viewer, () =>
		callGatekeeper(
			`/access/detailed/${encodeURIComponent(inSub)}?operations=compass:read-resource&operations=compass:write-resource`,
			"GET",
		),
	);
	expect(viewerDetail).toEqual({
		"compass:read-resource": true,
		"compass:write-resource": false,
	});
	delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
});

test("resolvePrincipal reports group membership and disabled state", async () => {
	const principal = await resolvePrincipal(groupMember.id);
	expect(principal.groups.has(team.id)).toBe(true);
	expect(principal.disabled).toBe(false);
});
