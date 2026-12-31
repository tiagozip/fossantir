import { expect, test } from "bun:test";
import { migrate } from "../db";
import { createGroup, createUser } from "../lib/accounts";
import { userContext } from "../lib/current-user";
import { enrollmentRid } from "../lib/workspace-settings-store";

await migrate();
const { default: svc } = await import("../services/enrollments-permissions");
const { default: grants } = await import("../services/enrollment-permissions");

const call = async (method: string, path: string, value?: unknown, grant = false) => {
	const url = new URL(`http://localhost${grant ? "/control-panel/api/enrollment-permission" : "/resource-policy-manager/api/enrollment-permissions"}${path}`);
	const response = await (grant ? grants : svc).handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => value });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	expect(response.status).toBeGreaterThanOrEqual(200);
	expect(response.status).toBeLessThan(300);
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : undefined };
};

const viewer = { id: crypto.randomUUID(), username: `viewer-${crypto.randomUUID().slice(0, 8)}`, displayName: "Viewer", email: "viewer@example.test", isAdmin: false };
const stranger = { id: crypto.randomUUID(), username: `stranger-${crypto.randomUUID().slice(0, 8)}`, displayName: "Stranger", email: "stranger@example.test", isAdmin: false };
const view = (path: string) => userContext.run(viewer, () => call("GET", path));

test("enrollment access follows persisted viewer grants for all permission operations", async () => {
	await createUser(viewer);
	await createUser(stranger);
	const group = await createGroup(`enrollment-viewers-${crypto.randomUUID().slice(0, 8)}`);
	const member = await createUser({ username: `member-${crypto.randomUUID().slice(0, 8)}`, groups: [group.id] });
	const paths = [
		`/edit-billing-metadata/${enrollmentRid}`,
		`/edit-budgets/${enrollmentRid}`,
		`/edit-metric-widgets/${enrollmentRid}`,
		`/view-billing-metadata/${enrollmentRid}`,
		`/view-budgets/${enrollmentRid}`,
		`/view-currency/${enrollmentRid}`,
		`/view-metric-widgets/${enrollmentRid}`,
		`/view-usage/${enrollmentRid}`,
	];
	for (const path of paths) {
		expect((await view(path)).body).toBe(false);
		expect((await call("GET", path)).body).toBe(true);
	}
	const before = await call("POST", `/view-budgets/${enrollmentRid}`, [viewer.id, stranger.id]);
	expect(before.body[viewer.id]).toBe(false);
	expect((await call("POST", `/enrollmentViewers/${enrollmentRid}`, [])).body).not.toContain(viewer.id);
	const granted = await call("PUT", `/${enrollmentRid}/role-grants-v2`, { changes: { "enrollment:view-only-user": { principalsToAdd: [{ type: "user", user: { userId: viewer.id } }] } } }, true);
	expect(granted.status).toBe(204);
	for (const path of paths) expect((await view(path)).body).toBe(path.startsWith("/view-"));
	const after = await call("POST", `/view-budgets/${enrollmentRid}`, [viewer.id, stranger.id]);
	expect(after.body).toEqual({ [viewer.id]: true, [stranger.id]: false });
	expect((await call("POST", `/enrollmentViewers/${enrollmentRid}`, [])).body).toContain(viewer.id);
	const mapped = await call("GET", "/view-usage/ri.resource-policy-manager..resource-management-enrollment.fossantir");
	expect(mapped.body).toBe(true);
	const bulkPath = "/view-usage/bulk";
	const bulk = await userContext.run(viewer, () => call("PUT", bulkPath, [enrollmentRid, "ri.control-panel.main.enrollment.missing"]));
	expect(bulk.body).toEqual({ [enrollmentRid]: true, "ri.control-panel.main.enrollment.missing": false });
	const removed = await call("PUT", `/${enrollmentRid}/role-grants-v2`, { changes: { "enrollment:view-only-user": { principalsToRemove: [{ type: "user", user: { userId: viewer.id } }] } } }, true);
	expect(removed.status).toBe(204);
	expect((await view(`/view-usage/${enrollmentRid}`)).body).toBe(false);
	await call("PUT", `/${enrollmentRid}/role-grants-v2`, { changes: { "enrollment:view-only-user": { principalsToAdd: [{ type: "group", group: { groupId: group.id } }] } } }, true);
	const memberAccess = await userContext.run(member, () => call("GET", `/view-usage/${enrollmentRid}`));
	expect(memberAccess.body).toBe(true);
	await call("PUT", `/${enrollmentRid}/role-grants-v2`, { changes: { "enrollment:administrator": { principalsToAdd: [{ type: "user", user: { userId: viewer.id } }] } } }, true);
	for (const path of paths) expect((await view(path)).body).toBe(true);
	await call("PUT", `/${enrollmentRid}/role-grants-v2`, { changes: { "enrollment:administrator": { principalsToRemove: [{ type: "user", user: { userId: viewer.id } }] } } }, true);
	for (const path of paths) expect((await view(path)).body).toBe(false);
	expect((await call("POST", `/enrollmentViewers/${enrollmentRid}`, [])).body).toContain(member.id);
	await call("PUT", `/${enrollmentRid}/role-grants-v2`, { changes: { "enrollment:view-only-user": { principalsToRemove: [{ type: "group", group: { groupId: group.id } }] } } }, true);
});

test("enrollment viewer lists stay with enrollment administrators", async () => {
	const outsider = { id: crypto.randomUUID(), username: `outsider-${crypto.randomUUID().slice(0, 8)}`, displayName: "Outsider", email: "outsider@example.test", isAdmin: false };
	await createUser(outsider);
	const ask = (path: string, value: unknown) => userContext.run(outsider, async () => {
		const url = new URL(`http://localhost/resource-policy-manager/api/enrollment-permissions${path}`);
		return (await svc.handle({ url, path: url.pathname, method: "POST", req: new Request(url, { method: "POST" }), body: async () => value }))?.status;
	});
	expect(await ask(`/enrollmentViewers/${enrollmentRid}`, [])).toBe(403);
	expect(await ask(`/view-budgets/${enrollmentRid}`, [outsider.id])).toBe(403);
	await call("PUT", `/${enrollmentRid}/role-grants-v2`, { changes: { "enrollment:administrator": { principalsToAdd: [{ type: "user", user: { userId: outsider.id } }] } } }, true);
	expect(await ask(`/enrollmentViewers/${enrollmentRid}`, [])).toBe(200);
	await call("PUT", `/${enrollmentRid}/role-grants-v2`, { changes: { "enrollment:administrator": { principalsToRemove: [{ type: "user", user: { userId: outsider.id } }] } } }, true);
});
