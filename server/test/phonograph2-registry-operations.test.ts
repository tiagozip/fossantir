import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { registerExtraSeed } from "../lib/seed-extra";
import service from "../services/phonograph2";

registerExtraSeed();

const call = async (method: string, path: string, input: unknown = {}) => {
	const url = new URL(`http://localhost/phonograph2/api${path}`);
	const response = await service.handle({ path: url.pathname, method, url, req: new Request(url, { method }), body: async () => input });
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};
const registry = () => kvGet<Record<string, { version: number }>>("phonograph2", "ontology-registrations");

test("registry mutations follow the shared ontology and relation usage counts actual links", async () => {
	const object = "/objects/registry/objectTypes/orders";
	const relation = "/objects/registry/relations/customer-orders";
	const usage = "/objects/registry/bulk/relations/usageMetadata";
	expect((await call("POST", "/objects/registry/objectTypes/missing")).status).toBe(404);
	expect((await call("POST", object)).status).toBe(200);
	expect((await registry())?.["objectTypes:orders"].version).toBe(1);
	expect((await call("POST", "/objects/registry/objectTypes/orders/update")).status).toBe(200);
	expect((await registry())?.["objectTypes:orders"].version).toBe(2);
	expect((await call("POST", relation)).status).toBe(200);
	expect((await registry())?.["relations:customer-orders"].version).toBe(1);
	const before = await (await call("POST", usage, { relationIds: ["customer-orders", "missing"] })).json();
	expect(before["customer-orders"].linkCount).toBeGreaterThan(0);
	expect(before.missing).toBeUndefined();
	expect((await call("POST", "/objects/registry/relations/customer-orders/update")).status).toBe(200);
	const after = await (await call("POST", usage, { relationIds: ["customer-orders"] })).json();
	expect(after["customer-orders"].registrationVersion).toBe(2);
	expect(after["customer-orders"].linkCount).toBe(before["customer-orders"].linkCount);
	expect((await call("DELETE", relation)).status).toBe(204);
	expect(await (await call("POST", usage, { relationIds: ["customer-orders"] })).json()).toEqual({});
	expect((await call("DELETE", object)).status).toBe(204);
	expect((await call("GET", object)).status).toBe(204);
});
