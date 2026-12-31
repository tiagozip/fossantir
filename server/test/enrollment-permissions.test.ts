import { expect, test } from "bun:test";
import type { Service } from "../router";
import svc from "../services/enrollment-permissions";

const rid = "ri.control-panel.main.enrollment.fossantir";

const call = async (method: string, path: string, payload: Record<string, unknown> = {}) => {
	const url = new URL(path, "http://localhost");
	const response = await (svc as Service).handle({
		url,
		path,
		method,
		req: new Request(url, { method }),
		body: async () => payload,
	});
	const text = await response?.text();
	return { status: response?.status, body: text ? JSON.parse(text) : undefined };
};

test("enrollment permissions lists default enrollment roles", async () => {
	const { status, body } = await call("GET", `/control-panel/api/enrollment-permission/${rid}/roles`);
	expect(status).toBe(200);
	const ids = body.roles.map((r: { id: string }) => r.id);
	expect(ids).toContain("enrollment:administrator");
	expect(ids).toContain("enrollment:view-only-user");
	expect(body.roles.every((r: { isDefault: boolean }) => typeof r.isDefault === "boolean")).toBe(true);
});

test("enrollment permissions rejects unknown enrollments", async () => {
	const { status } = await call("GET", "/control-panel/api/enrollment-permission/ri.nope/roles");
	expect(status).toBe(404);
});

test("enrollment role grants round trip through v2 and v1", async () => {
	const principal = { type: "group", group: { groupId: "g-test" } };
	const put = await call("PUT", `/control-panel/api/enrollment-permission/${rid}/role-grants`, {
		changes: { "enrollment:view-only-user": { principalsToAdd: [{ principalId: "g-test", principalType: "GROUP" }], principalsToRemove: [] } },
	});
	expect(put.status).toBe(204);
	const v2 = await call("GET", `/control-panel/api/enrollment-permission/${rid}/role-grants-v2`);
	expect(v2.body.roleGrants["enrollment:view-only-user"]).toContainEqual(principal);
	const v1 = await call("GET", `/control-panel/api/enrollment-permission/${rid}/role-grants`);
	expect(v1.body.roleGrants["enrollment:view-only-user"]).toContainEqual({ principalId: "g-test", principalType: "GROUP" });
	await call("PUT", `/control-panel/api/enrollment-permission/${rid}/role-grants-v2`, {
		changes: { "enrollment:view-only-user": { principalsToAdd: [], principalsToRemove: [principal] } },
	});
	const after = await call("GET", `/control-panel/api/enrollment-permission/${rid}/role-grants-v2`);
	expect(after.body.roleGrants["enrollment:view-only-user"]).not.toContainEqual(principal);
	const bad = await call("PUT", `/control-panel/api/enrollment-permission/${rid}/role-grants-v2`, { changes: { "no-such-role": { principalsToAdd: [] } } });
	expect(bad.status).toBe(400);
});

test("enrollment custom roles can be created, updated and deleted", async () => {
	const created = await call("POST", `/control-panel/api/enrollment-permission/${rid}/custom-roles`, { displayName: "Test operators", description: "d" });
	expect(created.status).toBe(200);
	const role = created.body.createdRole;
	expect(role.isDefault).toBe(false);
	const updated = await call("PUT", `/control-panel/api/enrollment-permission/${rid}/custom-roles`, {
		changes: [
			{ roleId: role.id, changeSequenceNum: 0, change: { type: "enableWorkflow", enableWorkflow: { id: "view-enrollment-workflow" } } },
			{ roleId: role.id, changeSequenceNum: 0, change: { type: "updateName", updateName: { name: "Renamed" } } },
		],
	});
	expect(updated.body.updatedRoles[role.id].trackedWorkflows).toEqual(["view-enrollment-workflow"]);
	expect(updated.body.updatedRoles[role.id].displayName).toBe("Renamed");
	await call("PUT", `/control-panel/api/enrollment-permission/${rid}/custom-roles`, {
		changes: [{ roleId: role.id, changeSequenceNum: 2, change: { type: "deleteRole", deleteRole: {} } }],
	});
	const roles = await call("GET", `/control-panel/api/enrollment-permission/${rid}/roles`);
	expect(roles.body.roles.map((r: { id: string }) => r.id)).not.toContain(role.id);
});
