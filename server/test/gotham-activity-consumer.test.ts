import { expect, test } from "bun:test";
import aiFde from "../services/ai-fde";
import activity, { recordGothamActivity } from "../services/gotham-activity-consumer";

const base = "/ai-fde/api";
const call = async (path: string, method = "GET", body?: unknown) => {
	const url = new URL(base + path, "http://localhost");
	const ctx = { path: url.pathname, method, url, req: new Request(url, { method }), body: async () => body };
	const response = await aiFde.handle(ctx);
	expect(response.status).toBe(200);
	return response.json();
};

test("activity loading filters persisted events and tracks read state", async () => {
	const rid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const older = await recordGothamActivity({ resourceGid: rid, eventType: "COMMENT", timestamp: "2026-01-01T00:00:00.000Z", externalTags: ["review"], aggregationKey: "thread-a", payload: { text: "first note" } });
	const newer = await recordGothamActivity({ resourceGid: rid, eventType: "BUILD", timestamp: "2026-01-02T00:00:00.000Z", externalTags: ["pipeline"], aggregationKey: "build-a", payload: { text: "successful telescope build" } });
	const other = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	await recordGothamActivity({ resourceGid: other, eventType: "COMMENT", payload: { text: "unrelated" } });
	const bulk = await call("/activity/bulkLoad", "PUT", { resourceGids: [rid], eventTypeFilters: ["BUILD"], pageSize: 10 });
	expect(bulk.events).toHaveLength(1);
	expect(bulk.events[0].resourceGid).toBe(rid);
	expect(bulk.events[0].aggregatedEvent.events[0].id).toBe(newer.id);
	const loaded = await call(`/activity/load/${rid}?externalTagFilters=pipeline&pageSize=1`);
	expect(loaded.events[0].aggregatedEvent.events[0].externalTags).toContain("pipeline");
	const aggregation = await call(`/activity/load-aggregation/${rid}?aggregationKeys=thread-a`);
	expect(aggregation.events.map((event: {id: string}) => event.id)).toEqual([older.id]);
	const searched = await call("/activity/searchLatestActivity", "PUT", { resourceGids: [rid], query: "telescope", pageSize: 5 });
	expect(searched.events[0].aggregatedEvent.events[0].id).toBe(newer.id);
	expect((await call(`/activity/unread-events/status/${rid}`)).hasUnreadEvents).toBe(true);
	await call(`/activity/read-state/${rid}`, "PUT", { timestamp: newer.timestamp });
	expect((await call(`/activity/read-state/${rid}`)).timestamp).toBe(newer.timestamp);
	expect((await call(`/activity/unread-events/status/${rid}`)).hasUnreadEvents).toBe(false);
	await call(`/activity/read-state/${rid}`, "PUT", { timestamp: older.timestamp });
	expect((await call(`/activity/unread-events-v2/status/${rid}?eventTypeDenyList=BUILD`)).hasUnreadEvents).toBe(false);
	expect((await call(`/activity/unread-events-v2/status/${rid}`)).hasUnreadEvents).toBe(true);
});

test("subscriptions persist individually and in bulk", async () => {
	const first = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const second = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const emptyFlags = await call("/activity/feature-flags");
	expect(emptyFlags.aggregation).toBe(true);
	await call(`/activity/subscription-status/${first}`, "PUT", { isSubscribed: true, subscriptionOverrides: ["BUILD"] });
	const firstStatus = await call(`/activity/subscription-status/${first}`);
	expect(firstStatus).toMatchObject({ resourceGid: first, isSubscribed: true, subscriptionOverrides: ["BUILD"] });
	const changed = await call("/activity/subscription-status/bulk-modify", "PUT", { modifications: [{ resourceGid: first, isSubscribed: false }, { resourceGid: second, isSubscribed: true }] });
	expect(changed.statuses).toHaveLength(2);
	expect((await call(`/activity/subscription-status/${first}`)).isSubscribed).toBe(false);
	const subscriptions = await call("/activity/user-subscriptions");
	expect(subscriptions.subscriptions.map((entry: {resourceGid: string}) => entry.resourceGid)).toContain(second);
	expect(subscriptions.subscriptions.map((entry: {resourceGid: string}) => entry.resourceGid)).not.toContain(first);
	const flags = await call("/activity/feature-flags");
	expect(flags.subscriptions).toBe(true);
});

test("ai-fde delegates activity paths", async () => {
	const response = await activity.handle({ path: `${base}/activity/user-subscriptions`, method: "GET", url: new URL(`${base}/activity/user-subscriptions`, "http://localhost"), req: new Request("http://localhost"), body: async () => ({}) });
	expect(response?.status).toBe(200);
});
