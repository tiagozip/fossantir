import { beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
let alice: CurrentUser;
let mallory: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

const call = async (user: CurrentUser, path: string, data: unknown) => {
	const url = new URL(`http://localhost/hubble-server/api${path}`);
	const req = new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`unhandled ${path}`);
	return response;
};

beforeAll(async () => {
	await loadServices();
	alice = as(await createUser({ username: `sas-alice-${suffix}`, isAdmin: false }));
	mallory = as(await createUser({ username: `sas-mallory-${suffix}`, isAdmin: false }));
});

test("a shared autosave locator can be loaded by others but only overwritten by its creator", async () => {
	const session = `session-${suffix}`;
	const state = { type: "search", search: { keywords: "alice private query" } };
	expect((await call(alice, `/autosaved/${session}/secret/0`, state)).status).toBe(200);
	const own = await (await call(alice, `/autosaved/get/${session}/secret/0`, {})).json();
	expect(own.success.state.state).toEqual(state);

	const shared = await (await call(mallory, `/autosaved/get/${session}/secret/0`, {})).json();
	expect(shared.success.state.metadata.createdBy).toBe(alice.id);

	expect((await call(mallory, `/autosaved/${session}/secret/0`, { type: "search", search: { keywords: "overwritten" } })).status).toBe(403);
	const unchanged = await (await call(alice, `/autosaved/get/${session}/secret/0`, {})).json();
	expect(unchanged.success.state.state).toEqual(state);

	expect((await call(mallory, `/autosaved/${session}/own/0`, { type: "search", search: { keywords: "mallory" } })).status).toBe(200);
	expect((await (await call(mallory, `/autosaved/get/${session}/own/0`, {})).json()).success.state.state.search.keywords).toBe("mallory");
});
