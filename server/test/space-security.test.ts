import { beforeAll, expect, test } from "bun:test";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const user: CurrentUser = {
	id: crypto.randomUUID(),
	username: "space-user",
	displayName: "User",
	email: "user@example.com",
	isAdmin: false,
};

const call = async (who: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const result = await userContext.run(who, () => dispatch(req, url, url.pathname));
	return { status: result?.status ?? 0, json: await result?.json().catch(() => undefined) };
};

test("an ordinary user cannot create spaces or change space settings", async () => {
	const organization = `ri.multipass..organization.${crypto.randomUUID()}`;
	const created = await call(fallbackUser, "POST", "/ai-fde/api/space/create", { name: "Admin space", owningOrganizationRid: organization });
	expect(created.status).toBe(200);
	const space = created.json;

	expect((await call(user, "POST", "/ai-fde/api/space/create", { name: "Rogue", owningOrganizationRid: organization })).status).toBe(403);
	expect((await call(user, "PUT", `/ai-fde/api/space/id/${space.spaceId}/markings`, { markings: ["rogue"] })).status).toBe(403);
	expect((await call(user, "PUT", `/ai-fde/api/space/id/${space.spaceId}/removeMarkings`)).status).toBe(403);
	expect((await call(user, "PUT", `/ai-fde/api/space/organization/${organization}/register-for-deletion`)).status).toBe(403);
	expect((await call(user, "PUT", "/ai-fde/api/space/legacy-space/hidden?value=true")).status).toBe(403);
	expect((await call(user, "POST", "/ai-fde/api/space/legacy-space/markings")).status).toBe(403);

	const after = await call(user, "GET", `/ai-fde/api/space/id/${space.spaceId}`);
	expect(after.status).toBe(200);
	expect(after.json.markings).toEqual([]);
	expect(after.json.registeredForDeletion).toBe(false);
	expect((await call(user, "GET", "/ai-fde/api/space/legacy-space")).json.isHidden).toBe(false);
});

test("an ordinary user cannot flip an organization's source creation setting", async () => {
	const organization = `ri.multipass..organization.${crypto.randomUUID()}`;
	for (const base of ["/ai-fde/api", "/magritte-coordinator/api"]) {
		const path = `${base}/source-creation-auth/organizations/${organization}/source-creation-auth`;
		expect((await call(user, "POST", path, { enableOrganizationScopedSourceCreation: true })).status).toBe(403);
		expect((await call(user, "GET", path)).json).toEqual({ organizationPermissionsEnabled: false });
	}
	const path = `/ai-fde/api/source-creation-auth/organizations/${organization}/source-creation-auth`;
	expect((await call(fallbackUser, "POST", path, { enableOrganizationScopedSourceCreation: true })).status).toBe(200);
	expect((await call(user, "GET", path)).json).toEqual({ organizationPermissionsEnabled: true });
});
