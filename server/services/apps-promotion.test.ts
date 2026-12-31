import { expect, test } from "bun:test";
import appsPromotion from "./apps-promotion";

const call = async (path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const ctx = {
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => data,
	};
	return await appsPromotion.handle(ctx);
};

test("base GET returns empty values", async () => {
	const response = await call("/apps-promotion-server/api");
	expect(response?.status).toBe(200);
	expect(await response?.json()).toEqual({ values: [], nextPageToken: null });
});

test("trailing slash base GET returns empty values", async () => {
	const response = await call("/apps-promotion-server/api/");
	expect(response?.status).toBe(200);
	expect(await response?.json()).toEqual({ values: [], nextPageToken: null });
});

test("unknown path returns 404", async () => {
	const response = await call("/apps-promotion-server/api/unknown-path");
	expect(response?.status).toBe(404);
	expect(await response?.json()).toEqual({
		errorCode: "NOT_FOUND",
		errorName: "AppsPromotionService:PromotionNotFound",
		errorInstanceId: expect.any(String),
		parameters: {},
	});
});
