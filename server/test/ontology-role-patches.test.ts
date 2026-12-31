import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { changeMembers, createGroup } from "../lib/accounts";
import { type RoleGrant, state } from "../lib/compass-state";
import type { CurrentUser } from "../lib/current-user";
import { loadServices } from "../router";
import { call, newUser } from "./sec-svc-21-helpers";

const main = "ri.ontology.main.ontology.fossantir";
const base = "/ontology-metadata/api/ontology/v2";
const previousFlag = process.env.FOSSANTIR_ENFORCE_AUTHZ;
const previousGrants = state.roleGrants[main];
let admin: CurrentUser;
let owner: CurrentUser;
let editor: CurrentUser;
let ontology: string;

const user = (role: string, id: string): RoleGrant => ({ role, principal: { type: "USER", id } });
const everyone = (role: string): RoleGrant => ({ role, principal: { type: "EVERYONE", id: "" } });
const patch = (patchOperation: string, roleGrant: RoleGrant) => ({ patchOperation, roleGrant });
const update = (caller: CurrentUser, rid: string, roleGrantPatches: unknown, fields: Record<string, unknown> = {}) =>
	call(caller, "POST", `${base}/update/${rid}`, { ...fields, roleGrantPatches });
const displayName = async (rid: string) => (await (await call(admin, "POST", `${base}/load`, { ontologyRid: rid })).json()).displayName;

beforeAll(async () => {
	await loadServices();
	[admin, owner, editor] = await Promise.all([newUser("rp-admin", true), newUser("rp-owner"), newUser("rp-editor")]);
	const created = await call(admin, "POST", `${base}/create`, { apiName: `rp-${crypto.randomUUID().slice(0, 8)}`, displayName: "Role patches" });
	ontology = (await created.json()).ontologyRid;
});

beforeEach(() => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	state.roleGrants[main] = [user("compass:manage", owner.id), user("compass:edit", editor.id), everyone("compass:view")];
	state.roleGrants[ontology] = [user("compass:manage", owner.id), user("compass:edit", editor.id)];
});

