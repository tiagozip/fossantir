import { expect } from "bun:test";
import { dispatch, loadServices } from "../router";

let loaded: ReturnType<typeof loadServices> | undefined;

export const operationDispatch = async (method: string, path: string, payload?: unknown, raw?: Uint8Array) => {
	loaded ??= loadServices();
	await loaded;
	const url = new URL(path, "http://localhost");
	const req = new Request(url, {
		method,
		headers: raw ? { "content-type": "application/octet-stream" } : { "content-type": "application/json" },
		body: raw ?? (payload === undefined ? undefined : JSON.stringify(payload)),
	});
	const response = await dispatch(req, url, url.pathname);
	expect(response).toBeDefined();
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, data: response.status === 204 ? null : await response.json() };
};
