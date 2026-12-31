import { authenticate } from "../lib/auth";
import { expect, test } from "bun:test";
import approvals from "../services/approvals";
import {
	asCurrent,
	changeMembers,
	createGroup,
	createUser,
	getUser,
} from "../lib/accounts";
import { userContext } from "../lib/current-user";
import { me, org, principals } from "../lib/store";
import multipass from "../services/multipass";
import fossantirAdmin from "../services/fossantir-admin";
import gatekeeper, { resolvePrincipal } from "../services/gatekeeper";
import markings from "../services/markings";

const EVERYONE_ID = "cddb1cdc-0eff-4dda-a2ff-80c7b405ac00";

const call = async (path: string, data?: unknown, token?: string) => {
	const url = new URL(`http://localhost:5320/multipass/api${path}`);
	const method =
		data === undefined
			? "GET"
			: path.startsWith("/internal/") ||
					path.startsWith("/administration/") ||
					path.startsWith("/authz/") ||
					path.startsWith("/preregister/") ||
					path === "/user-logins"
				? "POST"
				: "PUT";
	const req = new Request(url, {
		method,
		headers: token ? { authorization: `Bearer ${token}` } : undefined,
	});
	const service = path.startsWith("/authz/markings/")
		? markings
		: path.startsWith("/authz/")
			? gatekeeper
			: multipass;
	const response = await service.handle({
		req,
		url,
		path: url.pathname,
		method,
		body: async () => data,
	});
	if (!response) throw new Error(`No response for ${path}`);
	expect(
		response.headers.get("content-type")?.startsWith("application/json"),
	).toBe(true);
	if (service === multipass)
		expect(response.headers.get("content-type")).toBe("application/json");
	return { status: response.status, data: await response.json() };
};

test("organization roles honor context filters and list administrators from accounts", async () => {
	const admin = await createUser({ username: "role-root", isAdmin: true });
	const all = await call("/roles/v2/allRoleSets", { contexts: [] });
	const roleSet = all.data.roleSets.organization;
	expect(roleSet.context).toBe("ORGANIZATION");
	const grants = await call("/organizations/role-grants", {
		organizationRid: org.rid,
	});
	for (const [id, entries] of Object.entries(grants.data.principals)) {
		expect(roleSet.roles[id]).toBeDefined();
		expect(entries).toContainEqual({ principalId: admin.id, principalType: "USER" });
	}
	const filtered = await call("/roles/v2/allRoleSets", {
		contexts: ["PROJECT"],
	});
	expect(filtered.data.roleSets).toEqual({});
});

test("group search, detail, principal lookup and membership agree", async () => {
	const member = await createUser({ username: "group-member" });
	const group = await createGroup("ops-team", "keeps things running");
	await changeMembers(group.id, [member.id], []);
	const table = await call("/internal/principal/groups", { query: "OPS" });
	expect(
		table.data.rows.map((row: { group: { id: string } }) => row.group.id),
	).toEqual([group.id]);
	const empty = await call("/internal/principal/groups", {
		query: "no matching group",
	});
	expect(empty.data.rows).toEqual([]);
	const detail = await call(`/groups/${group.id}`);
	expect(detail.data).toEqual(table.data.rows[0].group);
	expect(detail.data.attributes["multipass:description"]).toEqual(["keeps things running"]);
	const bulk = await call("/administration/groups/bulk/load", [group.id, "missing"]);
	expect(bulk.data).toEqual([detail.data]);
	const members = await call(`/administration/groups/${group.id}/members`);
	expect(members.data.map((p: { id: string }) => p.id)).toEqual([member.id]);
	const memberships = await call("/groups/memberships/immediate", {
		principalIds: [member.id, "missing"],
	});
	expect(memberships.data.groupsByPrincipalId[member.id]).toContainEqual({
		principalId: group.id,
		principalType: "GROUP",
	});
	expect(memberships.data.groupsByPrincipalId.missing).toContainEqual({
		principalId: EVERYONE_ID,
		principalType: "GROUP",
	});
	const missing = await call("/groups/missing");
	expect(missing.status).toBe(404);
});

test("directory endpoints retain multipass authentication", async () => {
	const result = await authenticate(
		new Request("http://localhost/multipass/api/roles/v2/allRoleSets", {
			method: "PUT",
			headers: { authorization: "Bearer invalid" },
		}),
	);
	expect(result.kind).toBe("invalid");
});

