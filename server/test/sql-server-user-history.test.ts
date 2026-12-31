import { expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

await loadServices();

const as = (user: { id: string; username: string }): CurrentUser => ({
	id: user.id,
	username: user.username,
	displayName: user.username,
	email: "",
	isAdmin: false,
});

const call = async (
	user: CurrentUser,
	method: string,
	path: string,
	data?: unknown,
) => {
	const url = new URL(`http://localhost/foundry-sql-server/api${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await userContext.run(user, () =>
		dispatch(req, url, url.pathname),
	);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, body: await response.text() };
};

test("sql query history stays with the user who ran the query", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const alice = as(await createUser({ username: `hist-alice-${suffix}` }));
	const bob = as(await createUser({ username: `hist-bob-${suffix}` }));
	const secret = `alice_secret_${suffix}`;

	const ran = await call(alice, "POST", "/queries", {
		query: `SELECT 1 AS ${secret}`,
	});
	expect(ran.status).toBe(200);

	const own = await call(alice, "GET", "/user-history");
	expect(own.status).toBe(200);
	expect(own.body).toContain(secret);

	const other = await call(bob, "GET", "/user-history");
	expect(other.status).toBe(200);
	expect(other.body).not.toContain(secret);
	expect(JSON.parse(other.body).history).toEqual([]);
});
