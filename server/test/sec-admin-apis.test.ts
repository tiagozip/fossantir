import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let admin = { cookie: "", jwt: "" };
let plain = { cookie: "", jwt: "" };
let plainId = "";
let markingId = "";

beforeAll(async () => {
	server = await startServer("fossantir_r18_sec_admin_apis", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "sec admin apis password",
	});
	origin = server.origin;
	admin = await login(origin, "admin", "sec admin apis password");
	await fetch(`${origin}/fossantir/api/admin/users`, {
		method: "POST",
		headers: { "content-type": "application/json", cookie: admin.cookie, origin },
		body: JSON.stringify({ username: "plain", password: "plain user password" }),
	}).then((r) => r.text());
	plain = await login(origin, "plain", "plain user password");
	plainId = (await fetch(`${origin}/multipass/api/whoami`, {
		headers: { cookie: plain.cookie },
	}).then((r) => r.json())).userId;
	const orgCurrent = await fetch(`${origin}/multipass/api/organizations/current`, {
		headers: { cookie: plain.cookie },
	}).then((r) => r.json());
	markingId = String(orgCurrent.rid).split(".").pop() as string;
}, 200000);

afterAll(() => server.stop());

const marking = () => `${origin}/multipass/api/authz/markings/markings/${markingId}`;

test("non-admins cannot grant themselves organization marking declassify permissions", async () => {
	const res = await fetch(marking(), {
		method: "PUT",
		headers: { "content-type": "application/json", cookie: plain.cookie, origin },
		body: JSON.stringify({
			permissionsToAdd: {
				DECLASSIFY: [{ principalId: plainId }],
				USE: [{ principalId: plainId }],
			},
		}),
	});
	expect(res.status).toBe(403);
	const view = await fetch(marking(), { headers: { cookie: admin.cookie } }).then((r) => r.json());
	const declassify: { principalId: string }[] = view.markingPermissionInfo.permissions.DECLASSIFY;
	expect(declassify.some((g) => g.principalId === plainId)).toBe(false);
});

test("admins can still grant organization marking declassify permissions", async () => {
	const res = await fetch(marking(), {
		method: "PUT",
		headers: { "content-type": "application/json", cookie: admin.cookie, origin },
		body: JSON.stringify({
			permissionsToAdd: { DECLASSIFY: [{ principalId: plainId }] },
		}),
	});
	expect(res.status).toBe(200);
	const view = await fetch(marking(), { headers: { cookie: admin.cookie } }).then((r) => r.json());
	const declassify: { principalId: string }[] = view.markingPermissionInfo.permissions.DECLASSIFY;
	expect(declassify.some((g) => g.principalId === plainId)).toBe(true);
	await fetch(marking(), {
		method: "PUT",
		headers: { "content-type": "application/json", cookie: admin.cookie, origin },
		body: JSON.stringify({
			permissionsToRemove: { DECLASSIFY: [{ principalId: plainId }] },
		}),
	});
});

test("non-admins cannot change organization marking guest access", async () => {
	const res = await fetch(`${origin}/multipass/api/authz/markings/access/update`, {
		method: "POST",
		headers: { "content-type": "application/json", cookie: plain.cookie, origin },
		body: JSON.stringify([{ markingId, principalIdsToGrant: [plainId] }]),
	});
	expect(res.status).toBe(403);
	const guests = await fetch(
		`${origin}/multipass/api/authz/markings/access/organizations`,
		{
			method: "POST",
			headers: { "content-type": "application/json", cookie: admin.cookie, origin },
			body: JSON.stringify({ organizationRids: [`ri.multipass..organization.${markingId}`] }),
		},
	).then((r) => r.json());
	const list = Object.values(guests.guests ?? {}).flat() as { principalId: string }[];
	expect(list.some((g) => g.principalId === plainId)).toBe(false);
});

const asJson = (cookie: string) => ({ "content-type": "application/json", cookie, origin });

const createScoped = async (username: string, roles: string[]) => {
	await fetch(`${origin}/fossantir/api/admin/users`, {
		method: "POST",
		headers: asJson(admin.cookie),
		body: JSON.stringify({ username, password: `${username} test password`, roles }),
	}).then((r) => r.text());
	const session = await login(origin, username, `${username} test password`);
	const who = await fetch(`${origin}/multipass/api/whoami`, { headers: { cookie: session.cookie } }).then((r) => r.json());
	return { cookie: session.cookie, id: who.userId as string };
};

