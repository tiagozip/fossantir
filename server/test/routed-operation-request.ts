import { expect } from "bun:test";
import { dispatch } from "../router";

export const routedOperationRequest = async (
	path: string,
	method = "GET",
	input?: unknown,
	status = 200,
) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: input === undefined ? undefined : JSON.stringify(input),
	});
	const response = await dispatch(req, url, url.pathname);
	expect(response?.status).toBe(status);
	return status === 204 ? null : response?.json();
};
