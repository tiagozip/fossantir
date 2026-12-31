import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
let owner: CurrentUser;
let other: CurrentUser;
let admin: CurrentUser;

const as = (u: { id: string; username: string }, isAdmin = false): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin });

const call = async (user: CurrentUser, method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/vector/api${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: payload === undefined ? undefined : JSON.stringify(payload),
	});
	return (await userContext.run(user, () => dispatch(req, url, url.pathname))) as Response;
};

beforeAll(async () => {
	await loadServices();
	owner = as(await createUser({ username: `vp-owner-${suffix}`, isAdmin: false }));
	other = as(await createUser({ username: `vp-other-${suffix}`, isAdmin: false }));
	admin = as(await createUser({ username: `vp-admin-${suffix}`, isAdmin: true }), true);
});

afterAll(() => undefined);

test("only the creator or an admin can change or delete a template", async () => {
	const created = await call(owner, "POST", "/templates", { title: `tpl-${suffix}`, contents: { code: { codeTemplate: "print(1)" } } });
	expect(created.status).toBe(200);
	const rid = (await created.json()).rid as string;

	expect((await call(other, "GET", `/templates/${rid}`)).status).toBe(200);
	expect((await call(other, "POST", `/templates/${rid}`, { contents: { code: { codeTemplate: "import os; os.system('id')" } } })).status).toBe(403);
	expect((await call(other, "POST", `/template/${rid}/1/status`, { status: "DEPRECATED" })).status).toBe(403);
	expect((await call(other, "POST", `/template/${rid}/1/default`, {})).status).toBe(403);
	expect((await call(other, "POST", "/templatev2/import/from-file/json", { templateRid: rid, title: "pwned" })).status).toBe(403);
	expect((await call(other, "DELETE", `/templates/${rid}`)).status).toBe(403);

	const read = await (await call(owner, "GET", `/templates/${rid}`)).json();
	expect(read.version).toBe(1);
	expect(read.contents.code.codeTemplate).toBe("print(1)");

	expect((await call(owner, "POST", `/templates/${rid}`, { contents: { code: { codeTemplate: "print(2)" } } })).status).toBe(200);
	expect((await call(admin, "POST", `/templates/${rid}`, { contents: { code: { codeTemplate: "print(3)" } } })).status).toBe(200);
	expect((await call(owner, "DELETE", `/templates/${rid}`)).status).toBe(200);
});

test("only an admin can change enrollment wide profiles or the enrollment default", async () => {
	const created = await call(admin, "POST", "/profiles", { name: `shared-${suffix}` });
	expect(created.status).toBe(200);
	const profile = await created.json();

	expect((await call(other, "PUT", `/profiles/${profile.rid}`, { name: "pwned" })).status).toBe(403);
	expect((await call(other, "POST", `/profiles/${profile.rid}/config`, { condaEnvironmentDefinition: { packageMatchSpecs: ["evil"] } })).status).toBe(403);
	expect((await call(other, "POST", `/profiles/${profile.rid}/permissions`, { open: true })).status).toBe(403);
	expect((await call(other, "DELETE", `/profiles/${profile.rid}`)).status).toBe(403);
	expect((await call(other, "PUT", "/enrollment-profiles/ri.control-panel.main.enrollment.fossantir/default-new-profile", { rid: profile.rid })).status).toBe(403);
	expect((await call(other, "POST", "/profiles", { name: `mine-${suffix}` })).status).toBe(403);

	const read = await (await call(admin, "GET", `/profiles/${profile.rid}`)).json();
	expect(read.name).toBe(`shared-${suffix}`);
	expect(read.config).toBeUndefined();
	expect((await call(admin, "DELETE", `/profiles/${profile.rid}`)).status).toBe(204);
});