const createGroupAs = async (body: Record<string, unknown>) =>
	fetch(`${origin}/fossantir/api/admin/groups`, {
		method: "POST",
		headers: asJson(admin.cookie),
		body: JSON.stringify(body),
	}).then((r) => r.json());

const isAdminNow = async (cookie: string) =>
	(await fetch(`${origin}/multipass/api/whoami`, { headers: { cookie } }).then((r) => r.json())).isAdmin;

test("group administrators cannot join groups that hold roles they lack", async () => {
	const groupAdmin = await createScoped("groupadmin1", ["organization-group-administrator"]);
	const adminGroup = await createGroupAs({ name: "escalation-admins", orgAdmin: true });
	for (const attempt of [
		() =>
			fetch(`${origin}/multipass/api/groups/${adminGroup.id}/members`, {
				method: "POST",
				headers: asJson(groupAdmin.cookie),
				body: JSON.stringify([groupAdmin.id]),
			}),
		() =>
			fetch(`${origin}/multipass/api/administration/groups/bulk/members`, {
				method: "POST",
				headers: asJson(groupAdmin.cookie),
				body: JSON.stringify({ groupIds: [adminGroup.id], principalIds: [groupAdmin.id] }),
			}),
		() =>
			fetch(`${origin}/ai-fde/api/group/add-users-to-groups`, {
				method: "PUT",
				headers: asJson(groupAdmin.cookie),
				body: JSON.stringify({ groupIds: [adminGroup.id], userIds: [groupAdmin.id] }),
			}),
	]) {
		const res = await attempt();
		expect(res.status).toBe(403);
		expect(await isAdminNow(groupAdmin.cookie)).toBe(false);
	}
	const groups = await fetch(`${origin}/fossantir/api/admin/groups`, { headers: { cookie: admin.cookie } }).then((r) => r.json());
	expect(groups.find((g: { id: string }) => g.id === adminGroup.id).members).toEqual([]);
});

test("group administrators cannot delete or edit role-holding groups either", async () => {
	const groupAdmin = await createScoped("groupadmin2", ["organization-group-administrator"]);
	const adminGroup = await createGroupAs({ name: "protected-admins", orgAdmin: true });
	const del = await fetch(`${origin}/multipass/api/groups/${adminGroup.id}`, { method: "DELETE", headers: asJson(groupAdmin.cookie) });
	expect(del.status).toBe(403);
	const bulk = await fetch(`${origin}/multipass/api/administration/groups/bulk/delete`, {
		method: "DELETE",
		headers: asJson(groupAdmin.cookie),
		body: JSON.stringify([adminGroup.id]),
	});
	expect(bulk.status).toBe(403);
	const viaInterface = await fetch(`${origin}/ai-fde/api/group/groups?gid=${adminGroup.id}`, { method: "DELETE", headers: asJson(groupAdmin.cookie) });
	expect(viaInterface.status).toBe(403);
	const groups = await fetch(`${origin}/fossantir/api/admin/groups`, { headers: { cookie: admin.cookie } }).then((r) => r.json());
	expect(groups.some((g: { id: string }) => g.id === adminGroup.id)).toBe(true);
});

test("group administrators can still manage plain groups", async () => {
	const groupAdmin = await createScoped("groupadmin3", ["organization-group-administrator"]);
	const target = await createScoped("plaintarget", []);
	const plainGroup = await createGroupAs({ name: "plain-team" });
	const add = await fetch(`${origin}/multipass/api/groups/${plainGroup.id}/members`, {
		method: "POST",
		headers: asJson(groupAdmin.cookie),
		body: JSON.stringify([target.id]),
	});
	expect(add.status).toBe(204);
	const groups = await fetch(`${origin}/fossantir/api/admin/groups`, { headers: { cookie: admin.cookie } }).then((r) => r.json());
	expect(groups.find((g: { id: string }) => g.id === plainGroup.id).members).toEqual([target.id]);
});

test("group administrators holding every role of a group may manage it", async () => {
	const groupAdmin = await createScoped("groupadmin4", ["organization-group-administrator"]);
	const target = await createScoped("plaintarget2", []);
	const sameRole = await createGroupAs({ name: "group-admins-team", roles: ["organization-group-administrator"] });
	const add = await fetch(`${origin}/multipass/api/groups/${sameRole.id}/members`, {
		method: "POST",
		headers: asJson(groupAdmin.cookie),
		body: JSON.stringify([target.id]),
	});
	expect(add.status).toBe(204);
});

