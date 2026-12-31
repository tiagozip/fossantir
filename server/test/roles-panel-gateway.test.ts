import { expect, test } from "bun:test";
import { addMember, createGroup, createUser, refreshPrincipals } from "../lib/accounts";
import { fallbackUser } from "../lib/current-user";
import { resources } from "../lib/store";
import { applyGrantPatches } from "../services/compass-extras";
import gateway from "../services/graphql-gateway";

const named = async (name: string, variables: Record<string, unknown> = {}) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => ({ requests: [{ name, variables }] }),
	});
	const event = (await response?.text())?.trim().replace(/^data:/, "");
	return JSON.parse(event ?? "{}").data;
};

test("roles panel lists the compass role set and stored role grants", async () => {
	const rid = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const now = new Date().toISOString();
	resources.push({
		rid,
		type: "compass-project",
		name: "roles panel",
		parent: null,
		createdAt: now,
		updatedAt: now,
		createdBy: fallbackUser.id,
	});
	applyGrantPatches(rid, [
		{
			patchOperation: "ADD",
			roleGrant: { role: "compass:view", principal: { type: "EVERYONE", id: "" } },
		},
	]);
	const data = await named("RolesPanelQuery", {
		resourceRid: rid,
		branchName: "master",
	});
	const metadata = data.resourceMetadata;
	const roleSet = metadata.projectSettings.roleSets[0];
	expect(roleSet.roles.map((role: { id: string }) => role.id)).toEqual([
		"compass:manage",
		"compass:edit",
		"compass:view",
		"compass:discover",
	]);
	expect(metadata.everyoneRoles.map((role: { id: string }) => role.id)).toEqual([
		"compass:view",
	]);
	const owner = metadata.roleGrants.find(
		(grant: { principal: { id: string } }) =>
			grant.principal.id === fallbackUser.id,
	);
	expect(owner.roles.map((role: { id: string }) => role.id)).toEqual([
		"compass:manage",
	]);
	expect(owner.access.satisfiesMandatoryControls).toBe(true);
	expect(metadata.resource.permissionsV2.canEditSettings).toBe(true);
});

const place = (parent: string | null, type: "compass-folder" | "compass-project", createdBy = fallbackUser.id) => {
	const rid = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const now = new Date().toISOString();
	resources.push({ rid, type, name: rid.slice(-8), parent, createdAt: now, updatedAt: now, createdBy });
	return rid;
};

const rolesPanel = async (resourceRid: string) => (await named("RolesPanelQuery", { resourceRid, branchName: "master" })).resourceMetadata;

test("the roles panel shows grants a project inherits from its space until it has its own", async () => {
	const { id: groupId } = await createGroup(`inherited-${crypto.randomUUID().slice(0, 8)}`);
	await refreshPrincipals();
	const space = place(null, "compass-folder");
	const project = place(space, "compass-project");
	const grant = (role: string, id: string) => ({ patchOperation: "ADD", roleGrant: { role, principal: { type: "GROUP", id } } });
	applyGrantPatches(space, [grant("compass:view", groupId)]);
	const inherited = (await rolesPanel(project)).projectPreview.inheritedRoleGrants;
	const found = inherited.find((item: { principal: { id: string } }) => item.principal.id === groupId);
	expect(found.roles.map((role: { id: string }) => role.id)).toEqual(["compass:view"]);
	expect(found.access.satisfiesMandatoryControls).toBe(true);
	applyGrantPatches(project, [grant("compass:edit", groupId)]);
	const preview = (await named("ProjectMembersQuery", { projectRid: project })).resourceMetadata.projectPreview;
	expect(preview.inheritedRoleGrants).toEqual([]);
	expect(preview.projectRoleGrants.map((item: { principal: { id: string } }) => item.principal.id)).toContain(groupId);
});

test("a granted group lists its active members", async () => {
	const { id: groupId } = await createGroup(`members-${crypto.randomUUID().slice(0, 8)}`);
	const member = await createUser({ username: `member-${crypto.randomUUID().slice(0, 8)}`, isAdmin: false });
	const outsider = await createUser({ username: `outsider-${crypto.randomUUID().slice(0, 8)}`, isAdmin: false });
	await addMember(groupId, member.id);
	await refreshPrincipals();
	const project = place(null, "compass-project");
	applyGrantPatches(project, [{ patchOperation: "ADD", roleGrant: { role: "compass:view", principal: { type: "GROUP", id: groupId } } }]);
	const { roleGrants } = (await named("RolesPanelPrincipalSelectorViewAllProjectMembersQuery", { rid: project })).resourceMetadata;
	const group = roleGrants.find((item: { principal: { id: string } }) => item.principal.id === groupId).principal;
	const ids = group.membersIncludingTransitive.map((item: { id: string }) => item.id);
	expect(ids).toEqual([member.id]);
	expect(ids).not.toContain(outsider.id);
	const { principal } = await named("GetGroupMembers", { group: groupId });
	expect(principal.membersIncludingTransitive.map((item: { id: string }) => item.id)).toEqual([member.id]);
});
