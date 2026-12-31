import { beforeAll, expect, test } from "bun:test";
import { pg } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import type { Service } from "../router";
import { markingAccessUpdate } from "../services/control-panel";
import markings from "../services/markings";

const base = "/multipass/api/authz/markings";

const call = async (service: Service, method: string, path: string, payload: unknown = {}) => {
	const url = new URL(path, "http://localhost");
	const response = await service.handle({
		url,
		path,
		method,
		req: new Request(url, { method }),
		body: async () => payload,
	});
	const text = response ? await response.text() : "";
	return { status: response?.status, body: text ? JSON.parse(text) : undefined };
};

beforeAll(async () => {
	await call(markings, "GET", `${base}/usable`);
	await pg`delete from kv where namespace = 'multipass-markings'`;
});

test("marking categories and markings persist through create, edit and access changes", async () => {
	const created = await call(markings, "POST", `${base}/categories/v2`, {
		categoryType: "CONJUNCTIVE",
		description: "",
		displayName: "Sensitivity",
		permissionRequest: { isPublic: true, organizationRids: [], permissions: { ADMINISTER: [fallbackUser.id] } },
	});
	expect(created.status).toBe(200);
	const categoryId = created.body.category.id;
	expect(created.body.categoryPermissionInfo.isPublic).toBe(true);

	const duplicate = await call(markings, "POST", `${base}/categories/v2`, { displayName: "Sensitivity" });
	expect(duplicate.status).toBe(400);

	const updated = await call(markings, "PUT", `${base}/categories/${categoryId}`, { description: "how sensitive" });
	expect(updated.body.category.description).toBe("how sensitive");

	const marking = await call(markings, "POST", `${base}/categories/${categoryId}/markings/v2`, {
		displayName: "Secret",
		description: "",
		permissionRequest: { permissions: { ADMINISTER: [fallbackUser.id] } },
		principalIdsToGrant: [],
	});
	const markingId = marking.body.marking.id;
	expect(marking.body.markingPermissionInfo.permissions.ADMINISTER[0].principalId).toBe(fallbackUser.id);

	await call(markings, "PUT", `${base}/markings/${markingId}`, {
		displayName: "Restricted",
		permissionsToAdd: { USE: ["someone"] },
		permissionsToRemove: {},
	});
	const fetched = await call(markings, "GET", `${base}/markings/${markingId}`);
	expect(fetched.body.marking.displayName).toBe("Restricted");
	expect(fetched.body.markingPermissionInfo.permissions.USE).toEqual([{ principalId: "someone", principalType: "USER" }]);

	const update = [{ markingId, principalIdsToGrant: ["someone"], principalIdsToRevoke: [] }];
	expect(await markingAccessUpdate.handle({ ...(await ctx("POST", `${base}/access/update`, update)) })).toBeUndefined();
	expect((await call(markings, "POST", `${base}/access/update`, update)).status).toBe(204);
	const access = await call(markings, "POST", `${base}/access`, { markingIds: [markingId] });
	expect(access.body.principalIdsByMarkingId[markingId]).toEqual([{ principalId: "someone", principalType: "USER" }]);

	const usable = await call(markings, "GET", `${base}/usable`);
	const category = usable.body.categories.find((c: { id: string }) => c.id === categoryId);
	expect(category.markings.map((m: { displayName: string }) => m.displayName)).toEqual(["Restricted"]);
	expect(usable.body.markingsUserCanUse).toContain(markingId);
});

test("marking category writes are admin-only", async () => {
	const denied = await userContext.run({ ...fallbackUser, isAdmin: false }, () =>
		call(markings, "POST", `${base}/categories/v2`, { displayName: "Nope" }),
	);
	expect(denied.status).toBe(403);
});

const ctx = async (method: string, path: string, payload: unknown) => {
	const url = new URL(path, "http://localhost");
	return { url, path, method, req: new Request(url, { method }), body: async () => payload };
};
