import { expect } from "bun:test";
import type { Service } from "../router";

export const operationRequest = async (
	service: Service,
	path: string,
	method = "GET",
	input?: unknown,
	status = 200,
) => {
	const url = new URL(path.startsWith(`${service.prefix}/`) ? path : `${service.prefix}${path}`, "http://localhost");
	const response = await service.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => input,
	});
	expect(response?.status).toBe(status);
	return response?.json();
};