test("user administrators cannot delete or reset two-factor on administrators", async () => {
	const userAdmin = await createScoped("useradmin1", ["organization-user-administrator"]);
	const victim = await createScoped("victimadmin1", ["organization-administrator"]);
	const del = await fetch(`${origin}/multipass/api/administration/users/${victim.id}`, {
		method: "DELETE",
		headers: asJson(userAdmin.cookie),
	});
	expect(del.status).toBe(403);
	const reset = await fetch(`${origin}/twofamanager/api/admin/reset/${victim.id}`, {
		method: "POST",
		headers: asJson(userAdmin.cookie),
		body: "{}",
	});
	expect(reset.status).toBe(403);
	const users = await fetch(`${origin}/fossantir/api/admin/users`, { headers: { cookie: admin.cookie } }).then((r) => r.json());
	expect(users.some((u: { id: string }) => u.id === victim.id)).toBe(true);
});

test("user administrators can still delete plain users", async () => {
	const userAdmin = await createScoped("useradmin2", ["organization-user-administrator"]);
	const target = await createScoped("deletable1", []);
	const del = await fetch(`${origin}/multipass/api/administration/users/${target.id}`, {
		method: "DELETE",
		headers: asJson(userAdmin.cookie),
	});
	expect(del.status).toBe(204);
});

test("admins cannot demote themselves through organization role grants or group membership", async () => {
	const second = await createScoped("secondadmin1", ["organization-administrator"]);
	const adminId = (await fetch(`${origin}/multipass/api/whoami`, { headers: { cookie: second.cookie } }).then((r) => r.json())).userId;
	const direct = await fetch(`${origin}/multipass/api/organizations/role-grants/update`, {
		method: "PUT",
		headers: asJson(second.cookie),
		body: JSON.stringify({
			organizationRid: `ri.multipass..organization.${markingId}`,
			changes: {
				"organization-administrator": {
					principalsToAdd: [],
					principalsToRemove: [{ principalId: adminId, principalType: "USER" }],
				},
			},
		}),
	});
	expect(direct.status).toBe(409);
	expect(await isAdminNow(second.cookie)).toBe(true);
	const viaAccess = await fetch(`${origin}/fossantir/api/admin/users/${adminId}`, {
		method: "PUT",
		headers: asJson(second.cookie),
		body: JSON.stringify({ roles: [] }),
	});
	expect(viaAccess.status).toBe(409);
	expect(await isAdminNow(second.cookie)).toBe(true);
});

test("admins cannot disable or delete themselves through directory routes", async () => {
	const second = await createScoped("secondadmin2", ["organization-administrator"]);
	const self = (await fetch(`${origin}/multipass/api/whoami`, { headers: { cookie: second.cookie } }).then((r) => r.json())).userId;
	const del = await fetch(`${origin}/multipass/api/administration/users/${self}`, { method: "DELETE", headers: asJson(second.cookie) });
	expect(del.status).toBe(409);
	const disable = await fetch(`${origin}/control-panel/api/user-directory/ri.stargate..user-directory.fossantir/user/${self}/set-enabled-status`, {
		method: "PUT",
		headers: asJson(second.cookie),
		body: JSON.stringify({ enabled: false }),
	});
	expect(disable.status).toBe(400);
	expect(await isAdminNow(second.cookie)).toBe(true);
});

test("non-admins cannot write enrollment project limits through the language model alias", async () => {
	const base = `${origin}/language-model-service/api/project-limits/enrollment/ri.multipass..enrollment.main`;
	const put = await fetch(`${base}/project-limit`, {
		method: "PUT",
		headers: asJson(plain.cookie),
		body: JSON.stringify({ limit: 0 }),
	});
	expect(put.status).toBe(403);
	const override = await fetch(`${base}/user-group-override`, {
		method: "POST",
		headers: asJson(plain.cookie),
		body: JSON.stringify({ id: "attacker-override" }),
	});
	expect(override.status).toBe(403);
	const del = await fetch(`${base}/project-limit`, { method: "DELETE", headers: asJson(plain.cookie), body: "{}" });
	expect(del.status).toBe(403);
	const state = await fetch(`${base}/project-limit`, { headers: { cookie: admin.cookie } }).then((r) => r.json());
	expect(state.projectLimit).toBeNull();
	expect(state.userGroupOverrides).toEqual([]);
	const ok = await fetch(`${base}/project-limit`, {
		method: "PUT",
		headers: asJson(admin.cookie),
		body: JSON.stringify({ limit: 5 }),
	});
	expect(ok.status).toBe(200);
});
