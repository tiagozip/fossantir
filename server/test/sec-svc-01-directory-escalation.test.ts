import { expect, test } from "bun:test";
import { createGroup, createUser, getUser, grantOrganizationRole } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import multipass from "../services/multipass";

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost/multipass/api${path}`);
	const response = await userContext.run(user, () =>
		multipass.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => data }),
	);
	if (!response) throw new Error(`no response for ${method} ${path}`);
	return response;
};

const scoped = async (role: string) => {
	const account = await createUser({ username: `scoped-${crypto.randomUUID().slice(0, 8)}`, roles: [role] });
	return { id: account.id, username: account.username, displayName: account.username, email: "", isAdmin: false, roles: [role] } as CurrentUser;
};

test("a group administrator cannot join a group that grants organization administrator", async () => {
	const actor = await scoped("organization-group-administrator");
	const admins = await createGroup(`admins-${crypto.randomUUID().slice(0, 8)}`);
	await grantOrganizationRole("GROUP", admins.id, "organization-administrator");
	const bulk = await call(actor, "POST", "/administration/groups/bulk/members", { groupIds: [admins.id], principalIds: [actor.id] });
	expect(bulk.status).toBe(403);
	const direct = await call(actor, "POST", `/groups/${admins.id}/members`, [actor.id]);
	expect(direct.status).toBe(403);
	expect((await getUser(actor.id))?.isAdmin).toBe(false);
	const renamed = await call(actor, "POST", `/groups/${admins.id}/name`, "renamed");
	expect(renamed.status).toBe(403);
	const deleted = await call(actor, "DELETE", `/groups/${admins.id}`);
	expect(deleted.status).toBe(403);
});

test("a group administrator cannot pick up a role they do not hold through a group", async () => {
	const actor = await scoped("organization-group-administrator");
	const builders = await createGroup(`builders-${crypto.randomUUID().slice(0, 8)}`);
	await grantOrganizationRole("GROUP", builders.id, "organization-user-administrator");
	const bulk = await call(actor, "POST", "/administration/groups/bulk/members", { groupIds: [builders.id], principalIds: [actor.id] });
	expect(bulk.status).toBe(403);
	expect((await getUser(actor.id))?.roles).not.toContain("organization-user-administrator");
});

test("a group administrator still manages ordinary groups", async () => {
	const actor = await scoped("organization-group-administrator");
	const plain = await createGroup(`plain-${crypto.randomUUID().slice(0, 8)}`);
	const member = await createUser({ username: `member-${crypto.randomUUID().slice(0, 8)}` });
	const added = await call(actor, "POST", "/administration/groups/bulk/members", { groupIds: [plain.id], principalIds: [member.id] });
	expect(added.status).toBe(204);
	expect((await getUser(member.id))?.groups).toContain(plain.id);
});

test("a user administrator cannot delete an administrator", async () => {
	const actor = await scoped("organization-user-administrator");
	const admin = await createUser({ username: `victim-${crypto.randomUUID().slice(0, 8)}`, isAdmin: true });
	const response = await call(actor, "DELETE", `/administration/users/${admin.id}`);
	expect(response.status).toBe(403);
	expect(await getUser(admin.id)).toBeDefined();
	const ordinary = await createUser({ username: `ordinary-${crypto.randomUUID().slice(0, 8)}` });
	expect((await call(actor, "DELETE", `/administration/users/${ordinary.id}`)).status).toBe(204);
	expect(await getUser(ordinary.id)).toBeUndefined();
});
