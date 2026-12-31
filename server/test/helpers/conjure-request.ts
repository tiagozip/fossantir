import { dispatch, loadServices } from "../../router";

const services = loadServices();

export const conjureRequest = async (method: string, path: string, body?: unknown) => {
	await services;
	const url = new URL(path, "http://localhost");
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};
