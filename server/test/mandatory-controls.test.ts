import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { createUser } from "../lib/accounts";
import { fallbackUser, userContext } from "../lib/current-user";
import { flush, org, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

beforeAll(async () => {
	await loadServices();
});

const call = async (method: string, path: string, payload: unknown = {}) => {
	const url = new URL(`http://localhost/multipass/api${path}`);
	const body = method === "GET" || method === "DELETE" ? undefined : JSON.stringify(payload);
	const req = new Request(url, { method, body, headers: { "content-type": "application/json" } });
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : undefined };
};

const ok = async (method: string, path: string, payload: unknown = {}) => {
	const result = await call(method, path, payload);
	expect(result.status).toBeGreaterThanOrEqual(200);
	expect(result.status).toBeLessThan(300);
	return result.body;
};

test("mandatory controls persist category and marking lifecycle and derive access and resource summaries", async () => {
	const name = `Controls ${crypto.randomUUID()}`;
	const created = await ok("POST", "/authz/markings/categories", { displayName: name, categoryType: "CONJUNCTIVE" });
	const categoryId = created.category.id;
	const first = await ok("POST", `/authz/markings/categories/${categoryId}/markings`, { displayName: "Internal", principalIdsToGrant: [fallbackUser.id] });
	const second = await ok("POST", `/authz/markings/categories/${categoryId}/markings/v2`, { displayName: "Restricted" });
	const markingId = first.marking.id;
	const otherId = second.marking.id;
	expect(otherId).not.toBe(markingId);
	expect((await kvGet<{ markings: { id: string }[] }>("multipass-markings", "state"))?.markings.some((m) => m.id === markingId)).toBe(true);

	await ok("PUT", `/authz/markings/categories/${categoryId}`, { description: "classification policy" });
	await ok("PUT", `/authz/markings/categories/${categoryId}/protected`, true);
	const category = await ok("GET", `/authz/markings/categories/${categoryId}`);
	expect(category.category.description).toBe("classification policy");
	expect(category.category.protected).toBe(true);
	expect(category.category.markings.map((m: { id: string }) => m.id)).toEqual([markingId, otherId]);
	await ok("PUT", `/authz/markings/markings/${markingId}`, { displayName: "Confidential", description: "local policy" });
	const marking = await ok("GET", `/authz/markings/markings/${markingId}`);
	expect(marking.marking.displayName).toBe("Confidential");
	expect(marking.marking.description).toBe("local policy");
	const globalId = `${categoryId}:Confidential`;
	const lookup = await ok("PUT", "/authz/markings/markings/ids", { globalIds: [globalId, "not-found"] });
	expect(lookup.markingIdsByGlobalId).toEqual({ [globalId]: markingId });
	expect((await ok("POST", "/authz/markings/service-marking", { markingId })).marking).toEqual(marking.marking);
	const access = await ok("POST", "/authz/markings/access/all", { markingIds: [markingId, otherId, "missing"] });
	expect(access.principalIdsByMarkingId).toEqual({ [markingId]: [{ principalId: fallbackUser.id, principalType: "USER" }], [otherId]: [] });
	const member = await createUser({ username: `markings-${crypto.randomUUID()}` });
	const members = await ok("POST", "/authz/markings/access/organization-members", { organizationRids: [org.rid, "missing"] });
	expect(members.members[org.rid]).toContain(member.id);
	expect(members.members.missing).toBeUndefined();

	const resource = resources.find((r) => r.type === "dataset");
	if (!resource) throw new Error("Missing seeded dataset");
	const original = [...(resource.markings ?? [])];
	try {
		const applied = await call("POST", `/cbac/edit/setClassification/${encodeURIComponent(resource.rid)}`, [markingId]);
		expect(applied.body).toBe("SUCCESSFUL");
		const request = { resourceRids: [resource.rid] };
		expect((await ok("POST", "/authz/markings/resources", request)).markingsByResource[resource.rid]).toEqual([markingId]);
		const summary = await ok("POST", "/authz/markings/resources/summaries", request);
		expect(summary.markingsSummaries[resource.rid]).toEqual({ conjunctive: [markingId], disjunctive: [] });
		const preview = await ok("POST", "/authz/markings/resources/summaries/changes", { ...request, changes: { [resource.rid]: { markingIdsToRemove: [markingId], markingIdsToAdd: [otherId] } } });
		expect(preview.markingsSummaries[resource.rid]).toEqual({ conjunctive: [otherId], disjunctive: [] });
		expect((await ok("POST", "/authz/markings/resources", request)).markingsByResource[resource.rid]).toEqual([markingId]);
	} finally {
		resource.markings = original;
		await flush();
	}

	await ok("DELETE", `/authz/markings/markings/${markingId}`);
	expect((await ok("GET", `/authz/markings/markings/${markingId}`)).marking.isDeleted).toBe(true);
	await ok("POST", `/authz/markings/markings/${markingId}/undelete`);
	expect((await ok("GET", `/authz/markings/markings/${markingId}`)).marking.isDeleted).toBe(false);
	const unsupported = await ok("GET", "/authz/markings/markings?markingTypes=CBAC");
	expect(unsupported.markings).toEqual([]);
	const listed = await ok("GET", "/authz/markings/markings?pageSize=500&markingTypes=CBAC&markingTypes=MANDATORY");
	expect(listed.markings.map((m: { id: string }) => m.id)).toContain(markingId);
	await ok("DELETE", `/authz/markings/categories/${categoryId}`);
	expect((await ok("GET", `/authz/markings/categories/${categoryId}`)).category.isDeleted).toBe(true);
	expect((await ok("GET", "/authz/markings/markings?pageSize=500")).markings.map((m: { id: string }) => m.id)).not.toContain(markingId);
	expect((await ok("PUT", "/authz/markings/markings/ids", { globalIds: [globalId] })).markingIdsByGlobalId).toEqual({});
	expect((await call("POST", "/authz/markings/service-marking", { markingId })).status).toBe(404);
	await ok("POST", `/authz/markings/categories/${categoryId}/undelete`);
	expect((await ok("GET", `/authz/markings/categories/${categoryId}`)).category.isDeleted).toBe(false);
	expect((await ok("PUT", "/authz/markings/markings/ids", { globalIds: [globalId] })).markingIdsByGlobalId).toEqual({ [globalId]: markingId });
	expect((await ok("POST", "/authz/markings/service-marking", { markingId })).marking.id).toBe(markingId);
	expect((await ok("GET", "/authz/markings/markings?pageSize=500")).markings.map((m: { id: string }) => m.id)).toContain(markingId);
	await ok("DELETE", `/authz/markings/categories/${categoryId}`);
	const stored = await kvGet<{ categories: { id: string; isDeleted: boolean; protected: boolean; description: string }[]; markings: { id: string; isDeleted: boolean; displayName: string }[] }>("multipass-markings", "state");
	expect(stored?.categories.find((entry) => entry.id === categoryId)).toMatchObject({ isDeleted: true, protected: true, description: "classification policy" });
	expect(stored?.markings.find((entry) => entry.id === markingId)).toMatchObject({ isDeleted: false, displayName: "Confidential" });
});

