import { expect, test } from "bun:test";
import service, { magritteSourceCreationAuth } from "../services/source-creation-auth";

const call = async (method: string, rid: string, input: unknown = {}) => {
	const url = new URL(`http://localhost/ai-fde/api/source-creation-auth/organizations/${rid}/source-creation-auth`);
	const response = await service.handle({ req: new Request(url), url, path: url.pathname, method, body: async () => input });
	expect(response).toBeDefined();
	return response!;
};

test("source creation authorization is persisted and isolated by organization", async () => {
	const rid = crypto.randomUUID();
	const other = crypto.randomUUID();
	expect(await (await call("GET", rid)).json()).toEqual({ organizationPermissionsEnabled: false });
	expect((await call("POST", rid, { enableOrganizationScopedSourceCreation: true })).status).toBe(200);
	expect(await (await call("GET", rid)).json()).toEqual({ organizationPermissionsEnabled: true });
	expect(await (await call("GET", other)).json()).toEqual({ organizationPermissionsEnabled: false });
	await call("POST", rid, { enableOrganizationScopedSourceCreation: false });
	expect(await (await call("GET", rid)).json()).toEqual({ organizationPermissionsEnabled: false });
	expect((await call("POST", rid, { enableOrganizationScopedSourceCreation: "true" })).status).toBe(400);
});

test("magritte coordinator base shares the same source creation setting", async () => {
	const rid = crypto.randomUUID();
	await call("POST", rid, { enableOrganizationScopedSourceCreation: true });
	const url = new URL(`http://localhost/magritte-coordinator/api/source-creation-auth/organizations/${rid}/source-creation-auth`);
	const response = await magritteSourceCreationAuth.handle({ req: new Request(url), url, path: url.pathname, method: "GET", body: async () => ({}) });
	expect(await response?.json()).toEqual({ organizationPermissionsEnabled: true });
});
