import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { fallbackUser, userContext } from "../lib/current-user";
import { org } from "../lib/store";
import { dispatch, loadServices } from "../router";

beforeAll(async () => { await loadServices(); });

const call = async (path: string, method: string, data?: unknown) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(path);
	return response;
};

test("admin roles expose stateful membership and await durable writes", async () => {
	const base = "/control-panel/api/org-admin/admin-role";
	const membersPath = "/control-panel/api/org-admin/admin-role/scheduler-admin/members-v2";
	const path = `${membersPath}?${new URLSearchParams({ orgRid: org.rid })}`;
	const person = await createUser({ username: `role-${crypto.randomUUID()}` });
	const member = { type: "userId", userId: { id: person.id } };
	const unknown = "/control-panel/api/org-admin/admin-role/ri.fossantir.main.sample.1/members-v2";
	expect((await call(unknown, "GET")).status).toBe(400);
	expect((await call(unknown, "PUT", { adminMembers: [member] })).status).toBe(400);
	expect((await call(path, "PUT", { adminMembers: [member] })).status).toBe(204);
	expect(await (await call(path, "GET")).json()).toEqual([member]);
	const otherOrg = createOrganization("Role membership isolation");
	const otherPath = `${membersPath}?${new URLSearchParams({ orgRid: otherOrg.rid })}`;
	expect(await (await call(otherPath, "GET")).json()).toEqual([]);
	const group = { type: "group", group: { id: crypto.randomUUID() } };
	expect((await call(membersPath, "PUT", { orgRid: otherOrg.rid, adminMembers: [group] })).status).toBe(204);
	expect(await (await call(otherPath, "GET")).json()).toEqual([group]);
	const everyone = { type: "everyone", everyone: { organizationRid: otherOrg.rid } };
	expect((await call(otherPath, "PUT", { adminMembers: [everyone] })).status).toBe(204);
	expect(await (await call(otherPath, "GET")).json()).toEqual([everyone]);
	for (const invalid of ["invalid", [member, null], [{ type: "group", group: {} }], [everyone]]) {
		expect((await call(path, "PUT", { adminMembers: invalid })).status).toBe(400);
	}
	expect(await (await call(path, "GET")).json()).toEqual([member]);
	setOrganizationMembers(otherOrg.rid, [person.id]);
	await userContext.run({ ...fallbackUser, id: person.id, isAdmin: true }, async () => {
		expect(await (await call(otherPath, "GET")).json()).toEqual([everyone]);
		expect((await call(path, "GET")).status).toBe(403);
		expect((await call(path, "PUT", { adminMembers: [] })).status).toBe(403);
	});
	expect(await (await call(path, "GET")).json()).toEqual([member]);
	const bulkPath = "/control-panel/api/org-admin/admin-role/members";
	expect(await (await call(bulkPath, "PUT", { orgRid: otherOrg.rid, adminRoleIds: ["scheduler-admin"] })).json()).toEqual({ principalsByAdminRoleId: { "scheduler-admin": [everyone] } });
	const bulk = await call(bulkPath, "PUT", { adminRoleIds: ["scheduler-admin", "magritte-admin", "unknown"] });
	expect(bulk.status).toBe(200);
	expect(await bulk.json()).toEqual({ principalsByAdminRoleId: { "scheduler-admin": [member], "magritte-admin": [] } });
	const filtered = await call(bulkPath, "PUT", { adminRoleIds: ["magritte-admin"] });
	expect(await filtered.json()).toEqual({ principalsByAdminRoleId: { "magritte-admin": [] } });
	const listed = await (await call(base, "GET")).json();
	expect(listed.adminRoles.find((r: { adminRoleId: string }) => r.adminRoleId === "scheduler-admin").memberCount).toBe(1);
	const stored = await kvGet<{ entries: [string, unknown[]][] }>("control-panel", "admin-role-members");
	const persisted = new Map(stored?.entries);
	expect(persisted.get("scheduler-admin")).toEqual([member]);
	expect(persisted.get(`${otherOrg.rid}:scheduler-admin`)).toEqual([everyone]);
	const denied = await userContext.run({ ...fallbackUser, isAdmin: false }, () => call(path, "PUT", { adminMembers: [] }));
	expect(denied.status).toBe(403);
	expect(await (await call(path, "GET")).json()).toEqual([member]);
	await call(path, "PUT", { adminMembers: [] });
	expect((await (await call(base, "GET")).json()).adminRoles.find((r: { adminRoleId: string }) => r.adminRoleId === "scheduler-admin").memberCount).toBe(0);
	expect(await (await call(bulkPath, "PUT", { adminRoleIds: ["scheduler-admin"] })).json()).toEqual({ principalsByAdminRoleId: { "scheduler-admin": [] } });
});
