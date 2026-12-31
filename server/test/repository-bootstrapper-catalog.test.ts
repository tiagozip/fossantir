import { expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import type { Ctx } from "../router";
import service from "../services/repository-bootstrapper";

test("template catalog reads persisted parent and child templates", async () => {
	const url = new URL("http://localhost/repository-bootstrapper/api/templates");
	const call = async () => {
		const response = await service.handle({ url, path: url.pathname, method: "GET", req: new Request(url), body: async () => ({}) } satisfies Ctx);
		expect(response?.status).toBe(200);
		return response?.json();
	};
	const initial = await call();
	expect(initial.parentTemplates.length).toBeGreaterThan(0);
	expect(initial.childTemplates.length).toBeGreaterThan(0);
	const catalog = await kvGet<any>("repository-bootstrapper", "catalog");
	expect(initial.parentTemplates).toEqual(catalog.parentTemplates);
	try {
		await kvSet("repository-bootstrapper", "catalog", { ...catalog, parentTemplates: [{ id: "custom-parent" }], childTemplates: [{ id: "custom-child" }] });
		expect(await call()).toEqual({ parentTemplates: [{ id: "custom-parent" }], childTemplates: [{ id: "custom-child" }] });
	} finally {
		await kvSet("repository-bootstrapper", "catalog", catalog);
	}
});
