import { describe, expect, test } from "bun:test";
import type { Ctx } from "../router";
import activity from "../services/activity";

const request = async (path: string, method = "GET") => {
	const url = new URL(`http://localhost${path}`);
	const ctx: Ctx = {
		path,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => ({}),
	};
	return activity.handle(ctx);
};

describe("activity service", () => {
	test("returns the local empty activity page at the service root", async () => {
		for (const path of ["/activity/api", "/activity/api/"]) {
			const res = await request(path);
			expect(res).toBeDefined();
			expect(res?.status).toBe(200);
			expect(await res?.json()).toEqual({ values: [], nextPageToken: null });
		}
	});

	test("returns a conjure-style not found response for unknown resource rids", async () => {
		const res = await request("/activity/api/ri.compass.main.folder.does-not-exist");
		expect(res).toBeDefined();
		expect(res?.status).toBe(404);
		expect(await res?.json()).toEqual({
			errorCode: "NOT_FOUND",
			errorName: "ActivityService:ResourceNotFound",
			errorInstanceId: expect.any(String),
			parameters: {},
		});
	});

	test("does not claim unsupported write requests", async () => {
		const res = await request("/activity/api", "POST");
		expect(res).toBeUndefined();
	});
});
