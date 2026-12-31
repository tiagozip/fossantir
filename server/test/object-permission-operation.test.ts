import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import service from "../services/phonograph2";

registerExtraSeed();

const call = async (input: unknown) => {
	const path = "/phonograph2/api/objects/permission/bulk/data/check";
	const url = new URL(path, "http://localhost");
	const response = await service.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path,
		method: "POST",
		body: async () => input,
	});
	expect(response?.status).toBe(200);
	return response!.json();
};

test("bulk data permission checks derive results from requested object types", async () => {
	const allowed = await call({ objectTypeIds: ["orders"] });
	expect(allowed.permissions.orders).toBe(true);
	expect(allowed.results).toEqual([
		{ target: "orders", allowed: true, hasPermission: true },
	]);
	const missing = await call({ objectTypeIds: ["not-a-real-type"] });
	expect(missing.permissions["not-a-real-type"]).toBe(false);
	expect(missing.results[0].allowed).toBe(false);
});
