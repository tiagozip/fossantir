import { describe, expect, test } from "bun:test";
import adminSvc from "./admin";

describe("admin service", () => {
	test("returns 405 for non-GET requests", async () => {
		const req = {
			method: "POST",
			path: "/fossantir/admin",
		} as any;
		
		const res = await adminSvc.handle(req);
		expect(res).toBeDefined();
		expect(res?.status).toBe(405);
	});

	test("returns 405 for non-GET requests to api", async () => {
		const req = {
			method: "PUT",
			path: "/fossantir/admin/api/overview",
		} as any;
		
		const res = await adminSvc.handle(req);
		expect(res).toBeDefined();
		expect(res?.status).toBe(405);
	});
});
