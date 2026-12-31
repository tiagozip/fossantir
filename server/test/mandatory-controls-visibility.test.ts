import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { org } from "../lib/store";
import { createOrganization, deleteOrganization, setOrganizationMembers } from "../lib/access";

const suffix = crypto.randomUUID().slice(0, 8);
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let owner: CurrentUser;
let viewer: CurrentUser;
let outsider: CurrentUser;
const project = `ri.compass.main.folder.a17-${suffix}`;
const datasetRid = `ri.foundry.main.dataset.a17-${suffix}`;

const as = (user: { id: string; username: string }): CurrentUser => ({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false });
const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 599 }));
};
const read = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const response = await call(user, method, path, data);
	expect(response.status).toBe(200);
	return response.json();
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	owner = as(await createUser({ username: `a17-owner-${suffix}`, isAdmin: false }));
	viewer = as(await createUser({ username: `a17-viewer-${suffix}`, isAdmin: false }));
	outsider = as(await createUser({ username: `a17-outsider-${suffix}`, isAdmin: false }));
	const now = new Date().toISOString();
	resources.push({ rid: project, name: `a17-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: now, updatedAt: now });
	resources.push({ rid: datasetRid, name: `a17-${suffix}`, type: "dataset", parent: project, createdBy: owner.id, createdAt: now, updatedAt: now });
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const base = "/multipass/api/authz/markings";
const orgMarking = org.rid.split(".").pop() as string;
const category = async (isPublic: boolean) => (await read(fallbackUser, "POST", `${base}/categories/v2`, {
	displayName: `a17-${crypto.randomUUID()}`,
	permissionRequest: { isPublic, organizationRids: [], permissions: {} },
})).category.id as string;
const marking = async (categoryId: string, access: string[], permissions: Record<string, string[]> = {}) => (await read(fallbackUser, "POST", `${base}/categories/${categoryId}/markings/v2`, {
	displayName: `a17-${crypto.randomUUID()}`,
	principalIdsToGrant: access,
	permissionRequest: { permissions },
})).marking.id as string;

test("the usable catalog reports the markings the caller holds and may apply", async () => {
	const publicCategory = await category(true);
	const held = await marking(publicCategory, [viewer.id], { USE: [viewer.id] });
	const removable = await marking(publicCategory, [], { DECLASSIFY: [viewer.id] });
	const mine = await read(viewer, "GET", `${base}/usable`);
	expect(mine.userMarkings).toContain(orgMarking);
	expect(mine.userMarkings).toContain(held);
	expect(mine.userMarkings).not.toContain(removable);
	expect(mine.markingsUserCanUse).toContain(held);
	expect(mine.markingsUserCanUse).not.toContain(removable);
	expect(mine.markingsUserCanDeclassify).toEqual([removable]);
	const theirs = await read(outsider, "PUT", `${base}/usable`, { markingTypes: ["MANDATORY"], includeDeleted: false });
	expect(theirs.userMarkings).toEqual([orgMarking]);
	expect(theirs.markingsUserCanUse).toEqual([orgMarking]);
});

test("a hidden category and its markings are only shown to related users", async () => {
	const hidden = await category(false);
	const secret = await marking(hidden, [viewer.id]);
	const names = async (user: CurrentUser) => (await read(user, "GET", `${base}/categories`)).categories.map((item: { id: string }) => item.id);
	expect(await names(fallbackUser)).toContain(hidden);
	expect(await names(viewer)).toContain(hidden);
	expect(await names(outsider)).not.toContain(hidden);
	expect((await call(outsider, "GET", `${base}/categories/${hidden}`)).status).toBe(404);
	expect((await call(outsider, "GET", `${base}/markings/${secret}`)).status).toBe(404);
	expect((await call(viewer, "GET", `${base}/markings/${secret}`)).status).toBe(200);
	expect((await read(outsider, "POST", `${base}/markings`, { markingIds: [secret] })).markings).toEqual({});
	expect((await read(outsider, "POST", `${base}/access`, { markingIds: [secret] })).principalIdsByMarkingId).toEqual({});
	expect((await read(viewer, "POST", `${base}/access`, { markingIds: [secret] })).principalIdsByMarkingId[secret]).toHaveLength(1);
	const lookup = async (user: CurrentUser) => (await read(user, "POST", `${base}/access/principals`, { principalIds: [viewer.id], markingTypes: ["MANDATORY"] })).categoryAndMarkingIds[viewer.id];
	const full = await lookup(fallbackUser);
	expect(full.markingIds).toContain(orgMarking);
	expect(full.markingIds).toContain(secret);
	expect(full.hasHiddenMarkingIds).toBe(false);
	const partial = await lookup(outsider);
	expect(partial.markingIds).toContain(orgMarking);
	expect(partial.markingIds).not.toContain(secret);
	expect(partial.categoryIds).not.toContain(hidden);
	expect(partial.hasHiddenMarkingIds).toBe(true);
});

test("members of another organization are not listed for outsiders", async () => {
	const other = createOrganization(`a17-${suffix}`);
	setOrganizationMembers(other.rid, [viewer.id]);
	try {
		const members = async (user: CurrentUser) => (await read(user, "POST", `${base}/access/organization-members`, { organizationRids: [other.rid, org.rid] })).members;
		expect((await members(fallbackUser))[other.rid]).toEqual([viewer.id]);
		expect((await members(fallbackUser))[org.rid]).not.toContain(viewer.id);
		expect((await members(viewer))[other.rid]).toEqual([viewer.id]);
		expect((await members(viewer))[org.rid]).toBeUndefined();
		expect((await members(outsider))[other.rid]).toBeUndefined();
	} finally {
		deleteOrganization(other.rid);
	}
});
