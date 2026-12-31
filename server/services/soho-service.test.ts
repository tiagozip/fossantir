import { expect, test } from "bun:test";
import sohoService from "./soho-service";

const call = async (path: string, method = "GET") => {
	const url = new URL(`http://localhost${path}`);
	const response = await sohoService.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => undefined,
	} as unknown as Parameters<typeof sohoService.handle>[0]);
	return response as Response;
};

test("returns empty projections", async () => {
	const res = await call(
		"/soho-service/api/noho/ri.foundry.main.dataset.123/projections3",
	);
	expect(res).toBeDefined();
	expect(res.status).toBe(200);
	expect(await res.json()).toEqual({ projections: [] });
});

test("returns 404 for other endpoints", async () => {
	const res = await call("/soho-service/api/other");
	expect(res).toBeDefined();
	expect(res.status).toBe(404);
	expect(await res.json()).toMatchObject({
		errorCode: "NOT_FOUND",
		errorName: "Default:NotFound",
		parameters: { service: "SohoService", method: "GET", path: "/soho-service/api/other" },
	});
});
