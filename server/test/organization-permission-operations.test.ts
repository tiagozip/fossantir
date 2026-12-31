import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { setOrganizationMembers } from "../lib/access";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);
const call = async (method: string, path: string, data: unknown = {}) => {
	const url = new URL(`/multipass/api${path}`, "http://localhost");
	const res = await dispatch(new Request(url, { method, body: JSON.stringify(data) }), url, url.pathname);
	if (!res) throw new Error(`unhandled ${path}`);
	return { status: res.status, value: res.status === 204 ? undefined : await res.json() };
};

test("organization permission decisions and visibility settings reflect changes", async () => {
	const rid = (await call("POST", "/organizations", { displayName: "Permission group" })).value.rid;
	const decisions = ["/organizations/access", "/organizations/administer/users", "/organizations/assign-managers"];
	for (const path of decisions) {
		expect((await call("POST", path, { organizationRids: rid })).status).toBe(400);
		const allowed = await call("POST", path, { organizationRids: [rid, "missing", rid] });
		expect(allowed.status).toBe(200);
		expect(allowed.value.hasAccessOrganizationRids).toEqual([rid]);
	}
	expect((await call("PUT", "/organizations/principal-visibility-settings", { organizationRid: rid })).value.settings.allowUserVisibility).toBe(true);
	expect((await call("PUT", "/organizations/principal-visibility-settings/update", { organizationRid: rid, settings: { allowUserVisibility: false } })).value.settings.allowUserVisibility).toBe(false);
	expect((await call("PUT", "/organizations/principal-visibility-settings", { organizationRid: rid })).value.settings.allowUserVisibility).toBe(false);
	expect(await kvGet("multipass-organization-visibility", rid)).toEqual({ allowGroupVisibility: true, allowUserVisibility: false });
	const caller = { ...fallbackUser, id: "local-member", isAdmin: false, roles: [] };
	await userContext.run(caller, async () => {
		expect((await call("POST", "/organizations/access", { organizationRids: [rid] })).value.hasAccessOrganizationRids).toEqual([]);
	});
	setOrganizationMembers(rid, [caller.id]);
	await userContext.run(caller, async () => {
		expect((await call("POST", "/organizations/access", { organizationRids: [rid] })).value.hasAccessOrganizationRids).toEqual([rid]);
		expect((await call("POST", "/organizations/assign-managers", { organizationRids: [rid] })).value.hasAccessOrganizationRids).toEqual([]);
		expect((await call("PUT", "/organizations/principal-visibility-settings/update", { organizationRid: rid, settings: { allowUserVisibility: true } })).status).toBe(403);
	});
	await userContext.run({ ...caller, roles: ["organization-administrator"] }, async () => {
		expect((await call("POST", "/organizations/assign-managers", { organizationRids: [rid] })).value.hasAccessOrganizationRids).toEqual([rid]);
	});
	await call("POST", `/organizations/${rid}/administrators`, { principalIdMap: { [caller.id]: ["USER"] } });
	await userContext.run(caller, async () => {
		expect((await call("POST", "/organizations/administer/users", { organizationRids: [rid] })).value.hasAccessOrganizationRids).toEqual([rid]);
	});
	await call("PUT", `/organizations/${rid}/disable`);
	for (const path of decisions) {
		expect((await call("POST", path, { organizationRids: [rid] })).value.hasAccessOrganizationRids).toEqual([]);
	}
	await call("POST", `/organizations/${rid}/undelete`);
	expect((await call("POST", "/organizations/access", { organizationRids: [rid] })).value.hasAccessOrganizationRids).toEqual([rid]);
	await call("DELETE", `/organizations/${rid}`);
	for (const path of decisions) {
		expect((await call("POST", path, { organizationRids: [rid] })).value.hasAccessOrganizationRids).toEqual([]);
	}
	await call("POST", `/organizations/${rid}/undelete`);
	const partner = (await call("POST", "/organizations", { displayName: "Independent visibility" })).value.rid;
	expect((await call("PUT", "/organizations/principal-visibility-settings", { organizationRid: partner })).value.settings).toEqual({ allowGroupVisibility: true, allowUserVisibility: true });
	expect((await call("PUT", "/organizations/principal-visibility-settings", { organizationRid: rid })).value.settings).toEqual({ allowGroupVisibility: true, allowUserVisibility: false });
});
