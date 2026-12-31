import { beforeAll, expect, test } from "bun:test";
import { changeMembers, createGroup, createUser, deleteGroup, deleteUser } from "../lib/accounts";
import { userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(async () => {
	await loadServices();
});

const call = async (path: string, method: string, payload?: unknown, behalf?: string) => {
	const url = new URL(`http://localhost/multipass/api${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json", ...(behalf ? { "On-Behalf-Of": behalf } : {}) },
		body: payload === undefined ? undefined : JSON.stringify(payload),
	});
	const res = await dispatch(req, url, url.pathname);
	if (!res) throw new Error(`Unhandled ${path}`);
	return { status: res.status, value: await res.json() };
};

test("GroupAdministrationService reads membership and updates persisted group attributes", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const member = await createUser({ username: `membership-${suffix}` });
	const group = await createGroup(`membership-${suffix}`);
	try {
		await changeMembers(group.id, [member.id], []);
		for (const path of ["/groups/members/all", "/groups/members/immediate"]) {
			const result = await call(path, "PUT", { groupIds: [group.id] });
			expect(result.status).toBe(200);
			expect(result.value.memberPrincipalIdsByGroupId[group.id]).toEqual([member.id]);
			expect(result.value.principals.map((principal: { id: string }) => principal.id)).toEqual([member.id]);
		}
		for (const path of ["/groups/memberships/all/on-behalf-of", "/groups/memberships/immediate/on-behalf-of"]) {
			const result = await call(path, "GET", undefined, member.id);
			expect(result.status).toBe(200);
			expect(result.value.groups.some((item: { id: string }) => item.id === group.id)).toBe(true);
		}
		for (const path of ["/groups/members/all", "/groups/members/immediate"]) {
			const duplicate = await call(path, "PUT", { groupIds: [group.id, group.id] });
			expect(duplicate.value.principals.map((principal: { id: string }) => principal.id)).toEqual([member.id]);
			const empty = await call(path, "PUT", { groupIds: [] });
			expect(empty.value).toEqual({ memberPrincipalIdsByGroupId: {}, principals: [] });
		}
		const memberships = await call("/groups/memberships/all", "PUT", { principalIds: [member.id] });
		expect(memberships.status).toBe(200);
		expect(memberships.value.groupsByPrincipalId[member.id]).toContainEqual({ principalId: group.id, principalType: "GROUP" });
		const empty = await call("/groups/memberships/all", "PUT", { principalIds: [] });
		expect(empty.value.groupsByPrincipalId).toEqual({});
		const update = await call("/groups/update", "POST", { groupId: group.id, name: `renamed-${suffix}`, attributes: { "multipass:description": ["Updated"], "test:custom": ["hello"] } });
		expect(update.status).toBe(200);
		expect(update.value.name).toBe(`renamed-${suffix}`);
		const read = await call(`/groups/${group.id}`, "GET");
		expect(read.value.attributes["multipass:description"]).toEqual(["Updated"]);
		expect(read.value.attributes["test:custom"]).toEqual(["hello"]);
		const denied = await userContext.run({ id: member.id, username: member.username, email: "", displayName: "Member", isAdmin: false }, () => call("/groups/update", "POST", { groupId: group.id, name: "bad" }));
		expect(denied.status).toBe(403);
		await changeMembers(group.id, [], [member.id]);
		for (const path of ["/groups/members/all", "/groups/members/immediate"]) {
			const removed = await call(path, "PUT", { groupIds: [group.id] });
			expect(removed.status).toBe(200);
			expect(removed.value.memberPrincipalIdsByGroupId[group.id]).toEqual([]);
			expect(removed.value.principals).toEqual([]);
		}
		for (const path of ["/groups/memberships/all/on-behalf-of", "/groups/memberships/immediate/on-behalf-of"]) {
			const removed = await call(path, "GET", undefined, member.id);
			expect(removed.status).toBe(200);
			expect(removed.value.groups.some((item: { id: string }) => item.id === group.id)).toBe(false);
		}
		await changeMembers(group.id, [member.id], []);
		for (const path of ["/groups/memberships/all/on-behalf-of", "/groups/memberships/immediate/on-behalf-of"]) {
			const restored = await call(path, "GET", undefined, member.id);
			expect(restored.value.groups.some((item: { id: string }) => item.id === group.id)).toBe(true);
		}
	} finally {
		await deleteGroup(group.id);
		await deleteUser(member.id);
	}
});
