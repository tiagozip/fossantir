import { beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const call = async (user: CurrentUser, path: string, input: unknown) => {
	const full = `/multipass/api${path}`;
	const url = new URL(`http://localhost${full}`);
	const req = new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
	return userContext.run(user, async () => (await dispatch(req, url, full)) ?? new Response(null, { status: 404 }));
};

beforeAll(async () => {
	await loadServices();
});

test("a user only reads their own login times, an admin reads anyone's", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const victim = await createUser({ username: `logins-victim-${suffix}` });
	const snoop = await createUser({ username: `logins-snoop-${suffix}` });
	const asSnoop: CurrentUser = { ...fallbackUser, id: snoop.id, username: snoop.username, isAdmin: false, roles: [] };
	const asAdmin: CurrentUser = { ...fallbackUser, id: crypto.randomUUID(), username: "logins-admin", isAdmin: true, roles: ["organization-administrator"] };

	const spied = await (await call(asSnoop, "/user-logins", [victim.id, snoop.id])).json();
	expect(spied[victim.id]).toBeUndefined();
	expect(Array.isArray(spied[snoop.id])).toBe(true);

	const audited = await (await call(asAdmin, "/user-logins", [victim.id])).json();
	expect(Array.isArray(audited[victim.id])).toBe(true);
});
