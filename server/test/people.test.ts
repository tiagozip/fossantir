import { expect, test } from "bun:test";
import { kvGet, pg } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { me, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const call = async (method: string, path: string, payload: unknown = {}) => {
	const url = new URL(`http://localhost/people/api${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: method === "GET" ? undefined : JSON.stringify(payload),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response?.ok) {
		return Promise.reject(new Error(`${response?.status}: ${await response?.text()}`));
	}
	if (response.status === 204) return null;
	return response.json();
};

test("batch favorites are deduplicated, ordered, filtered and persisted", async () => {
	await loadServices();
	const userId = `favorites-${crypto.randomUUID()}`;
	const ids = ["ri.foundry.main.dataset.batch-a", "ri.compass.main.folder.batch-b"];
	for (const rid of ids) resources.push({ rid, name: rid, type: rid.includes("dataset") ? "dataset" : "folder", parent: null, createdBy: me.id, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
	await call("POST", "/personal/insert-favorites", { userId, resourceRids: [ids[0], ids[0], ids[1]] });
	expect((await kvGet<Record<string, string[]>>("people", "favoritesByUser"))?.[userId]).toEqual(ids);
	const filtered = await call("POST", "/personal/get-favorites-by-formula", { userId, resourceKindFormula: { clauses: [{ literals: [{ type: "variable", variable: { type: "resourceType", resourceType: "dataset" } }] }] } });
	expect(filtered.orderedFavorites).toEqual([{ resourceRid: ids[0] }]);
	await call("POST", "/personal/insert-favorites", { userId, resourceRids: [ids[1]], desiredIndex: 0 });
	expect((await call("POST", "/personal/get-favorites-by-formula", { userId })).orderedFavorites).toEqual([{ resourceRid: ids[1] }, { resourceRid: ids[0] }]);
	await call("POST", "/personal/delete-favorites", { userId, resourceRids: [ids[0]] });
	expect((await call("POST", "/personal/get-favorites-by-formula", { userId })).orderedFavorites).toEqual([{ resourceRid: ids[1] }]);
	expect((await kvGet<Record<string, string[]>>("people", "favoritesByUser"))?.[userId]).toEqual([ids[1]]);
});

test("profile rankings distinguish most viewed from most recent", async () => {
	await loadServices();
	const viewer = { ...fallbackUser, id: crypto.randomUUID() };
	const older = "ri.foundry.main.dataset.flights";
	const newer = "ri.foundry.main.dataset.airports";
	const views = [older, older, newer].map((resourceRid) => ({
		type: "viewEvent",
		viewEvent: { userId: viewer.id, resourceRid },
	}));
	await userContext.run(viewer, () => call("POST", "/eventsink/create-events", { createEventRequests: views }));
	await pg`update people_resource_views set viewed_at = '2026-01-01T00:00:00Z' where user_id = ${viewer.id} and resource_rid = ${older}`;
	const request = { userId: viewer.id, numResources: 1 };
	const popular = await call("POST", "/profile/get-popular-resources", request);
	expect(popular.popularResources).toEqual([{ resourceRid: older }]);
	const recent = await call("POST", "/profile/get-recent-resources", request);
	expect(recent.recentResources).toEqual([{ resourceRid: newer }]);
});

test("people favorites and events", async () => {
    await loadServices();
    resources.push({
        rid: "ri.compass.main.dataset.test-fav",
        type: "dataset",
        name: "Test Dataset",
        parent: "ri.compass.main.folder.test",
        createdBy: me.id,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
    });

    await call("POST", "/personal/insert-favorite", {
        userId: me.id,
        resourceRid: "ri.compass.main.dataset.test-fav",
        desiredIndex: 0,
    });

    const favs = await call("POST", "/personal/get-favorites", { userId: me.id });
    expect(favs.orderedFavorites).toContainEqual({ resourceRid: "ri.compass.main.dataset.test-fav" });

    await call("POST", "/eventsink/create-events", {
        createEventRequests: [{
            type: "viewEvent",
            viewEvent: {
                userId: me.id,
                resourceRid: "ri.compass.main.dataset.test-fav"
            }
        }]
    });

    const popular = await call("POST", "/profile/get-popular-resources", {
        userId: me.id,
        numResources: 5,
    });
    expect(popular.popularResources).toContainEqual({ resourceRid: "ri.compass.main.dataset.test-fav" });

    const recent = await call("POST", "/profile/get-recent-resources", {
        userId: me.id,
        numResources: 5,
    });
    expect(recent.recentResources).toContainEqual({ resourceRid: "ri.compass.main.dataset.test-fav" });
    const excluded = await call("POST", "/profile/get-popular-resources", {
        userId: me.id,
        excludedResourceKinds: [{ resourceService: "compass", resourceType: "dataset" }],
    });
    expect(excluded.popularResources).not.toContainEqual({ resourceRid: "ri.compass.main.dataset.test-fav" });
    expect((await call("POST", "/profile/get-recent-resources", { userId: me.id, numResources: 0 })).recentResources).toEqual([]);

    const token = `profile-${crypto.randomUUID()}`;
    await call("POST", "/profile/patch-profile", { profilePatch: { userId: me.id, setBio: token } });
    const profiles = await call("POST", "/profile/get-profiles", { userIds: [me.id] });
    expect(profiles.profiles[me.id]?.userId).toBe(me.id);
    expect(profiles.profiles[me.id]?.bio).toBe(token);
    expect((await call("POST", "/profile/get-profiles", { userIds: ["missing-user"] })).profiles).toEqual({});
    const bioSearch = await call("POST", "/profile/search-profiles", { query: token });
    expect(bioSearch.values.map((profile: { id: string }) => profile.id)).toEqual([me.id]);

    const searched = await call("POST", "/profile/search-profiles", {
        query: me.username,
        pageSize: 5,
    });
    expect(searched.values.some((p: { id: string }) => p.id === me.id)).toBe(true);

    const editOwn = await call("POST", "/profile/get-edit-profile-permission", { userId: me.id });
    expect(editOwn.editProfilePermission.type).toBe("allowed");
    const editOther = await call("POST", "/profile/get-edit-profile-permission", { userId: "nobody" });
    expect(editOther.editProfilePermission.type).toBe("denied");

    const settings = await call("POST", "/profile/get-profile-field-settings", { userId: me.id });
    expect(settings.profileFieldSettings.givenName.isEditable).toBe(true);
    const otherSettings = await call("POST", "/profile/get-profile-field-settings", { userId: "nobody" });
    expect(otherSettings.profileFieldSettings.givenName.isEditable).toBe(false);
});
