import { beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
let outsider: CurrentUser;
let member: CurrentUser;
let org: string;

const as = (user: { id: string; username: string }, isAdmin = false): CurrentUser => ({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin });

const call = (user: CurrentUser, path: string, input: unknown = {}) =>
	userContext.run(user, async () => {
		const url = new URL(`http://localhost/ai-fde/api${path}`);
		const response = await dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }), url, url.pathname);
		if (!response) throw new Error(`unhandled ${path}`);
		return response;
	});

beforeAll(async () => {
	await loadServices();
	outsider = as(await createUser({ username: `usage-out-${suffix}`, isAdmin: false }));
	member = as(await createUser({ username: `usage-in-${suffix}`, isAdmin: false }));
	org = createOrganization(`usage-org-${suffix}`).rid;
	setOrganizationMembers(org, [member.id]);
});

test("a user cannot change another organization's usage settings", async () => {
	const admin = as({ id: crypto.randomUUID(), username: "admin" }, true);
	expect((await call(admin, `/usage/setSettings/organization/${org}`, { enabled: true })).status).toBe(200);
	const attack = await call(outsider, `/usage/setSettings/organization/${org}`, { enabled: false, samplingRate: 0 });
	expect(attack.status).toBe(403);
	const member_ = await call(member, `/usage/setSettings/organization/${org}`, { enabled: false });
	expect(member_.status).toBe(403);
	const stored = await (await call(admin, `/usage/getSettings/organization/${org}`)).json();
	expect(stored).toEqual({ enabled: true });
});
