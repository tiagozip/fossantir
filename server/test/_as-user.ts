import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { dispatch } from "../router";

export const admin: CurrentUser = { ...fallbackUser, isAdmin: true };

export const person = (name: string): CurrentUser => {
	const id = crypto.randomUUID();
	return { id, username: name, displayName: name, email: `${name}@example.test`, isAdmin: false };
};

export const sendAs = (user: CurrentUser, method: string, path: string, payload?: unknown) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: payload === undefined ? undefined : JSON.stringify(payload),
	});
	return userContext.run(user, async () => {
		const response = await dispatch(req, url, url.pathname);
		if (!response) throw new Error(`unhandled ${method} ${path}`);
		const text = await response.text();
		return { status: response.status, data: text ? JSON.parse(text) : null };
	});
};
