import { describe, expect, test } from "bun:test";
import svc from "./user-activity-metrics";

describe("userActivityMetricsApi", () => {
	const handle = async (method: string, path: string) => {
		const req = new Request(`http://localhost${path}`, { method });
		const res = await svc.handle({
			req,
			url: new URL(req.url),
			path,
			method,
			body: async () => ({}),
		});
		if (!res) return undefined;
		return {
			status: res.status,
			body: await res.json(),
		};
	};

	test("GET /user-activity-metrics-service2/api returns empty page", async () => {
		const res = await handle("GET", "/user-activity-metrics-service2/api");
		expect(res?.status).toBe(200);
		expect(res?.body).toEqual({ values: [], nextPageToken: null });
	});

	test("GET /user-activity-metrics-service2/api/ returns empty page", async () => {
		const res = await handle("GET", "/user-activity-metrics-service2/api/");
		expect(res?.status).toBe(200);
		expect(res?.body).toEqual({ values: [], nextPageToken: null });
	});

	test("POST /user-activity-metrics-service2/api returns 404", async () => {
		const res = await handle("POST", "/user-activity-metrics-service2/api");
		expect(res?.status).toBe(404);
		expect(res?.body).toMatchObject({
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			parameters: { service: "UserActivityMetricsService" },
		});
	});

	test("GET /user-activity-metrics-service2/api/unknown returns 404", async () => {
		const res = await handle(
			"GET",
			"/user-activity-metrics-service2/api/unknown",
		);
		expect(res?.status).toBe(404);
		expect(res?.body).toMatchObject({
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			parameters: { service: "UserActivityMetricsService" },
		});
	});

	test("GET /other returns undefined", async () => {
		const res = await handle("GET", "/other");
		expect(res).toBeUndefined();
	});
});
