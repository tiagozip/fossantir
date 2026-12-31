import { expect, test } from "bun:test";
import { byRid, resources } from "../lib/store";
import roles2 from "../services/roles2";

const base = "/multipass/api";
const call = async (method: string, path: string, data: unknown = {}) => {
	const url = new URL(`${base}${path}`, "http://localhost");
	const res = await roles2.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => data });
	expect(res?.status).toBe(200);
	return res?.json();
};

test("roles config, preview and resource roles reflect persisted edits", async () => {
	const set = (await call("POST", "/roles/v2/roleSets/create", { context: "PROJECT", name: "Analysts" })).roleSet.id;
	const role = (await call("POST", "/roles/v2/create", { roleSetId: set, name: "Readers" })).createdRole.id;
	const edit = { changes: [{ roleId: role, change: { type: "enableOperation", enableOperation: { id: "compass:read-resource" } } }] };
	for (const path of ["/roles/v2/edit/preview", "/roles/v2/edit/preview/ordered"]) {
		const preview = await call("POST", path, edit);
		expect(preview.resultingRoles[role].operations).toEqual(["compass:read-resource"]);
		expect(preview.activity.updateRoles.updates[0]).toMatchObject({ roleId: role, activity: { enableOperation: { operation: "compass:read-resource" } } });
	}
	expect((await call("GET", "/roles/v2/config")).customRoles[role].operations).toEqual([]);
	await call("POST", "/roles/v2/edit", edit);
	const all = await call("GET", "/roles/v2/all-including-deleted");
	expect(all.roles[role].operations).toContain("compass:read-resource");
	const roleSets = await call("PUT", "/roles/v2/roles/roleSets", { roleIds: [role] });
	expect(roleSets.roleSetsByRoleId[role]).toEqual([set]);
	expect(roleSets.roleSets[set].displayName).toBe("Analysts");
	const renamed = await call("POST", "/roles/v2/roleSet/edit", { id: set, name: "Data readers" });
	expect(renamed.roleSet.displayName).toBe("Data readers");
	const resource = byRid("ri.compass.main.folder.root") ?? resources[0];
	const result = await call("POST", "/roles/v2/resources", { resourceRids: [resource.rid] });
	expect(result.rolesByResourceRid[resource.rid]).toContain("compass:manage");
	await call("POST", "/roles/v2/edit/ordered", { changes: [{ roleId: role, change: { type: "deleteRole", deleteRole: {} } }] });
	expect((await call("GET", "/roles/v2/all")).roles[role]).toBeUndefined();
	expect((await call("GET", "/roles/v2/all-including-deleted")).roles[role].isDeleted).toBe(true);
	const deleted = await call("POST", "/roles/v2/roleSet/delete", { id: set });
	expect(deleted.roleSet).toMatchObject({ id: set, isDeleted: true });
	expect((await call("PUT", "/roles/v2/allRoleSets", { contexts: ["PROJECT"] })).roleSets[set]).toBeUndefined();
	expect((await call("POST", "/roles/v2/roleSet/undelete", { id: set })).roleSet.isDeleted).toBe(false);
	const restored = (await call("PUT", "/roles/v2/allRoleSets", { contexts: ["PROJECT"] })).roleSets[set];
	expect(restored.displayName).toBe("Data readers");
	expect(restored.roles[role].isDeleted).toBe(true);
});
