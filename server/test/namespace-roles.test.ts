import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
import { kvGet } from "../db";

beforeAll(async () => { await loadServices(); });
const call = async (path: string, method: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
	const res = await dispatch(req, url, url.pathname);
	if (!res) throw new Error(`unhandled ${path}`);
	expect(res.status).toBe(200);
	return res.json();
};

test("namespace roles, workflows and grants persist per namespace", async () => {
	const name = `roles-${crypto.randomUUID()}`;
	const namespace = await call("/compass/api/hierarchy/v2/namespaces", "POST", { alias: name });
	const rid = namespace.resource.rid;
	const createPath = `/ai-fde/api/namespace-roles/v1/role/${rid}`;
	const rolesPath = `/ai-fde/api/namespace-roles/v1/roles/${rid}`;
	const grantsPath = `/ai-fde/api/namespace-roles/v1/roles/roleGrants/${rid}`;
	const first = await call(createPath, "POST", { namespaceRid: rid, name: "Reviewers", description: "Review access" });
	const second = await call(createPath, "POST", { namespaceRid: rid, name: "Operators", description: "Operate" });
	const roleId = first.role.id;
	expect(first.role.displayName).toBe("Reviewers");
	expect(second.role.id).not.toBe(roleId);
	expect((await call(rolesPath, "GET")).roles[roleId].description).toBe("Review access");
	const updated = await call(rolesPath, "POST", { updates: { [roleId]: { name: "Auditors", description: "Audit access", workflowPatches: [{ workflowId: "workflow-one", patchOperation: "ADD" }, { workflowId: "workflow-two", patchOperation: "ADD" }] } } });
	expect(updated.updatedRoles[roleId].trackedWorkflows).toEqual(["workflow-one", "workflow-two"]);
	await call(rolesPath, "POST", { updates: { [roleId]: { workflowPatches: [{ workflowId: "workflow-one", patchOperation: "REMOVE" }] } } });
	expect((await call(rolesPath, "GET")).roles[roleId]).toMatchObject({ displayName: "Auditors", trackedWorkflows: ["workflow-two"], changeSequenceNum: 2 });
	const grant = { role: roleId, principal: { type: "USER", id: "alice" } };
	await call(grantsPath, "POST", { roleGrantPatches: [{ roleGrant: grant, patchOperation: "ADD" }] });
	expect((await call(grantsPath, "GET")).roleGrants[roleId]).toContainEqual(grant.principal);
	const otherNamespace = await call("/compass/api/hierarchy/v2/namespaces", "POST", { alias: `${name}-other` });
	expect((await call(`/ai-fde/api/namespace-roles/v1/roles/${otherNamespace.resource.rid}`, "GET")).roles[roleId]).toBeUndefined();
	await call(grantsPath, "POST", { roleGrantPatches: [{ roleGrant: grant, patchOperation: "REMOVE" }] });
	expect((await call(grantsPath, "GET")).roleGrants[roleId]).toBeUndefined();
	await call(grantsPath, "POST", { roleGrantPatches: [{ roleGrant: grant, patchOperation: "ADD" }] });
	const deleted = await call(`/ai-fde/api/namespace-roles/v1/roles/delete/${rid}`, "POST", { roleIds: [roleId] });
	expect(deleted.deletedRoleIds).toContain(roleId);
	expect((await call(rolesPath, "GET")).roles[roleId]).toBeUndefined();
	expect((await call(grantsPath, "GET")).roleGrants[roleId]).toBeUndefined();
	expect((await call(rolesPath, "GET")).roles[second.role.id]).toBeDefined();
	const stored = await kvGet<Record<string, Record<string, { displayName: string }>>>("namespace-roles", "state");
	expect(stored?.[rid][second.role.id].displayName).toBe("Operators");
	expect(stored?.[rid][roleId]).toBeUndefined();
});