afterAll(async () => {
	await call(admin, "POST", `${base}/delete/${ontology}`, {});
	delete state.roleGrants[ontology];
	if (previousGrants) state.roleGrants[main] = previousGrants;
	else delete state.roleGrants[main];
	if (previousFlag === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previousFlag;
});

test("an owner can change who has a role on an ontology", async () => {
	const viewer = user("compass:view", admin.id);
	for (const rid of [main, ontology]) {
		expect((await update(owner, rid, [patch("ADD", viewer), patch("REMOVE", user("compass:edit", editor.id))])).status).toBe(200);
		expect(state.roleGrants[rid]).toContainEqual(viewer);
		expect(state.roleGrants[rid]).not.toContainEqual(user("compass:edit", editor.id));
	}
});

test("an editor who does not own the ontology cannot change roles", async () => {
	for (const rid of [main, ontology]) {
		const before = structuredClone(state.roleGrants[rid]);
		const name = await displayName(rid);
		expect((await update(editor, rid, [patch("ADD", user("compass:manage", editor.id))], { displayName: "taken" })).status).toBe(403);
		expect(state.roleGrants[rid]).toEqual(before);
		expect(await displayName(rid)).toBe(name);
	}
	expect((await update(editor, ontology, [], { displayName: "Role patches" })).status).toBe(200);
});

test("the permissive default does not make every user an owner", async () => {
	delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	delete state.roleGrants[main];
	expect((await update(editor, main, [patch("ADD", user("compass:manage", editor.id))])).status).toBe(403);
	expect(state.roleGrants[main]).toBeUndefined();
	const added = user("compass:edit", editor.id);
	expect((await update(admin, main, [patch("ADD", added)])).status).toBe(200);
	expect(state.roleGrants[main]).toEqual([user("compass:manage", admin.id), everyone("compass:view"), added]);
});

test("a patch cannot leave an ontology without an owner", async () => {
	const empty = await createGroup(`rp-group-${crypto.randomUUID().slice(0, 8)}`);
	const group: RoleGrant = { role: "compass:manage", principal: { type: "GROUP", id: empty.id } };
	const drop = patch("REMOVE", user("compass:manage", owner.id));
	const before = structuredClone(state.roleGrants[ontology]);
	for (const patches of [
		[drop],
		[drop, patch("ADD", everyone("compass:manage"))],
		[drop, patch("ADD", user("compass:manage", crypto.randomUUID()))],
		[drop, patch("ADD", group)],
	]) {
		expect((await update(owner, ontology, patches, { displayName: "ownerless" })).status).toBe(400);
		expect(state.roleGrants[ontology]).toEqual(before);
	}
	expect(await displayName(ontology)).not.toBe("ownerless");
	await changeMembers(empty.id, [editor.id], []);
	expect((await update(owner, ontology, [drop, patch("ADD", group)])).status).toBe(200);
	expect(state.roleGrants[ontology]).toContainEqual(group);
});

test("everyone keeps read access to the default ontology", async () => {
	const drop = patch("REMOVE", everyone("compass:view"));
	const before = structuredClone(state.roleGrants[main]);
	expect((await update(owner, main, [drop])).status).toBe(400);
	expect(state.roleGrants[main]).toEqual(before);
	expect((await update(owner, main, [drop, patch("ADD", everyone("compass:edit"))])).status).toBe(200);
	state.roleGrants[ontology].push(everyone("compass:view"));
	expect((await update(owner, ontology, [drop])).status).toBe(200);
});

test("malformed patches and unknown ontologies change nothing", async () => {
	const before = structuredClone(state.roleGrants[ontology]);
	for (const patches of ["everyone", [null], [{ patchOperation: "SET", roleGrant: everyone("compass:view") }], [patch("ADD", { role: "", principal: { type: "USER", id: owner.id } })]])
		expect((await update(owner, ontology, patches)).status).toBe(400);
	expect(state.roleGrants[ontology]).toEqual(before);
	const missing = `ri.ontology.main.ontology.${crypto.randomUUID()}`;
	expect((await update(admin, missing, [patch("ADD", user("compass:view", owner.id))])).status).toBe(404);
	expect(state.roleGrants[missing]).toBeUndefined();
});

const roles = "/ontology-metadata/api/permissions";
const entry = (rid: string, grantPatches: unknown[]) => ({ entity: { type: "ontology", ontology: rid }, grantPatches });

test("entity role updates on an ontology follow the ontology owner rules", async () => {
	const promote = [patch("ADD", user("compass:manage", editor.id))];
	const dropOwner = [patch("REMOVE", user("compass:manage", owner.id))];
	const dropBaseline = [patch("REMOVE", everyone("compass:view"))];
	const added = user("compass:view", admin.id);
	for (const [path, wrap] of [
		["updateEntityRoles", (rid: string, patches: unknown[]) => entry(rid, patches)],
		["bulkUpdateEntityRoles", (rid: string, patches: unknown[]) => ({ entitiesAndGrantPatches: [entry(rid, patches)] })],
	] as const) {
		const send = async (caller: CurrentUser, rid: string, patches: unknown[]) => (await call(caller, "POST", `${roles}/${path}`, wrap(rid, patches))).status;
		const before = structuredClone(state.roleGrants);
		expect(await send(editor, main, promote)).toBe(403);
		expect(await send(owner, main, dropOwner)).toBe(400);
		expect(await send(owner, main, dropBaseline)).toBe(400);
		expect(await send(owner, ontology, dropOwner)).toBe(400);
		expect(state.roleGrants[main]).toEqual(before[main]);
		expect(state.roleGrants[ontology]).toEqual(before[ontology]);
		expect(await send(owner, main, [patch("ADD", added)])).toBe(200);
		expect(state.roleGrants[main]).toContainEqual(added);
		expect(await send(owner, main, [patch("REMOVE", added)])).toBe(200);
	}
	const split = { entitiesAndGrantPatches: [entry(ontology, promote), entry(ontology, dropOwner)] };
	expect((await call(owner, "POST", `${roles}/bulkUpdateEntityRoles`, split)).status).toBe(200);
	expect(state.roleGrants[ontology]).toEqual([user("compass:edit", editor.id), user("compass:manage", editor.id)]);
});

test("in permissive mode only owners change ontology roles while other entities keep the default", async () => {
	delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	delete state.roleGrants[main];
	const promote = [patch("ADD", user("compass:manage", editor.id))];
	expect((await call(editor, "POST", `${roles}/updateEntityRoles`, entry(main, promote))).status).toBe(403);
	expect(state.roleGrants[main]).toBeUndefined();
	const rid = `ri.ontology.main.object-type.${crypto.randomUUID()}`;
	const update = (caller: CurrentUser) => call(caller, "POST", `${roles}/updateEntityRoles`, { entity: { type: "objectType", objectType: rid }, grantPatches: promote });
	expect((await update(editor)).status).toBe(200);
	expect((await update(owner)).status).toBe(403);
	delete state.roleGrants[rid];
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	expect((await update(editor)).status).toBe(403);
});

test("the creator of an ontology owns it and another ontology editor does not", async () => {
	const stranger = await newUser("rp-stranger");
	state.roleGrants[main].push(user("compass:edit", stranger.id));
	const added = user("compass:view", stranger.id);
	for (const flag of ["1", undefined]) {
		if (flag) process.env.FOSSANTIR_ENFORCE_AUTHZ = flag;
		else delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
		const created = await call(editor, "POST", `${base}/create`, { apiName: `rp-own-${crypto.randomUUID().slice(0, 8)}` });
		const rid = (await created.json()).ontologyRid;
		expect(state.roleGrants[rid]).toEqual([user("compass:manage", editor.id), ...(flag ? [] : [everyone("compass:view")])]);
		expect((await update(stranger, rid, [patch("ADD", user("compass:manage", stranger.id))])).status).toBe(403);
		expect((await update(editor, rid, [patch("ADD", added)])).status).toBe(200);
		expect(state.roleGrants[rid]).toContainEqual(added);
		await call(admin, "POST", `${base}/delete/${rid}`, {});
		expect(state.roleGrants[rid]).toBeUndefined();
	}
});