test("role grants map onto the admin flag and let groups hold the role", async () => {
	const person = await createUser({ username: "grant-target" });
	const grant = { principalId: person.id, principalType: "USER" };
	const change = (add: unknown[], remove: unknown[]) => ({
		organizationRid: org.rid,
		changes: { "organization-administrator": { principalsToAdd: add, principalsToRemove: remove } },
	});
	const added = await call("/organizations/role-grants/update", change([grant, grant], []));
	expect(added.data.principals["organization-administrator"].filter((p: { principalId: string }) => p.principalId === person.id)).toHaveLength(1);
	expect((await getUser(person.id))?.isAdmin).toBe(true);
	await call("/organizations/role-grants/update", change([], [grant]));
	expect((await getUser(person.id))?.isAdmin).toBe(false);
	const group = await createGroup("org-admins");
	const member = await createUser({ username: "grant-member" });
	await changeMembers(group.id, [member.id], []);
	expect((await getUser(member.id))?.isAdmin).toBe(false);
	const groupGrant = { principalId: group.id, principalType: "GROUP" };
	const viaGroup = await call("/organizations/role-grants/update", change([groupGrant], []));
	expect(viaGroup.data.principals["organization-administrator"]).toContainEqual(groupGrant);
	const granted = await getUser(member.id);
	expect(granted?.isAdmin).toBe(true);
	expect(granted?.directAdmin).toBe(false);
	expect(granted?.adminViaGroup).toBe(true);
	const principal = await resolvePrincipal(member.id);
	expect(principal.isAdmin).toBe(true);
	await changeMembers(group.id, [], [member.id]);
	expect((await getUser(member.id))?.isAdmin).toBe(false);
	await changeMembers(group.id, [member.id], []);
	await call("/organizations/role-grants/update", change([], [groupGrant]));
	expect((await getUser(member.id))?.isAdmin).toBe(false);
	const everyone = await call("/organizations/role-grants/update", change([{ principalId: EVERYONE_ID, principalType: "GROUP" }], []));
	expect(everyone.status).toBe(400);
});

test("group details receive view permission and empty marking assignments", async () => {
	const group = principals.find((p) => p.type === "group");
	if (!group) throw new Error("Missing seed group");
	const rid = `ri.multipass..group.${group.id}`;
	const permissions = await call("/authz/batch/operations", [
		rid,
		"ri.multipass..group.missing",
	]);
	expect(permissions.data.resourceToOperationsMap[rid]).toContain(
		"multipass:view-group",
	);
	expect(
		permissions.data.resourceToOperationsMap["ri.multipass..group.missing"],
	).not.toContain("multipass:view-group");
	const result = await call("/authz/markings/access/principals", {
		principalIds: [group.id],
	});
	expect(result.data.categoryAndMarkingIds[group.id]).toEqual({
		categoryIds: [],
		markingIds: [],
		hasHiddenMarkingIds: false,
	});
});

test("group approval policies return a list", async () => {
	const path =
		"/approvals/api/policy/task/resource/ri.multipass..group.cddb1cdc-0eff-4dda-a2ff-80c7b405ac00";
	const url = new URL(`http://localhost:5320${path}`);
	const response = await approvals.handle({
		req: new Request(url),
		url,
		path,
		method: "GET",
		body: async () => undefined,
	});
	const policies = await response?.json();
	expect(policies).toHaveLength(1);
	expect(policies[0]).toMatchObject({
		isDefault: true,
		subtaskType: "multipass:add-internal-realm-group-member",
		contextParam: {
			param: "groupId",
			values: ["ri.multipass..group.cddb1cdc-0eff-4dda-a2ff-80c7b405ac00"],
		},
	});
});

test("users resolve by id, including the signed in admin", async () => {
	const self = await call(`/users/${me.id}`);
	expect(self.status).toBe(200);
	expect(self.data.id).toBe(me.id);
	expect(self.data.username).toBeString();
	const unknown = await call("/users/not-a-known-user");
	expect(unknown.status).toBe(404);
	expect(unknown.data.errorCode).toBe("NOT_FOUND");
});

test("me/logins and user-logins return recent logins from sessions", async () => {
	const logins = await call("/me/logins");
	expect(logins.status).toBe(200);
	expect(Array.isArray(logins.data)).toBe(true);
	if (logins.data.length > 0) {
		expect(logins.data[0].loginTime).toBeNumber();
	}
	const userLogins = await call("/user-logins", [me.id]);
	expect(userLogins.status).toBe(200);
	expect(userLogins.data[me.id]).toBeDefined();
	expect(Array.isArray(userLogins.data[me.id])).toBe(true);
});