test("mandatory controls paginate active markings and compute disjunctive previews without writing", async () => {
	const created = await ok("POST", "/authz/markings/categories", { displayName: `Disjunctive ${crypto.randomUUID()}`, categoryType: "DISJUNCTIVE" });
	const categoryId = created.category.id;
	const first = await ok("POST", `/authz/markings/categories/${categoryId}/markings`, { displayName: "North", principalIdsToGrant: [fallbackUser.id] });
	const second = await ok("POST", `/authz/markings/categories/${categoryId}/markings/v2`, { displayName: "South" });
	const firstId = first.marking.id;
	const secondId = second.marking.id;
	const all = await ok("GET", "/authz/markings/markings?pageSize=500");
	const offset = all.markings.findIndex((entry: { id: string }) => entry.id === firstId);
	expect(offset).toBeGreaterThanOrEqual(0);
	const listed = await ok("GET", `/authz/markings/markings?pageSize=1&pageToken=${offset}`);
	expect(listed.markings.map((entry: { id: string }) => entry.id)).toEqual([firstId]);
	expect(listed.nextPageToken).toBe(String(offset + 1));
	const next = await ok("GET", `/authz/markings/markings?pageSize=1&pageToken=${listed.nextPageToken}`);
	expect(next.markings.map((entry: { id: string }) => entry.id)).toEqual([secondId]);
	const resource = resources.find((entry) => entry.type === "dataset");
	if (!resource) throw new Error("Missing seeded dataset");
	const original = [...(resource.markings ?? [])];
	try {
		await ok("POST", `/cbac/edit/setClassification/${encodeURIComponent(resource.rid)}`, [firstId]);
		const before = await kvGet("multipass-markings", "state");
		const preview = await ok("POST", "/authz/markings/resources/summaries/changes", {
			resourceRids: [resource.rid],
			changes: { [resource.rid]: { markingIdsToRemove: [firstId], markingIdsToAdd: [secondId, secondId, "unknown"] } },
		});
		expect(preview.markingsSummaries[resource.rid]).toEqual({ conjunctive: [], disjunctive: [[secondId]] });
		expect(await kvGet("multipass-markings", "state")).toEqual(before);
		expect((await ok("POST", "/authz/markings/resources/summaries", { resourceRids: [resource.rid] })).markingsSummaries[resource.rid]).toEqual({ conjunctive: [], disjunctive: [[firstId]] });
		await ok("DELETE", `/authz/markings/markings/${firstId}`);
		await ok("DELETE", `/authz/markings/categories/${categoryId}`);
		await ok("POST", `/authz/markings/categories/${categoryId}/undelete`);
		expect((await ok("GET", `/authz/markings/categories/${categoryId}`)).category.markings.map((entry: { id: string }) => entry.id)).toEqual([secondId]);
		expect((await call("POST", "/authz/markings/service-marking", { markingId: firstId })).status).toBe(404);
		await ok("POST", `/authz/markings/markings/${firstId}/undelete`);
		expect((await ok("POST", "/authz/markings/service-marking", { markingId: firstId })).marking.id).toBe(firstId);
	} finally {
		resource.markings = original;
		await flush();
		await ok("DELETE", `/authz/markings/categories/${categoryId}`);
	}
});

