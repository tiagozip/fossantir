import { describe, expect, test } from "bun:test";
import svc from "./data-health";

const call = async (path: string, body?: any) => {
	const ctx = {
		path: `/data-health/api${path}`,
		method: "POST",
		body: async () => body,
	} as any;
	return svc.handle(ctx);
};

describe("data-health", () => {
	test("monitoring/global/statuses returns an empty report page", async () => {
		const res = await call("/monitoring/global/statuses", {});
		expect(res?.status).toBe(200);
		const json = await res?.json();
		expect(json).toEqual({ statusReports: [], pageToken: null });
	});
});
