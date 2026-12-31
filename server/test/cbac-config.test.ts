import { expect, test } from "bun:test";
import type { Ctx, Service } from "../router";
import markings, { cbacConfig } from "../services/markings";

const call = async (service: Service, path: string, method = "GET", input: unknown = {}) => {
	const url = new URL(`http://localhost/multipass/api${path}`);
	const response = await service.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => input } satisfies Ctx);
	expect(response?.status).toBe(method === "DELETE" ? 204 : 200);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response.status === 204 ? undefined : response.json();
};

test("CBAC UI notices track category visibility, edits and deletion", async () => {
	const notice = `Controlled ${crypto.randomUUID()}`;
	const created = await call(markings, "/authz/markings/categories/v2", "POST", { displayName: notice, description: notice });
	const id = created.category.id;
	const hidden = await call(markings, "/authz/markings/categories/v2", "POST", { displayName: `${notice}-hidden`, description: `${notice}-private`, permissionRequest: { isPublic: false } });
	try {
		const first = await call(cbacConfig, "/cbac/config/ui");
		expect(first.config.selector.notices).toContain(notice);
		expect(first.config.selector.notices).not.toContain(`${notice}-private`);
		await call(markings, `/authz/markings/categories/${id}`, "PUT", { description: `${notice}-revised` });
		const second = await call(cbacConfig, "/cbac/config/ui");
		expect(second.config.selector.notices).not.toContain(notice);
		expect(second.config.selector.notices).toContain(`${notice}-revised`);
		await call(markings, `/authz/markings/categories/${id}`, "DELETE");
		expect((await call(cbacConfig, "/cbac/config/ui")).config.selector.notices).not.toContain(`${notice}-revised`);
	} finally {
		await call(markings, `/authz/markings/categories/${id}`, "DELETE");
		await call(markings, `/authz/markings/categories/${hidden.category.id}`, "DELETE");
	}
});
