import { beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
let owner: CurrentUser;
let outsider: CurrentUser;

beforeAll(async () => {
	const [a, b] = await Promise.all(["owner", "outsider"].map((name) => createUser({ username: `monitoring-${name}-${suffix}` })));
	const as = (user: { id: string; username: string }): CurrentUser => ({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false });
	owner = as(a);
	outsider = as(b);
	await loadServices();
});

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost/data-health/api${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`unhandled ${path}`);
	return { status: response.status, value: await response.json() };
};

test("only check group editors attach or detach it from a monitoring view", async () => {
	const group = (await call(owner, "POST", "/checkgroups", { checkGroupName: `Owned ${suffix}`, checkRids: [] })).value;
	const mine = (await call(owner, "POST", "/monitoring/views", { name: `Mine ${suffix}`, checks: [] })).value.monitoringViewRid;
	const theirs = (await call(outsider, "POST", "/monitoring/views", { name: `Theirs ${suffix}`, checks: [] })).value.monitoringViewRid;
	const groupsOf = async (rid: string) => (await call(owner, "PUT", "/monitoring/views/bulk", [rid])).value.monitoringViews[rid].checkGroupRids;
	expect((await call(outsider, "POST", `/monitoring/views/${theirs}/check-groups/associate/${group.rid}`)).status).toBe(403);
	expect(await groupsOf(theirs)).toEqual([]);
	expect((await call(owner, "POST", `/monitoring/views/${mine}/check-groups/associate/${group.rid}`)).status).toBe(200);
	expect((await call(outsider, "POST", `/monitoring/views/${mine}/check-groups/dissociate/${group.rid}`)).status).toBe(403);
	expect(await groupsOf(mine)).toEqual([group.rid]);
	expect((await call(owner, "POST", `/monitoring/views/${mine}/check-groups/dissociate/${group.rid}`)).status).toBe(200);
	expect(await groupsOf(mine)).toEqual([]);
});
