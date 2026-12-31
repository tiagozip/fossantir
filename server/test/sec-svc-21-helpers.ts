import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch } from "../router";

export const as = (id: string, isAdmin = false): CurrentUser => ({
	id,
	username: id,
	displayName: id,
	email: "",
	isAdmin,
});

export const newUser = async (name: string, isAdmin = false) =>
	as((await createUser({ username: `${name}-${crypto.randomUUID().slice(0, 8)}`, isAdmin })).id, isAdmin);

export const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 404 }));
};