test("concurrent marking writes preserve both additions to the catalog", async () => {
	const created = await ok("POST", "/authz/markings/categories", { displayName: `Concurrent ${crypto.randomUUID()}` });
	const categoryId = created.category.id;
	const [first, second] = await Promise.all([
		ok("POST", `/authz/markings/categories/${categoryId}/markings`, { displayName: "One" }),
		ok("POST", `/authz/markings/categories/${categoryId}/markings/v2`, { displayName: "Two" }),
	]);
	const category = await ok("GET", `/authz/markings/categories/${categoryId}`);
	expect(category.category.markings.map((entry: { id: string }) => entry.id).sort()).toEqual([first.marking.id, second.marking.id].sort());
	await ok("DELETE", `/authz/markings/categories/${categoryId}`);
});

test("mandatory control permission patches and invalid protection updates preserve persisted state", async () => {
	const name = `Permissions ${crypto.randomUUID()}`;
	const category = await ok("POST", "/authz/markings/categories", {
		displayName: name,
		permissionRequest: { permissions: { ADMINISTER: [fallbackUser.id] } },
	});
	const categoryId = category.category.id;
	const marking = await ok("POST", `/authz/markings/categories/${categoryId}/markings/v2`, {
		displayName: "Protected data",
		permissionRequest: { permissions: { USE: [fallbackUser.id] } },
	});
	const markingId = marking.marking.id;
	const principal = { principalId: fallbackUser.id, principalType: "USER" };
	try {
		expect(category.categoryPermissionInfo.permissions.ADMINISTER).toEqual([principal]);
		expect(marking.markingPermissionInfo.permissions.USE).toEqual([principal]);
		await ok("PUT", `/authz/markings/categories/${categoryId}`, {
			permissionsToAdd: { VIEW: [fallbackUser.id, fallbackUser.id] },
			permissionsToRemove: { ADMINISTER: [fallbackUser.id] },
			organizationRidsToAdd: [org.rid, org.rid],
		});
		await ok("PUT", `/authz/markings/markings/${markingId}`, {
			permissionsToAdd: { DECLASSIFY: [fallbackUser.id, fallbackUser.id] },
			permissionsToRemove: { USE: [fallbackUser.id] },
		});
		const readCategory = await ok("GET", `/authz/markings/categories/${categoryId}`);
		expect(readCategory.categoryPermissionInfo.permissions).toEqual({ ADMINISTER: [], VIEW: [principal] });
		expect(readCategory.categoryPermissionInfo.organizationRids).toEqual([org.rid]);
		const readMarking = await ok("GET", `/authz/markings/markings/${markingId}`);
		expect(readMarking.markingPermissionInfo.permissions).toEqual({ USE: [], DECLASSIFY: [principal] });
		await ok("PUT", `/authz/markings/categories/${categoryId}/protected`, true);
		const before = await kvGet("multipass-markings", "state");
		expect((await call("PUT", `/authz/markings/categories/${categoryId}/protected`, "false")).status).toBe(400);
		expect(await kvGet("multipass-markings", "state")).toEqual(before);
		expect((await ok("GET", `/authz/markings/categories/${categoryId}`)).category.protected).toBe(true);
		expect((await call("POST", "/authz/markings/categories", { displayName: name })).status).toBe(400);
		expect((await call("POST", `/authz/markings/categories/${categoryId}/markings`, { displayName: "Protected data" })).status).toBe(400);
		expect(await kvGet("multipass-markings", "state")).toEqual(before);
		await ok("PUT", `/authz/markings/categories/${categoryId}/protected`, false);
		expect((await ok("GET", `/authz/markings/categories/${categoryId}`)).category.protected).toBe(false);
	} finally {
		await ok("DELETE", `/authz/markings/categories/${categoryId}`);
	}
});

test("mandatory controls reject nonexistent records and non-admin writes", async () => {
	expect((await call("GET", "/authz/markings/categories/missing")).status).toBe(404);
	expect((await call("GET", "/authz/markings/markings/missing")).status).toBe(404);
	const denied = await userContext.run({ ...fallbackUser, isAdmin: false }, () => call("POST", "/authz/markings/categories", { displayName: "Denied" }));
	expect(denied.status).toBe(403);
});
