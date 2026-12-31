import { expect, test } from "bun:test";
import type { Service } from "../router";
import { fallbackUser, userContext } from "../lib/current-user";
import roles2 from "../services/roles2";

const call = async (
	service: Service,
	method: string,
	path: string,
	payload: Record<string, unknown> = {},
) => {
	const url = new URL(path, "http://localhost");
	const response = await service.handle({
		url,
		path,
		method,
		req: new Request(url, { method }),
		body: async () => payload,
	});
	return { status: response?.status, body: await response?.json() };
};

test("roles2 serves role metadata under the multipass base", async () => {
	const config = await call(roles2, "GET", "/multipass/api/roles/v2/config");
	expect(config.status).toBe(200);
	expect(Object.keys(config.body.workflows).length).toBeGreaterThan(0);

	const roles = await call(roles2, "GET", "/multipass/api/roles/v2/all");
	expect(roles.body.roles["organization-administrator"].displayName).toBe(
		"Organization administrator",
	);

	const roleSets = await call(roles2, "PUT", "/multipass/api/roles/v2/allRoleSets", {
		contexts: ["ORGANIZATION"],
	});
	expect(roleSets.body.roleSets.organization.roles["organization-administrator"]).toBeDefined();
});

test("roles2 returns current user roles for resources", async () => {
	const resourceRid = "ri.compass.main.folder.root";
	const response = await call(roles2, "POST", "/multipass/api/roles/v2/resources", {
		resourceRids: [resourceRid],
	});
	expect(response.status).toBe(200);
	expect(response.body.rolesByResourceRid[resourceRid]).toContain("organization-administrator");
	expect(response.body.rolesByResourceRid[resourceRid]).toContain("compass:manage");
	expect(response.body.resourceRoles[resourceRid].roleIds).toEqual(response.body.rolesByResourceRid[resourceRid]);
});

test("role sets and their roles persist through create, edit and delete", async () => {
	const base = "/multipass/api/roles/v2";
	const created = await call(roles2, "POST", `${base}/roleSets/create`, {
		context: "PROJECT",
		name: "Analyst roles",
		description: "for analysts",
	});
	expect(created.status).toBe(200);
	const setId = created.body.roleSet.id;
	expect(created.body.roleSet.roles).toEqual({});

	const config = await call(roles2, "GET", `${base}/config`);
	expect(config.body.categoryOrder.length).toBeGreaterThan(0);
	expect(config.body.operations["compass:read-resource"].name).toBe("View resources");

	const role = await call(roles2, "POST", `${base}/create`, {
		roleSetId: setId,
		name: "Analyst",
		template: { type: "none", none: {} },
	});
	const roleId = role.body.createdRole.id;
	const changes = [
		{ roleId, change: { type: "enableOperation", enableOperation: { id: "compass:read-resource" } } },
		{ roleId, change: { type: "enableWorkflowUpdates", enableWorkflowUpdates: { id: "compass-view-workflow" } } },
		{ roleId, change: { type: "updateName", updateName: { name: "Reader" } } },
	];
	const preview = await call(roles2, "POST", `${base}/edit/preview/ordered`, { changes });
	expect(preview.body.activity.updateRoles.updates[0].activity.enableOperation).toEqual({
		operation: "compass:read-resource",
	});
	expect((await call(roles2, "POST", `${base}/edit/ordered`, { changes })).status).toBe(200);

	const all = await call(roles2, "GET", `${base}/all-including-deleted`);
	expect(all.body.defaultOrder).toContain(roleId);
	expect(all.body.roles[roleId]).toMatchObject({
		displayName: "Reader",
		operations: ["compass:read-resource"],
		trackedWorkflows: ["compass-view-workflow"],
	});

	await call(roles2, "POST", `${base}/roleSet/edit`, { id: setId, name: "Readers" });
	const sets = await call(roles2, "PUT", `${base}/allRoleSets`, { contexts: [] });
	expect(sets.body.roleSets[setId].displayName).toBe("Readers");
	expect(Object.keys(sets.body.roleSets[setId].roles)).toEqual([roleId]);

	const deleted = await call(roles2, "POST", `${base}/roleSet/delete`, { id: setId });
	expect(deleted.body.roleSet.id).toBe(setId);
	const after = await call(roles2, "PUT", `${base}/allRoleSets`, { contexts: [] });
	expect(after.body.roleSets[setId]).toBeUndefined();

	const missing = await call(roles2, "POST", `${base}/edit/ordered`, {
		changes: [{ roleId: "nope", change: { type: "deleteRole", deleteRole: {} } }],
	});
	expect(missing.status).toBe(404);
});

test("role set mutations are admin-only", async () => {
	const denied = await userContext.run({ ...fallbackUser, isAdmin: false }, () =>
		call(roles2, "POST", "/multipass/api/roles/v2/roleSets/create", { context: "PROJECT", name: "x" }),
	);
	expect(denied.status).toBe(403);
});

test("every role in a role set carries a template", async () => {
	const sets = await call(roles2, "PUT", "/multipass/api/roles/v2/roleSets", { roleSetIds: [] });
	const roles = Object.values<{ roles: Record<string, { template?: { type: string } }> }>(sets.body.roleSets).flatMap(
		(set) => Object.values(set.roles),
	);
	expect(roles.length).toBeGreaterThan(0);
	expect(roles.every((item) => typeof item.template?.type === "string")).toBe(true);
});