test("role configuration tracks workflows the client can discover", async () => {
	const config = await call("/roles/v2/config");
	const workflows = Object.values(config.data.workflows) as {
		id: string;
		contexts: string[];
		operations: string[];
		isDiscoverable: boolean;
		isEntitled: boolean;
	}[];
	expect(workflows.length).toBeGreaterThan(0);
	expect(workflows.some((w) => w.contexts.includes("ORGANIZATION"))).toBe(true);
	expect(workflows.some((w) => w.contexts.includes("ENROLLMENT"))).toBe(true);
	for (const w of workflows) {
		expect(["ORGANIZATION", "ENROLLMENT"]).toContain(w.contexts[0]);
		expect(w.operations.length).toBeGreaterThan(0);
		expect(w.isDiscoverable && w.isEntitled).toBe(true);
	}
	const all = await call("/roles/v2/allRoleSets", { contexts: [] });
	const tracked: string[] = all.data.roleSets.organization.roles["organization-administrator"].trackedWorkflows;
	expect(tracked.length).toBeGreaterThan(0);
	for (const id of tracked) expect(config.data.workflows[id]).toBeDefined();
});

test("administration principals resolve accounts, groups, and captured tag creators", async () => {
	const account = await createUser({ username: "tag-author", displayName: "Tag Author", email: "tag@fossantir.local" });
	const group = await createGroup("tag-reviewers", "reviewers");
	const capturedCreatorId = "69d15602-38af-42bd-ada5-ea04757e2723";
	const batch = await call("/administration/principals", [account.id, group.id, me.id, capturedCreatorId]);
	expect(batch.status).toBe(200);
	expect(batch.data.map((p: { id: string }) => p.id)).toEqual([account.id, group.id, me.id, capturedCreatorId]);
	expect(batch.data[0].username).toBe("tag-author");
	expect(batch.data[0].attributes["multipass:given-name"]).toEqual(["Tag"]);
	expect(batch.data[0].attributes["multipass:family-name"]).toEqual(["Author"]);
	expect(batch.data[1].name).toBe("tag-reviewers");
	expect(batch.data[3].id).toBe(capturedCreatorId);
	expect(batch.data[3].username).toBe(me.username);
	const single = await call(`/administration/principals/${capturedCreatorId}`);
	expect(single.status).toBe(200);
	expect(single.data.id).toBe(capturedCreatorId);
	expect(single.data.username).toBe(me.username);
});


test("group contact details and expirations return empty maps", async () => {
	const res1 = await call("/groups/contact-details", {});
	expect(res1.data).toEqual({ groupContactDetails: {} });

	const res2 = await call("/groups/member-expiration-settings", { groupIds: ["g1", "g2"] });
	expect(res2.data).toEqual({
		groupMemberExpirationSettings: {
			g1: {},
			g2: {},
		}
	});

	const res3 = await call("/groups/expirations/members", { groupIds: ["g1"] });
	expect(res3.data).toEqual({
		expirationsByGroupId: {
			g1: { expirationsByPrincipalId: {} },
		}
	});

	const res4 = await call("/groups/expirations/memberships", { principalIds: ["u1"] });
	expect(res4.data).toEqual({
		expirationsByPrincipalId: {
			u1: { expirationsByGroupId: {} },
		}
	});
});

test("organizations/v2/metadata and organizations/v2/all return organization metadata map keyed by rid", async () => {
	const metadata = await call("/organizations/v2/metadata", [org.rid]);
	expect(metadata.status).toBe(200);
	expect(metadata.data[org.rid]?.organizationRid).toBe(org.rid);
	expect(metadata.data[org.rid]?.displayName).toBe(org.name);

	const all = await call("/organizations/v2/all", {});
	expect(all.status).toBe(200);
	expect(all.data[org.rid]?.organizationRid).toBe(org.rid);
});

