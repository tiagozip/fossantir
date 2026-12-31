import { beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
let owner: CurrentUser;
let outsider: CurrentUser;

beforeAll(async () => {
	const [a, b] = await Promise.all(["owner", "outsider"].map((name) => createUser({ username: `agents-${name}-${suffix}` })));
	setOrganizationMembers(createOrganization(`agents-a-${suffix}`).rid, [a.id]);
	setOrganizationMembers(createOrganization(`agents-b-${suffix}`).rid, [b.id]);
	const as = (user: { id: string; username: string }): CurrentUser => ({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false });
	owner = as(a);
	outsider = as(b);
	await loadServices();
});

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost/magritte-coordinator/api${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`unhandled ${path}`);
	return { status: response.status, value: await response.json() };
};
const ridsOf = async (user: CurrentUser) => (await call(user, "GET", "/agents")).value.map((agent: { rid: string }) => agent.rid);

test("active agents list as an array and bulk lookup never creates an agent", async () => {
	const rid = `ri.magritte.main.agent.${suffix}`;
	const created = (await call(owner, "POST", "/agent", { name: `edge-${suffix}` })).value;
	const before = await ridsOf(owner);
	expect(before).toContain(created);
	const bulk = await call(owner, "POST", "/agents", [created, rid]);
	expect(Object.keys(bulk.value)).toEqual([created]);
	expect(bulk.value[created]).toMatchObject({ rid: created, agentUsername: `edge-${suffix}` });
	expect(await ridsOf(owner)).toEqual(before);
	await call(owner, "POST", `/agent/${created}/disable`, {});
	expect(await ridsOf(owner)).not.toContain(created);
	expect((await call(owner, "POST", "/agents", [created])).value).toEqual({});
});

test("agents of another organization stay hidden", async () => {
	const created = (await call(owner, "POST", "/agent", { name: `private-${suffix}`, identity: "secret" })).value;
	await call(owner, "POST", "/agents/metadata", [created]);
	const { claim } = await import("../lib/access");
	claim(created, "agent", owner);
	expect(await ridsOf(owner)).toContain(created);
	expect(await ridsOf(outsider)).not.toContain(created);
	expect((await call(outsider, "POST", "/agents", [created])).status).toBe(404);
});
