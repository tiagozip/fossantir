import { expect, test } from "bun:test";
import { kvGet } from "../db";
import authless from "../services/authless-mode";
import slate from "../services/slate";
import { fallbackUser, userContext } from "../lib/current-user";
import type { Service } from "../router";

const call = async (service: Service, method: string, path: string, value: unknown = {}) => {
	const url = new URL(path, "http://localhost");
	const response = await service.handle({ req: new Request(url, { method }), url, path, method, body: async () => value });
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

test("authless access is document-specific, durable and revocable", async () => {
	const created = await (await call(slate, "POST", "/slate/api/documents", { name: "authless test" })).json();
	const id = created.rid;
	expect(typeof id).toBe("string");
	const path = `/ai-fde/api/authless-mode/${id}`;
	expect(await (await call(authless, "GET", path)).json()).toBe(false);
	expect((await call(authless, "POST", path)).status).toBe(204);
	expect(await kvGet("slate-authless", id)).toEqual({ enabled: true });
	expect(await (await call(authless, "GET", path)).json()).toBe(true);
	expect(await (await call(slate, "GET", `/slate/api/authless-mode/${id}`)).json()).toBe(true);
	await userContext.run({ ...fallbackUser, id: "outsider", isAdmin: false }, async () => {
		expect((await call(authless, "DELETE", path)).status).toBe(403);
	});
	expect((await call(authless, "DELETE", path)).status).toBe(204);
	expect(await (await call(authless, "GET", path)).json()).toBe(false);
	expect((await call(authless, "POST", "/ai-fde/api/authless-mode/missing-document")).status).toBe(404);
});
