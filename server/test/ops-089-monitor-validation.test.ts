import { expect, test } from "bun:test";
import sentinel from "../services/object-sentinel";

const call = async (method: string, path: string, payload: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await sentinel.handle({ method, path, url, req: new Request(url, { method }), body: async () => payload });
	expect(response?.status).toBe(200);
	return response!.json();
};
test("monitor creation and update validate input names and existing monitors", async () => {
	const created = await call("POST", "/object-sentinel/api/registry/v0/monitors", { name: "validate-me" });
	const rid = created.locator.rid;
	const valid = await call("POST", "/object-sentinel/api/validation/v0/validate-create", { request: { name: "valid" } });
	const invalid = await call("POST", "/object-sentinel/api/validation/v0/validate-create", { request: { name: " " } });
	expect(valid.errors).toEqual([]);
	expect(invalid.errors).toEqual([{ message: "Name is required" }]);
	const update = await call("PUT", `/object-sentinel/api/validation/v0/${rid}/validate-update`, {});
	const updateValid = await call("PUT", `/object-sentinel/api/validation/v0/${rid}/validate-update`, { request: { name: "updated" } });
	expect(update.errors).toEqual([{ message: "Name is required" }]);
	expect(updateValid.errors).toEqual([]);
});
