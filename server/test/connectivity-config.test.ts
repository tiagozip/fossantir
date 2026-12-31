import { expect, test } from "bun:test";
import type { Ctx } from "../router";
import service from "../services/connectivity-config";

const call = (path: string, method = "GET") => {
	const url = new URL(`http://localhost${path}`);
	const ctx: Ctx = {
		path,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => ({}),
	};
	return service.handle(ctx);
};

test("connectivity config exposes only an empty root page", async () => {
	const res = await call("/connectivity-config/api");
	expect(res.status).toBe(200);
	expect(await res.json()).toEqual({ values: [], nextPageToken: null });
});

test("connectivity config returns an explicit 404 for unknown resources", async () => {
	const res = await call("/connectivity-config/api/network-policies");

	expect(res.status).toBe(404);
	expect(await res.json()).toEqual({
		errorCode: "NOT_FOUND",
		errorName: "ConnectivityConfigService:ResourceNotFound",
		errorInstanceId: expect.any(String),
		parameters: {},
	});
});
