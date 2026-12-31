import { expect, test } from "bun:test";
import { recordAudit } from "../lib/audit";
import { currentUser } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const resourceRid = "ri.foundry.main.dataset.flights";
const call = async (suffix: string, body: unknown) => {
	const path = `/people/api${suffix}`;
	const url = new URL(path, "http://localhost");
	const res = await dispatch(new Request(url, { method: "POST", body: JSON.stringify(body) }), url, path);
	if (!res) throw new Error(`unhandled ${path}`);
	return res;
};

test("compute resource statistics from views, favorites and successful writes", async () => {
	await loadServices();
	const actor = currentUser();
	const startTime = new Date().toISOString();
	const view = { type: "viewEvent", viewEvent: { resourceRid, userId: actor.id } };
	expect((await call("/eventsink/create-events", { createEventRequests: [view, view] })).status).toBe(204);
	expect((await call("/personal/insert-favorite", { resourceRid, userId: actor.id })).status).toBe(204);
	await recordAudit({ actor, rid: resourceRid, method: "PUT", status: 204, action: "test", outcome: "success" });
	const query = async (op: string, overrides: Record<string, unknown> = {}) => {
		const res = await call(op, { resourceRids: [resourceRid], startTime, ...overrides });
		expect(res.status).toBe(200);
		return res.json();
	};
	expect((await query("/resource/statistics/get-view-counts")).viewCounts).toEqual([{ resourceRid, numViews: 2 }]);
	expect((await query("/resource/statistics/get-unique-view-counts")).uniqueViewCounts).toEqual([{ resourceRid, numUniqueViews: 1 }]);
	expect((await query("/resource/statistics/get-views-over-time")).viewBuckets).toMatchObject([{ resourceRid, numViews: 2 }]);
	expect((await query("/resource/statistics/get-views-over-time", { resourceRids: [resourceRid, resourceRid] })).viewBuckets).toHaveLength(1);
	expect((await query("/resource/statistics/get-unique-views-over-time")).uniqueViewBuckets).toMatchObject([{ resourceRid, numUniqueViews: 1 }]);
	expect((await query("/resource/statistics/get-contribution-counts")).contributionCounts).toEqual([{ resourceRid, numContributions: 1 }]);
	expect((await query("/resource/statistics/get-contributions-over-time")).contributionBuckets).toMatchObject([{ resourceRid, numContributions: 1 }]);
	expect((await query("/resource/statistics/get-contributors")).contributors).toEqual([{ resourceRid, contributors: [{ userId: actor.id, numContributions: 1 }] }]);
	expect((await query("/resource/statistics/get-favorite-counts")).favoriteCounts).toEqual([{ resourceRid, numFavorites: 1 }]);
	const future = new Date(Date.now() + 60000).toISOString();
	expect((await query("/resource/statistics/get-view-counts", { startTime: future })).viewCounts).toEqual([{ resourceRid, numViews: 0 }]);
	expect((await query("/resource/statistics/get-unique-view-counts", { startTime: future })).uniqueViewCounts).toEqual([{ resourceRid, numUniqueViews: 0 }]);
	expect((await query("/resource/statistics/get-contribution-counts", { startTime: future })).contributionCounts).toEqual([{ resourceRid, numContributions: 0 }]);
	expect((await query("/resource/statistics/get-contributors", { startTime: future })).contributors).toEqual([{ resourceRid, contributors: [] }]);
	for (const [path, field] of [
		["/resource/statistics/get-views-over-time", "viewBuckets"],
		["/resource/statistics/get-unique-views-over-time", "uniqueViewBuckets"],
		["/resource/statistics/get-contributions-over-time", "contributionBuckets"],
	]) {
		expect((await query(path, { startTime: future }))[field]).toEqual([]);
	}
	expect((await query("/resource/statistics/get-favorite-counts", { resourceRids: [`ri.test.missing.${crypto.randomUUID()}`] })).favoriteCounts).toEqual([]);
	expect((await call("/resource/statistics/get-view-counts", { resourceRids: [resourceRid], startTime: "invalid" })).status).toBe(400);
	expect((await call("/personal/delete-favorite", { resourceRid, userId: actor.id })).status).toBe(204);
	expect((await query("/resource/statistics/get-favorite-counts")).favoriteCounts).toEqual([{ resourceRid, numFavorites: 0 }]);
});
