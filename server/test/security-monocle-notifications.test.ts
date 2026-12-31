import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { kvGet } from "../db";

const alice: CurrentUser = { ...fallbackUser, id: crypto.randomUUID(), username: "mono-alice", isAdmin: false, roles: [] };
const bob: CurrentUser = { ...fallbackUser, id: crypto.randomUUID(), username: "mono-bob", isAdmin: false, roles: [] };
const admin: CurrentUser = { ...fallbackUser, id: crypto.randomUUID(), username: "mono-admin", isAdmin: true, roles: ["organization-administrator"] };

const call = async (user: CurrentUser, method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: input === undefined ? undefined : { "content-type": "application/json" },
		body: input === undefined ? undefined : JSON.stringify(input),
	});
	return userContext.run(user, async () => (await dispatch(req, url, path)) ?? new Response(null, { status: 404 }));
};

const items = "/monocle/api/settings/monitored-items";

beforeAll(async () => {
	await loadServices();
});

test("monitored items stay private to the user who added them", async () => {
	const build = { type: "build", build: { itemType: "BUILD", buildRid: `ri.foundry.main.build.${crypto.randomUUID()}` } };
	expect((await call(alice, "POST", items, { items: [build] })).status).toBe(200);
	expect((await (await call(alice, "GET", items)).json()).items).toHaveLength(1);
	expect((await (await call(bob, "GET", items)).json()).items).toEqual([]);

	expect((await call(bob, "DELETE", items, { removeAllStoredItems: true })).status).toBe(200);
	expect((await (await call(alice, "GET", items)).json()).items).toHaveLength(1);

	expect((await call(alice, "DELETE", items, { removeAllStoredItems: true })).status).toBe(200);
	expect((await (await call(alice, "GET", items)).json()).items).toEqual([]);
});

test("only an organization administrator can rewrite notification redaction settings", async () => {
	const organizationRid = `ri.multipass..organization.${crypto.randomUUID()}`;
	const path = `/notifications/api/settings/redaction/${organizationRid}`;
	const setting = { allowEveryone: false, allowedDomains: ["example.test"], allowedGroups: [], allowIssuesEmailsForEveryone: false, allowOverrideNotificationRedaction: [] };
	expect((await call(admin, "PUT", path, { redactionSetting: setting })).status).toBe(200);

	const hijack = await call(alice, "PUT", path, { redactionSetting: { ...setting, allowEveryone: true } });
	expect(hijack.status).toBe(403);
	expect(await kvGet("notifications-redaction", organizationRid)).toEqual(setting);
	expect((await (await call(alice, "GET", path)).json()).redactionSetting).toEqual(setting);
});
