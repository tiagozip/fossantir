import { expect, test } from "bun:test";
import { currentUser, userContext } from "../lib/current-user";
import { createGroup, createUser, deleteGroup, deleteUser } from "../lib/accounts";
import service from "../services/group-interface";

const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await service.handle({ req: new Request(url), url, path: url.pathname, method, body: async () => payload });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, value: await response.json() };
};

test("GroupInterface manages groups, user memberships, hierarchy, search, deletion, and recovery", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const user = await createUser({ username: `group-interface-${suffix}` });
	const parent = await createGroup(`parent-${suffix}`);
	const child = await createGroup(`child-${suffix}`);
	const createdIds: string[] = [parent.id, child.id];
	try {
		const created = await call("PUT", "/group/create-internal-groups", { groups: [{ name: `created-${suffix}`, description: "created by test", inInvestigationAuthority: true }] });
		createdIds.push(created.value[0].id);
		expect(created.value[0].description).toBe("created by test");
		for (const path of ["/group/load-groups", "/group/load-groups-v2", "/group/admin-load-groups"]) {
			const loaded = await call("PUT", path, { groupIds: [parent.id, child.id] });
			expect(loaded.value.groups.map((g: { id: string }) => g.id)).toEqual([parent.id, child.id]);
		}
		await call("PUT", "/group/add-users-to-groups", { groupIds: [child.id], userIds: [user.id] });
		expect((await call("GET", `/group/membership/groups/${child.id}`)).value.users.map((u: { id: string }) => u.id)).toContain(user.id);
		expect((await call("GET", `/group/membership/users/${user.id}`)).value.groups.map((g: { id: string }) => g.id)).toContain(child.id);
		expect((await call("PUT", "/group/membership/users", { userIds: [user.id] })).value.groupsByUserId[user.id].map((g: { id: string }) => g.id)).toContain(child.id);
		await call("PUT", `/group/membership/group-group/${parent.id}?gid=${child.id}`);
		expect((await call("GET", `/group/membership/group-group/member-groups/${parent.id}`)).value.groups.map((g: { id: string }) => g.id)).toEqual([child.id]);
		expect((await call("GET", `/group/membership/group-group/member-of-groups/${child.id}`)).value.groups.map((g: { id: string }) => g.id)).toEqual([parent.id]);
		expect((await call("GET", `/group/membership/groups/${parent.id}`)).value.users.map((u: { id: string }) => u.id)).toContain(user.id);
		expect((await call("PUT", "/group/group-count/load", { groupIds: [parent.id] })).value.countsByGroupId[parent.id]).toBe(1);
		expect((await call("GET", `/group/invauth-groups?gid=${created.value[0].id}&gid=${parent.id}`)).value.groups.map((g: { id: string }) => g.id)).toEqual([created.value[0].id]);
		expect((await call("GET", `/group/invauth-groups?gid=${parent.id}`)).value.groups).toEqual([]);
		expect((await call("PUT", `/group/membership/group-group/${child.id}?gid=${parent.id}`)).status).toBe(400);
		expect((await call("GET", `/group/membership/groups/${parent.id}?recurseGroupHierarchy=false`)).value.users).toEqual([]);
		const denied = await userContext.run({ ...currentUser(), id: user.id, isAdmin: false, roles: [] }, () => call("DELETE", `/group/groups?gid=${parent.id}`));
		expect(denied.status).toBe(403);
		expect((await call("PUT", "/group/search/groups", { query: suffix, pageSize: 20 })).value.values.length).toBeGreaterThanOrEqual(3);
		await call("DELETE", `/group/membership/group-group/${parent.id}?gid=${child.id}`);
		expect((await call("GET", `/group/membership/group-group/member-groups/${parent.id}`)).value.groups).toEqual([]);
		await call("PUT", "/group/remove-users-from-groups", { groupIds: [child.id], userIds: [user.id] });
		expect((await call("GET", `/group/membership/groups/${child.id}`)).value.users).toEqual([]);
		await call("PUT", "/group/add-users-to-groups", { groupIds: [child.id], userIds: [user.id] });
		await call("DELETE", `/group/membership/groups/${child.id}/all-users`);
		expect((await call("GET", `/group/membership/groups/${child.id}`)).value.users).toEqual([]);
		await call("PUT", "/group/add-users-to-groups", { groupIds: [child.id], userIds: [user.id] });
		await call("DELETE", `/group/membership/users/${user.id}/all-groups`);
		expect((await call("GET", `/group/membership/users/${user.id}`)).value.groups).toEqual([]);
		await call("DELETE", `/group/groups?gid=${created.value[0].id}`);
		expect((await call("PUT", "/group/load-groups", { groupIds: [created.value[0].id] })).value.groups).toEqual([]);
		expect((await call("PUT", "/group/undelete-groups", { groupIds: [created.value[0].id] })).value.groupIds).toEqual([created.value[0].id]);
		expect((await call("PUT", "/group/load-groups", { groupIds: [created.value[0].id] })).value.groups[0].name).toBe(`created-${suffix}`);
	} finally {
		for (const id of createdIds) await deleteGroup(id).catch(() => undefined);
		await deleteUser(user.id);
	}
});
