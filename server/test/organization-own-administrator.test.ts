import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { setOrganizationMembers } from "../lib/access";
import { changeMembers, createGroup, getUser } from "../lib/accounts";
import type { CurrentUser } from "../lib/current-user";
import { org } from "../lib/store";
import { loadServices } from "../router";
import { createTask } from "../services/approvals";
import { call, newUser } from "./sec-svc-21-helpers";

const base = "/multipass/api/organizations";
let root: CurrentUser;
let mine: CurrentUser;
let theirs: CurrentUser;
let userManager: CurrentUser;
let member: CurrentUser;
let own: string;
let other: string;

const stored = (rid: string) => kvGet<Record<string, any>>("multipass-organization-management", rid);
const send = async (user: CurrentUser, method: string, path: string, data?: unknown) => (await call(user, method, `${base}${path}`, data)).status;
const administrators = (rid: string, principalIdMap: Record<string, string[]>, user = root) => send(user, "POST", `/${rid}/administrators`, { principalIdMap });
const createOrganization = async (displayName: string) => (await (await call(root, "POST", base, { displayName })).json()).rid as string;

beforeAll(async () => {
	await loadServices();
	root = await newUser("own-root", true);
	[mine, theirs, userManager, member] = await Promise.all(["own-mine", "own-theirs", "own-users", "own-member"].map((name) => newUser(name)));
	[own, other] = [await createOrganization("Own"), await createOrganization("Other")];
	setOrganizationMembers(own, [mine.id, userManager.id, member.id]);
	setOrganizationMembers(other, [theirs.id]);
	expect(await administrators(own, { [mine.id]: ["ADMIN"], [userManager.id]: ["USER"] })).toBe(200);
	expect(await administrators(other, { [theirs.id]: ["ADMIN"] })).toBe(200);
});

const permissions = async (user: CurrentUser, rid: string) => (await (await call(user, "PUT", `${base}/v2/permissions`, [rid])).json())[rid];

test("an organization administrator edits that organization", async () => {
	expect(await send(mine, "PUT", `/${own}`, { displayName: "Own renamed", description: "changed" })).toBe(200);
	expect(await administrators(own, { [member.id]: ["GROUP"] }, mine)).toBe(200);
	expect(await send(mine, "PUT", "/principal-visibility-settings/update", { organizationRid: own, settings: { allowUserVisibility: false } })).toBe(200);
	expect(await send(mine, "PUT", "/permissions", [{ organizationRid: own, additionalPermissions: { [other]: { allowDiscoverUsers: true } } }])).toBe(204);
	expect(await stored(own)).toMatchObject({ displayName: "Own renamed", description: "changed", administrators: { [mine.id]: ["ADMIN"], [member.id]: ["GROUP"] }, crossOrganizationPermissions: { [other]: { allowDiscoverUsers: true } } });
	expect(await kvGet("multipass-organization-visibility", own)).toMatchObject({ allowUserVisibility: false });
	expect(await permissions(mine, own)).toMatchObject({ canAdminister: true, canEdit: true });
});

test("an organization administrator cannot change another organization", async () => {
	const before = await stored(other);
	expect(await send(mine, "PUT", `/${other}`, { displayName: "Taken" })).toBe(403);
	expect(await administrators(other, { [mine.id]: ["ADMIN"] }, mine)).toBe(403);
	expect(await send(mine, "PUT", "/principal-visibility-settings/update", { organizationRid: other, settings: { allowUserVisibility: false } })).toBe(403);
	expect(await send(mine, "PUT", "/permissions", [{ organizationRid: other, additionalPermissions: { [own]: { allowDiscoverUsers: true } } }])).toBe(403);
	expect(await send(mine, "PUT", "/permissions", [{ organizationRid: own, additionalPermissions: {} }, { organizationRid: other, additionalPermissions: { [own]: { allowDiscoverUsers: true } } }])).toBe(403);
	expect(await send(mine, "DELETE", "/permissions", [{ organizationRid1: own, organizationRid2: other }])).toBe(403);
	expect(await stored(other)).toEqual(before);
	expect(await kvGet("multipass-organization-visibility", other)).toBeFalsy();
	expect(await permissions(mine, other)).toMatchObject({ canAdminister: false, canEdit: false });
});

