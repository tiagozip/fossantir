import { beforeAll, expect, test } from "bun:test";
import { org, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (path: string, method: string, body?: unknown) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
	const response = await dispatch(req, url, path);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};
test("invalid export configuration does not enable an unknown repository", async () => {
	expect((await call("/jemma/api/exports/enabled", "PUT", { repositoryRid: "missing", isExportsEnabled: true, additionalMarkings: [], enableAdminOrgMarking: false })).status).toBe(404);
	expect((await call("/jemma/api/exports/enabled", "PUT", { repositoryRid: "missing", isExportsEnabled: "yes", additionalMarkings: [], enableAdminOrgMarking: false })).status).toBe(400);
});

test("export configuration toggles and markings round trip by repository", async () => {
	const repositoryRid = resources.find((r) => r.type === "code-repository")?.rid;
	expect(repositoryRid).toBeDefined();
	expect(await (await call(`/jemma/api/exports/enabled/${repositoryRid}`, "GET")).json()).toBe(false);
	expect(await (await call(`/jemma/api/exports/v2/enabled/${repositoryRid}`, "GET")).json()).toEqual({ isExportsEnabled: false, enabledMarkings: [] });
	expect((await call(`/jemma/api/exports/enabled/${repositoryRid}/markings`, "PUT", { enabledMarkings: ["initial", "initial"] })).status).toBe(204);
	expect(await (await call(`/jemma/api/exports/v2/enabled/${repositoryRid}`, "GET")).json()).toEqual({ isExportsEnabled: false, enabledMarkings: ["initial"] });
	expect((await call("/jemma/api/exports/enabled", "PUT", { repositoryRid, isExportsEnabled: true, additionalMarkings: ["a"], enableAdminOrgMarking: false })).status).toBe(204);
	expect(await (await call(`/jemma/api/exports/enabled/${repositoryRid}`, "GET")).json()).toBe(true);
	expect((await call(`/jemma/api/exports/enabled/${repositoryRid}/markings`, "PUT", { enabledMarkings: ["b", "b", "c"] })).status).toBe(204);
	expect(await (await call(`/jemma/api/exports/v2/enabled/${repositoryRid}`, "GET")).json()).toEqual({ isExportsEnabled: true, enabledMarkings: ["b", "c"] });
	expect((await call("/jemma/api/exports/enabled", "PUT", { repositoryRid, isExportsEnabled: false, additionalMarkings: [], enableAdminOrgMarking: false })).status).toBe(204);
	expect(await (await call(`/jemma/api/exports/enabled/${repositoryRid}`, "GET")).json()).toBe(false);
	expect((await call("/jemma/api/exports/enabled", "PUT", { repositoryRid, isExportsEnabled: true, additionalMarkings: ["a", "a"], enableAdminOrgMarking: true })).status).toBe(204);
	expect(await (await call(`/jemma/api/exports/v2/enabled/${repositoryRid}`, "GET")).json()).toEqual({ isExportsEnabled: true, enabledMarkings: ["a", org.rid] });
	expect((await call(`/jemma/api/exports/enabled/${repositoryRid}/markings`, "PUT", { enabledMarkings: [42] })).status).toBe(400);
	expect(await (await call(`/jemma/api/exports/v2/enabled/${repositoryRid}`, "GET")).json()).toEqual({ isExportsEnabled: true, enabledMarkings: ["a", org.rid] });
	expect((await call("/jemma/api/exports/enabled/missing", "GET")).status).toBe(404);
});
