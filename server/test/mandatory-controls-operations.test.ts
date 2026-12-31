import { beforeAll, expect, test } from "bun:test";
import { pg } from "../db";
import { createUser } from "../lib/accounts";
import { byRid, resources, org } from "../lib/store";
import markings from "../services/markings";
import { dispatch, loadServices } from "../router";

const base = "/multipass/api/authz/markings";
const call = async (method: string, path: string, data: unknown = {}) => {
	const url = new URL(`${base}${path}`, "http://localhost");
	const res = await markings.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => data });
	return { status: res?.status, value: res?.status === 204 ? undefined : await res?.json() };
};

beforeAll(async () => {
	await call("GET", "/usable");
	await pg`delete from kv where namespace = 'multipass-markings'`;
});

test("mandatory controls are routed to the persisted store", async () => {
	await loadServices();
	const url = new URL(`${base}/categories`, "http://localhost");
	const req = new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: "Routed controls" }) });
	const created = await dispatch(req, url, url.pathname);
	if (!created) throw new Error("category create did not route");
	expect(created.status).toBe(200);
	const id = (await created.json()).category.id;
	const readUrl = new URL(`${base}/categories/${id}`, url);
	const read = await dispatch(new Request(readUrl), readUrl, readUrl.pathname);
	if (!read) throw new Error("category lookup did not route");
	expect((await read.json()).category.displayName).toBe("Routed controls");
});

test("mandatory control lifecycle and computed resource summaries", async () => {
	const category = (await call("POST", "/categories", { displayName: "Operations", categoryType: "CONJUNCTIVE" })).value.category.id;
	expect((await call("GET", `/categories/${category}`)).value.category.displayName).toBe("Operations");
	expect((await call("PUT", `/categories/${category}`, { displayName: "Private" })).value.category.displayName).toBe("Private");
	expect((await call("PUT", `/categories/${category}/protected`, { protected: true })).value.category.protected).toBe(true);
	const marking = (await call("POST", `/categories/${category}/markings`, { displayName: "Alpha" })).value.marking.id;
	const markingV2 = (await call("POST", `/categories/${category}/markings/v2`, { displayName: "Beta" })).value.marking.id;
	expect(markingV2).not.toBe(marking);
	const firstPage = (await call("GET", "/markings?pageSize=1")).value;
	expect(firstPage.markings).toHaveLength(1);
	expect((await call("GET", `/markings?pageSize=1&pageToken=${firstPage.nextPageToken}`)).value.markings[0].id).toBe(markingV2);
	expect((await call("PUT", "/markings/ids", { globalIds: [`${category}:Alpha`] })).value.markingIdsByGlobalId[`${category}:Alpha`]).toBe(marking);
	expect((await call("PUT", `/markings/${marking}`, { displayName: "Gamma" })).value.marking.displayName).toBe("Gamma");
	expect((await call("GET", `/markings/${marking}`)).value.marking.displayName).toBe("Gamma");
	expect((await call("POST", "/service-marking", { markingId: marking })).value.marking.id).toBe(marking);
	const resource = byRid("ri.compass.main.folder.root") ?? resources[0];
	const original = resource.markings;
	resource.markings = [marking];
	try {
		const summary = (await call("POST", "/resources/summaries", { resources: [resource.rid] })).value;
		expect(summary.markingsSummaries[resource.rid].conjunctive).toContain(marking);
		expect((await call("POST", "/resources", { resources: [resource.rid] })).value.markingsByResource[resource.rid]).toContain(marking);
		expect((await call("POST", "/resources/summaries/changes", { resources: [resource.rid], changes: { [resource.rid]: { markingIdsToRemove: [marking], markingIdsToAdd: [markingV2] } } })).value.markingsSummaries[resource.rid].conjunctive).toEqual([markingV2]);
	} finally {
		resource.markings = original;
	}
	const member = await createUser({ username: `member-${crypto.randomUUID()}` });
	expect((await call("POST", "/access/organization-members", { organizationRids: [org.rid] })).value.members[org.rid]).toContain(member.id);
	const v2 = await call("POST", "/categories/v2", { displayName: `v2-${crypto.randomUUID()}` });
	expect(v2.value.category.id).toBeString();
	expect((await call("POST", "/access/all", { markingIds: [marking] })).value.principalIdsByMarkingId[marking]).toEqual([]);
	expect((await call("POST", "/access/update", [{ markingId: marking, principalIdsToGrant: [member.id] }])).status).toBe(204);
	expect((await call("POST", "/access/all", { markingIds: [marking] })).value.principalIdsByMarkingId[marking]).toEqual([{ principalId: member.id, principalType: "USER" }]);
	const selected = (await call("POST", "/markings", { markingIds: [marking] })).value;
	expect(selected.categories[0].markings.map((m: { id: string }) => m.id)).toEqual([marking]);
	expect((await call("POST", "/markings", { markingIds: ["unknown"] })).value.categories).toEqual([]);
	expect((await call("PUT", "/usable", { markingTypes: ["MANDATORY"] })).value.markingsUserCanUse).toContain(marking);
	expect((await call("PUT", "/usable", { markingTypes: ["CBAC"] })).value.categories).toEqual([]);
	expect((await call("DELETE", `/markings/${marking}`)).status).toBe(204);
	expect((await call("PUT", "/usable", { includeDeleted: true })).value.markingsUserCanUse).toContain(marking);
	expect((await call("PUT", "/usable", { includeDeleted: false })).value.markingsUserCanUse).not.toContain(marking);
	expect((await call("POST", `/markings/${marking}/undelete`)).status).toBe(204);
	expect((await call("GET", `/markings/${marking}`)).value.marking.isDeleted).toBe(false);
	expect((await call("DELETE", `/categories/${category}`)).status).toBe(204);
	expect((await call("POST", `/categories/${category}/undelete`)).status).toBe(204);
	expect((await call("GET", `/categories/${category}`)).value.category.isDeleted).toBe(false);
});