test("an organization administrator gains no instance-wide power", async () => {
	expect(await send(mine, "POST", "", { displayName: "Extra" })).toBe(403);
	expect(await send(mine, "DELETE", `/${own}`)).toBe(403);
	for (const [method, action] of [["PUT", "disable"], ["PUT", "register-for-deletion"], ["PUT", "unregister-for-deletion"], ["POST", "undelete"]]) expect(await send(mine, method, `/${own}/${action}`)).toBe(403);
	expect(await send(mine, "PUT", `/${org.rid}`, { displayName: "Taken" })).toBe(403);
	expect(await administrators(org.rid, { [mine.id]: ["ADMIN"] }, mine)).toBe(403);
	expect(await administrators(own, { [mine.id]: ["ADMIN", "organization-administrator"] }, mine)).toBe(200);
	expect((await getUser(mine.id))?.isAdmin).toBe(false);
	expect((await getUser(mine.id))?.roles ?? []).not.toContain("organization-administrator");
	const role = "/control-panel/api/org-admin/admin-role/control-panel-it-admin/members-v2";
	expect((await call(mine, "PUT", role, { orgRid: own, adminMembers: [{ type: "userId", userId: { id: mine.id } }] })).status).toBe(403);
});

test("lesser grants, plain members and strangers cannot edit an organization", async () => {
	const before = await stored(own);
	for (const user of [userManager, member, theirs]) {
		expect(await send(user, "PUT", `/${own}`, { displayName: "Taken" })).toBe(403);
		expect(await administrators(own, { [user.id]: ["ADMIN"] }, user)).toBe(403);
		expect(await send(user, "PUT", "/principal-visibility-settings/update", { organizationRid: own, settings: { allowUserVisibility: true } })).toBe(403);
		expect(await permissions(user, own)).toMatchObject({ canAdminister: false, canEdit: false });
	}
	expect(await stored(own)).toEqual(before);
});

test("a group grant works, and a revoked, disabled or deleted organization grant does not", async () => {
	const group = await createGroup(`own-${crypto.randomUUID().slice(0, 8)}`);
	const person = await newUser("own-grouped");
	await changeMembers(group.id, [person.id], []);
	const rid = await createOrganization("Lifecycle");
	expect(await administrators(rid, { [group.id]: ["ADMIN"] })).toBe(200);
	expect(await send(person, "PUT", `/${rid}`, { description: "by group" })).toBe(200);
	expect(await send(root, "PUT", `/${rid}/disable`)).toBe(204);
	expect(await send(person, "PUT", `/${rid}`, { description: "disabled" })).toBe(403);
	expect(await send(root, "POST", `/${rid}/undelete`)).toBe(204);
	expect(await send(person, "PUT", `/${rid}`, { description: "restored" })).toBe(200);
	expect(await send(root, "DELETE", `/${rid}`)).toBe(204);
	expect(await send(person, "PUT", `/${rid}`, { description: "deleted" })).toBe(403);
	expect(await send(root, "POST", `/${rid}/undelete`)).toBe(204);
	expect(await administrators(rid, { [group.id]: [] })).toBe(200);
	expect(await send(person, "PUT", `/${rid}`, { description: "revoked" })).toBe(403);
	expect((await stored(rid))?.description).toBe("restored");
});

test("the default organization's administrator edits it without gaining other power", async () => {
	const person = await newUser("own-default");
	const before = await stored(org.rid);
	expect(await administrators(org.rid, { [person.id]: ["ADMIN"] })).toBe(204);
	expect(await send(person, "PUT", `/${org.rid}`, { description: "by its administrator" })).toBe(204);
	expect((await stored(org.rid))?.description).toBe("by its administrator");
	expect(await administrators(org.rid, { [member.id]: ["USER"] }, person)).toBe(204);
	expect(await send(person, "PUT", `/${own}`, { displayName: "Taken" })).toBe(403);
	expect(await send(person, "POST", "", { displayName: "Extra" })).toBe(403);
	for (const path of ["/settings", "/organization/settings", `/organizations/${org.rid}/settings`]) expect((await call(person, "PUT", `/control-panel/api${path}`, { sessionTimeoutMinutes: 1 })).status).toBe(403);
	expect(await administrators(org.rid, { [person.id]: [], [member.id]: [] })).toBe(204);
	expect(await send(root, "PUT", `/${org.rid}`, { description: before?.description ?? "" })).toBe(204);
});

