import { expect, test } from "bun:test";
import service from "../services/guardian-managed-repository";

const call = async (method: string, path: string, data: unknown = {}) => {
	const url = new URL(path, "http://localhost");
	const result = await service.handle({ url, path: url.pathname, method, req: new Request(url), body: async () => data });
	if (!result) throw new Error(`unhandled ${method} ${path}`);
	return result;
};

test("guardian registers repositories for normal and preview use and removes them", async () => {
	const repositoryRid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	expect((await (await call("POST", "/ai-fde/api/repositories/register", { repositoryRid, subscription: "audit" })).json()).preview).toBe(false);
	expect((await (await call("GET", `/ai-fde/api/repositories/${repositoryRid}`)).json()).subscription).toBe("audit");
	expect((await (await call("POST", "/ai-fde/api/repositories/registerForPreview", { repositoryRid, subscription: "preview" })).json()).preview).toBe(true);
	expect((await (await call("GET", `/ai-fde/api/repositories/${repositoryRid}`)).json()).subscription).toBe("preview");
	const listed = await call("GET", "/ai-fde/api/repositories");
	expect(listed.status).toBe(200);
	expect(await listed.json()).toContainEqual(expect.objectContaining({ repositoryRid, preview: true, subscription: "preview" }));
	const unrelatedRid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	expect((await call("GET", `/ai-fde/api/repositories/${unrelatedRid}`)).status).toBe(404);
	expect((await call("DELETE", "/ai-fde/api/repositories/unregister", { repositoryRid })).status).toBe(200);
	expect((await (await call("GET", "/ai-fde/api/repositories")).json()).some((item: { repositoryRid: string }) => item.repositoryRid === repositoryRid)).toBe(false);
	expect((await call("GET", `/ai-fde/api/repositories/${repositoryRid}`)).status).toBe(404);
	expect((await call("POST", "/ai-fde/api/repositories/registerForPreview", {})).status).toBe(400);
	expect((await call("DELETE", "/ai-fde/api/repositories/unregister", {})).status).toBe(400);
});
