import { expect, test } from "bun:test";
import multipassRoles from "./multipass-roles";

const call = async (path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost/multipass/api/roles/v2${path}`);
	const response = await multipassRoles.handle?.({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => data,
	});
	return response as Response;
};

test("returns config", async () => {
	const res = await call("/config", "GET");
	expect(res.status).toBe(200);
	const body = await res.json();
	expect(body.roleConfiguration).toBeDefined();
	expect(body.roleConfiguration.roles).toEqual([]);
});

test("returns all roles", async () => {
	const res = await call("/all", "GET");
	expect(res.status).toBe(200);
	const body = await res.json();
	expect(body.roles).toEqual([]);
});
