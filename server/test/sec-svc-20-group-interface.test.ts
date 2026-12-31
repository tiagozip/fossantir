import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let admin = { cookie: "" };
let mallory = { cookie: "" };
let malloryId = "";
let adminGroupId = "";
let plainGroupId = "";

const asAdmin = (path: string, method: string, data?: unknown) =>
	fetch(`${origin}${path}`, {
		method,
		headers: { "content-type": "application/json", cookie: admin.cookie, origin },
		body: data === undefined ? undefined : JSON.stringify(data),
	});

const asMallory = (path: string, method: string, data?: unknown) =>
	fetch(`${origin}${path}`, {
		method,
		headers: { "content-type": "application/json", cookie: mallory.cookie, origin },
		body: data === undefined ? undefined : JSON.stringify(data),
	});

beforeAll(async () => {
	server = await startServer("fossantir_sec_svc_20_groups", {
		FOSSANTIR_ADMIN_USERNAME: "root",
		FOSSANTIR_ADMIN_PASSWORD: "root password 1",
	});
	origin = server.origin;
	admin = await login(origin, "root", "root password 1");
	const created = await asAdmin("/fossantir/api/admin/users", "POST", {
		username: "mallory",
		password: "mallory password 1",
		roles: ["organization-group-administrator"],
	});
	expect(created.status).toBe(200);
	malloryId = (await created.json()).id;
	const adminGroup = await asAdmin("/fossantir/api/admin/groups", "POST", {
		name: "keepers",
		roles: ["organization-administrator"],
	});
	expect(adminGroup.status).toBe(200);
	adminGroupId = (await adminGroup.json()).id;
	const plainGroup = await asAdmin("/fossantir/api/admin/groups", "POST", { name: "readers" });
	expect(plainGroup.status).toBe(200);
	plainGroupId = (await plainGroup.json()).id;
	mallory = await login(origin, "mallory", "mallory password 1");
	expect(mallory.cookie).not.toBe("undefined");
}, 180_000);

afterAll(() => server.stop());

const isAdminNow = async () =>
	(await (await asMallory("/multipass/api/me", "GET")).json()).isAdmin === true;

test("a group administrator cannot add themselves to an organization-admin group", async () => {
	const response = await asMallory("/ai-fde/api/group/add-users-to-groups", "PUT", {
		groupIds: [adminGroupId],
		userIds: [malloryId],
	});
	expect(response.status).toBe(403);
	expect(await isAdminNow()).toBe(false);
});

test("a group administrator cannot strip members out of an organization-admin group", async () => {
	const response = await asMallory("/ai-fde/api/group/remove-users-from-groups", "PUT", {
		groupIds: [adminGroupId],
		userIds: [malloryId],
	});
	expect(response.status).toBe(403);
});

test("a group administrator cannot delete or empty an organization-admin group", async () => {
	expect(
		(await asMallory(`/ai-fde/api/group/groups?gid=${adminGroupId}`, "DELETE")).status,
	).toBe(403);
	expect(
		(await asMallory(`/ai-fde/api/group/membership/groups/${adminGroupId}/all-users`, "DELETE")).status,
	).toBe(403);
	const groups = await (await asAdmin("/fossantir/api/admin/groups", "GET")).json();
	expect(groups.some((group: { id: string }) => group.id === adminGroupId)).toBe(true);
});

test("a group administrator still manages ordinary groups", async () => {
	const added = await asMallory("/ai-fde/api/group/add-users-to-groups", "PUT", {
		groupIds: [plainGroupId],
		userIds: [malloryId],
	});
	expect(added.status).toBe(200);
	const members = await (
		await asMallory(`/ai-fde/api/group/membership/groups/${plainGroupId}`, "GET")
	).json();
	expect(members.users.map((user: { id: string }) => user.id)).toContain(malloryId);
	const removed = await asMallory("/ai-fde/api/group/remove-users-from-groups", "PUT", {
		groupIds: [plainGroupId],
		userIds: [malloryId],
	});
	expect(removed.status).toBe(200);
});
