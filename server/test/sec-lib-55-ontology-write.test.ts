import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const main = "ri.ontology.main.ontology.fossantir";
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let mallory: CurrentUser;
let editor: CurrentUser;
let admin: CurrentUser;

const as = (u: { id: string; username: string }, isAdmin = false): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin,
});

const call = (user: CurrentUser, path: string, data: unknown, method = "POST") => {
	const url = new URL(`http://localhost/ontology-metadata/api${path}`);
	return userContext.run(
		user,
		async () =>
			(await dispatch(
				new Request(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(data) }),
				url,
				url.pathname,
			)) as Response,
	);
};

const typeCreate = (id: string) => ({
	objectTypes: { [id]: { type: "create", create: { objectType: { apiName: id, displayMetadata: { displayName: id } } } } },
});

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	mallory = as(await createUser({ username: `ow-mallory-${suffix}`, isAdmin: false }));
	editor = as(await createUser({ username: `ow-editor-${suffix}`, isAdmin: false }));
	admin = as(await createUser({ username: `ow-admin-${suffix}`, isAdmin: true }), true);
	state.roleGrants[main] = [{ role: "compass:edit", principal: { type: "USER", id: editor.id } }];
	await loadServices();
});

afterAll(() => {
	delete state.roleGrants[main];
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("a user without ontology edit cannot change the shared ontology", async () => {
	const id = `ow-denied-${suffix}`;
	const modify = await call(mallory, "/ontology/v2/modify", typeCreate(id));
	expect(modify.status).toBe(403);
	const renamed = await call(mallory, `/ontology/v2/update/${main}`, { displayName: "pwned" });
	expect(renamed.status).toBe(403);
	const created = await call(mallory, "/ontology/v2/create", { apiName: `ow-evil-${suffix}` });
	expect(created.status).toBe(403);
	const branch = await call(mallory, `/ontology/branch/${main}/createBranch`, { displayName: "mine" });
	expect(branch.status).toBe(403);
	const loaded = await call(admin, "/ontology/v2/load", { ontologyRid: main });
	expect((await loaded.json()).displayName).not.toBe("pwned");
	const all = await (await call(admin, "/ontology/v2/load/all", {})).json();
	expect(JSON.stringify(all)).not.toContain(`ow-evil-${suffix}`);
	const types = await call(admin, "/ontology/v2/modify/dry-run", typeCreate(id));
	expect((await types.json()).type).toBe("success");
});

test("a user with ontology edit and an admin can still modify it", async () => {
	for (const [user, id] of [[editor, `ow-editor-type-${suffix}`], [admin, `ow-admin-type-${suffix}`]] as const) {
		const response = await call(user, "/ontology/v2/modify", typeCreate(id));
		expect(response.status).toBe(200);
		expect(Object.keys((await response.json()).createdObjectTypes ?? {})).toContain(id);
	}
});

test("a denied modify does not change the ontology version", async () => {
	const before = await (await call(admin, "/ontology/v2/modify", {})).json();
	await call(mallory, "/ontology/v2/modify", typeCreate(`ow-ghost-${suffix}`));
	const after = await (await call(admin, "/ontology/v2/modify", {})).json();
	expect(after.ontologyVersion).toBe(before.ontologyVersion);
});