test("shared control panel settings change only for an instance administrator", async () => {
	const path = "/control-panel/api/settings";
	const read = async () => (await call(root, "GET", path)).json();
	const before = await read();
	for (const method of ["PUT", "POST"]) expect((await call(member, method, path, { allowExternalSharing: true })).status).toBe(403);
	expect(await read()).toEqual(before);
	expect((await call(root, "PUT", path, { allowExternalSharing: true })).status).toBe(200);
	expect((await read()).allowExternalSharing).toBe(true);
	await call(root, "PUT", path, { allowExternalSharing: before.allowExternalSharing });
});

test("administrator role members and subdomain requests are hidden from strangers", async () => {
	const outsider = await newUser("own-outsider");
	const roles = "/control-panel/api/org-admin/admin-role/members";
	const query = { orgRid: other, adminRoleIds: ["control-panel-it-admin"] };
	expect((await call(outsider, "PUT", roles, query)).status).toBe(403);
	for (const user of [theirs, root]) expect((await call(user, "PUT", roles, query)).status).toBe(200);
	const enrollment = `ri.control-panel.main.enrollment.${crypto.randomUUID()}`;
	const subdomain = `own-${crypto.randomUUID().slice(0, 8)}`;
	const { taskRid } = createTask({ taskType: "control-panel:register-subdomain", title: "Register", reviewers: [root.id], request: { subdomain, enrollmentRid: enrollment, enrollment }, subtasks: [] }, member.id);
	const seen = async (user: CurrentUser) => [
		Object.keys(await (await call(user, "PUT", "/control-panel/api/subdomain/subdomain-registration-requests", [taskRid])).json()).length,
		(await (await call(user, "GET", `/control-panel/api/subdomain/enrollments/${enrollment}/pending-registration`)).json()).length,
	];
	for (const user of [member, root]) expect(await seen(user)).toEqual([1, 1]);
	expect(await seen(outsider)).toEqual([0, 0]);
});

test("administrator lists are shown only to an organization's people and instance admins", async () => {
	const outsider = await newUser("own-reader");
	const marking = own.split(".").pop() as string;
	const lists = async (user: CurrentUser, rid: string) => {
		const all = (await (await call(user, "GET", `${base}/all`)).json()).find((item: { rid: string }) => item.rid === rid);
		const [info] = await (await call(user, "POST", `${base}/info`, [rid])).json();
		const [byMarking] = rid === own ? await (await call(user, "POST", `${base}/info/markingIds`, [marking])).json() : [info];
		const found = [all, info, byMarking, await permissions(user, rid)];
		expect(found.slice(0, 3).every((item) => item.displayName)).toBe(true);
		return found.map((item) => Object.keys(item.administrators).includes(rid === own ? mine.id : theirs.id));
	};
	for (const user of [mine, userManager, member, root]) expect(await lists(user, own)).toEqual([true, true, true, true]);
	for (const user of [outsider, theirs]) expect(await lists(user, own)).toEqual([false, false, false, false]);
	expect(await lists(mine, other)).toEqual([false, false, false, false]);
	setOrganizationMembers(own, [mine.id, member.id]);
	expect(await lists(userManager, own)).toEqual([true, true, true, true]);
	setOrganizationMembers(own, [mine.id, userManager.id, member.id]);
	const shared = await newUser("own-shared", true);
	expect(Object.keys((await permissions(shared, org.rid)).administrators)).toContain(shared.id);
	expect(Object.keys((await permissions(outsider, org.rid)).administrators)).toContain(shared.id);
	expect((await permissions(theirs, org.rid)).administrators).toEqual({});
});
