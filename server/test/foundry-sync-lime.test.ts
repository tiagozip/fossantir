import { expect, test } from "bun:test";
import type { Ctx } from "../router";
import syncLime from "../services/foundry-sync-lime";

const call = (path: string, method = "GET") => {
	const url = new URL(`http://localhost${path}`);
	const ctx: Ctx = {
		path,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => ({}),
	};
	return syncLime.handle(ctx) as Response | undefined;
};

test("the prefix is the endpoint mapping advertised by the workspace shells", () => {
	expect(syncLime.prefix).toBe("/foundry-sync-lime/api");
	expect(syncLime.name).toBe("foundry-sync-lime");
});

test("every path under the prefix is a conjure 404 boundary", async () => {
	for (const [path, method] of [
		["/foundry-sync-lime/api", "GET"],
		["/foundry-sync-lime/api/", "GET"],
		["/foundry-sync-lime/api/sync/v1/status", "POST"],
		["/foundry-sync-lime/api/datasets/ri.foundry.main.dataset.airports", "PUT"],
	] as const) {
		const res = call(path, method);
		expect(res).toBeDefined();
		expect(res?.status).toBe(404);
		const payload = await res?.json();
		expect(payload.errorCode).toBe("NOT_FOUND");
		expect(payload.errorName).toBe("Default:NotFound");
		expect(payload.errorInstanceId).toBeString();
		expect(payload.parameters.method).toBe(method);
	}
});

test("the boundary reports the unmatched path so stubs stay greppable", async () => {
	const payload = await call("/foundry-sync-lime/api/sync/v1/status", "POST")?.json();
	expect(payload.parameters.path).toBe("/sync/v1/status");
	const root = await call("/foundry-sync-lime/api")?.json();
	expect(root.parameters.path).toBe("/");
});

test("paths outside the prefix fall through to other services", () => {
	expect(call("/foundry-sync/api/sync2/datasets/syncs", "POST")).toBeUndefined();
	expect(call("/foundry-sync-lime-other/api")).toBeUndefined();
	expect(call("/lime2/api")).toBeUndefined();
});
