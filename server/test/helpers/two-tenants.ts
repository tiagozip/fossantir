import { createOrganization, setOrganizationMembers } from "../../lib/access";
import { createUser } from "../../lib/accounts";
import { type CurrentUser, userContext } from "../../lib/current-user";
import { dispatch, loadServices } from "../../router";

const member = async (name: string): Promise<CurrentUser> => {
	const username = `${name}-${crypto.randomUUID().slice(0, 8)}`;
	const { id } = await createUser({ username });
	setOrganizationMembers(createOrganization(`${username}-org`).rid, [id]);
	return { id, username, displayName: username, email: "", isAdmin: false };
};

export const twoTenants = async () => {
	await loadServices();
	return { owner: await member("owner"), outsider: await member("outsider") };
};

export const requestAs = async (
	user: CurrentUser,
	method: string,
	path: string,
	data?: unknown,
) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await userContext.run(user, () =>
		dispatch(req, url, url.pathname),
	);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	const text = await response.text();
	const isJson = response.headers.get("content-type")?.includes("json");
	return {
		status: response.status,
		text,
		body: text && isJson ? JSON.parse(text) : null,
	};
};