test("fine-grained organization roles can be granted to users and groups and enforce scoped permissions", async () => {
	const allSets = await call("/roles/v2/allRoleSets", { contexts: ["ORGANIZATION"] });
	const orgRoles = allSets.data.roleSets.organization.roles;
	expect(orgRoles["organization-administrator"]).toBeDefined();
	expect(orgRoles["organization-user-administrator"]).toBeDefined();
	expect(orgRoles["organization-group-administrator"]).toBeDefined();
	expect(orgRoles["organization-marking-administrator"]).toBeDefined();
	expect(orgRoles["organization-application-builder"]).toBeDefined();
	expect(orgRoles["organization-data-governance-officer"]).toBeDefined();

	const groupAdminUser = await createUser({ username: "scoped-group-admin" });
	const userAdminGroup = await createGroup("user-admins-team", "manages users");
	const userAdminMember = await createUser({ username: "scoped-user-admin" });
	await changeMembers(userAdminGroup.id, [userAdminMember.id], []);

	const updateRes = await call("/organizations/role-grants/update", {
		organizationRid: org.rid,
		changes: {
			"organization-group-administrator": {
				principalsToAdd: [{ principalId: groupAdminUser.id, principalType: "USER" }],
				principalsToRemove: [],
			},
			"organization-user-administrator": {
				principalsToAdd: [{ principalId: userAdminGroup.id, principalType: "GROUP" }],
				principalsToRemove: [],
			},
		},
	});
	expect(updateRes.status).toBe(200);
	expect(updateRes.data.principals["organization-group-administrator"]).toContainEqual({
		principalId: groupAdminUser.id,
		principalType: "USER",
	});
	expect(updateRes.data.principals["organization-user-administrator"]).toContainEqual({
		principalId: userAdminGroup.id,
		principalType: "GROUP",
	});

	const updatedDirect = await getUser(groupAdminUser.id);
	if (!updatedDirect) throw new Error("expected updatedDirect");
	expect(updatedDirect.isAdmin).toBe(false);
	expect(updatedDirect.directRoles).toContain("organization-group-administrator");
	expect(updatedDirect.roles).toContain("organization-group-administrator");

	const updatedMember = await getUser(userAdminMember.id);
	if (!updatedMember) throw new Error("expected updatedMember");
	expect(updatedMember.isAdmin).toBe(false);
	expect(updatedMember.directRoles).not.toContain("organization-user-administrator");
	expect(updatedMember.inheritedRoles).toContain("organization-user-administrator");
	expect(updatedMember.roles).toContain("organization-user-administrator");

	const groupAdminOps = await userContext.run(asCurrent(updatedDirect), () =>
		call("/authz/batch/operations", [org.rid]),
	);
	expect(groupAdminOps.data.resourceToOperationsMap[org.rid]).toContain("multipass:create-group");
	expect(groupAdminOps.data.resourceToOperationsMap[org.rid]).not.toContain("multipass:administer-user");

	const userAdminOps = await userContext.run(asCurrent(updatedMember), () =>
		call("/authz/batch/operations", [org.rid]),
	);
	expect(userAdminOps.data.resourceToOperationsMap[org.rid]).toContain("multipass:administer-user");
	expect(userAdminOps.data.resourceToOperationsMap[org.rid]).not.toContain("multipass:create-group");

	const createdGroupByGroupAdmin = await userContext.run(asCurrent(updatedDirect), () =>
		call("/administration/groups", { name: "scoped-created-group" }),
	);
	expect(createdGroupByGroupAdmin.status).toBe(200);

	const deniedPreregisterByGroupAdmin = await userContext.run(asCurrent(updatedDirect), () =>
		call("/preregister/users/bulk", [{ entityName: "denied-user" }]),
	);
	expect(deniedPreregisterByGroupAdmin.status).toBe(403);

	const preregisteredByUserAdmin = await userContext.run(asCurrent(updatedMember), () =>
		call("/preregister/users/bulk", [{ entityName: "scoped-preregistered-user" }]),
	);
	expect(preregisteredByUserAdmin.status).toBe(200);
	expect(preregisteredByUserAdmin.data).toHaveLength(1);

	const deniedGroupCreateByUserAdmin = await userContext.run(asCurrent(updatedMember), () =>
		call("/administration/groups", { name: "denied-group" }),
	);
	expect(deniedGroupCreateByUserAdmin.status).toBe(403);

	const adminRolesUrl = new URL("http://localhost:5320/fossantir/api/admin/roles");
	const adminRolesRes = await fossantirAdmin.handle({
		req: new Request(adminRolesUrl),
		url: adminRolesUrl,
		path: adminRolesUrl.pathname,
		method: "GET",
		body: async () => undefined,
	});
	expect(adminRolesRes?.status).toBe(200);
	const adminRolesBody = await adminRolesRes?.json();
	expect(adminRolesBody.roles.length).toBeGreaterThanOrEqual(6);
	expect(adminRolesBody.grants["organization-group-administrator"]).toContainEqual({
		principalId: groupAdminUser.id,
		principalType: "USER",
	});
});


