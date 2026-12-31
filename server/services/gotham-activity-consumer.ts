import { kvGet, kvSet, migrate, pg } from "../db";
import { currentUser } from "../lib/current-user";
import { queryAudit, recordAudit } from "../lib/audit";
import { authorize } from "../lib/access";
import { type Ctx, json, type Service } from "../router";

const prefix = "/ai-fde/api";
const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const list = (value: unknown) => Array.isArray(value) ? value.map(String) : [];
const readNamespace = (user: string) => `gotham-activity-read:${user}`;
const subscriptionNamespace = (user: string) => `gotham-activity-subscription:${user}`;
type Activity = { id: string; resourceGid: string; eventType: string; timestamp: string; externalTags: string[]; aggregationKey?: string; attribution: { userId: string; timestamp?: string }; payload: Record<string, unknown> };

const eventsFor = async (rids: string[]) => {
	const pages = rids.length
		? await Promise.all(rids.map((rid) => queryAudit({ rid, outcome: "success", limit: 1000 })))
		: [await queryAudit({ outcome: "success", limit: 1000 })];
	const rows = pages.flatMap((page) => page.values).filter((row) => row.rid);
	const decisions = await Promise.all([...new Set(rows.map((row) => row.rid as string))].map(async (rid) => [rid, (await authorize(rid)).allowed] as const));
	const allowed = new Map(decisions);
	return rows.filter((row) => allowed.get(row.rid as string)).map((row): Activity => ({
		id: String(row.detail.activityId ?? row.id), resourceGid: row.rid as string,
		eventType: String(row.detail.eventType ?? row.action), timestamp: String(row.detail.timestamp ?? row.ts),
		externalTags: list(row.detail.externalTags), aggregationKey: String(row.detail.group ?? row.detail.aggregationKey ?? row.action),
		attribution: { userId: row.actorId ?? "", timestamp: String(row.detail.timestamp ?? row.ts) }, payload: object(row.detail.payload ?? row.detail),
	})).sort((a, b) => b.timestamp.localeCompare(a.timestamp));
};
const filtered = (events: Activity[], input: Record<string, unknown>) => {
	const eventTypes = list(input.eventTypeFilters ?? input.eventTypes);
	const users = list(input.userIdFilters ?? input.userIds);
	const tags = list(input.externalTagFilters ?? input.externalTags);
	const start = input.startDate ? Date.parse(String(input.startDate)) : Number.NEGATIVE_INFINITY;
	const end = input.endDate ? Date.parse(String(input.endDate)) : Number.POSITIVE_INFINITY;
	return events.filter((event) => (!eventTypes.length || eventTypes.includes(event.eventType)) && (!users.length || users.includes(event.attribution.userId)) && (!tags.length || tags.some((tag) => event.externalTags.includes(tag))) && Date.parse(event.timestamp) >= start && Date.parse(event.timestamp) <= end);
};
const page = (events: Activity[], input: Record<string, unknown>) => {
	const offset = Math.max(0, Number(input.pageToken) || 0);
	const size = Math.min(500, Math.max(1, Number(input.pageSize) || 50));
	return { events: events.slice(offset, offset + size).map((event) => ({ resourceGid: event.resourceGid, aggregatedEvent: { aggregationKey: event.aggregationKey ?? event.id, events: [event], mostRecentTimestamp: event.timestamp } })), pagingToken: offset + size < events.length ? String(offset + size) : null };
};
const subscribed = (value: unknown) => {
	const input = object(value);
	if (typeof input.isSubscribed === "boolean") return input.isSubscribed;
	if (typeof input.subscribed === "boolean") return input.subscribed;
	if (typeof input.subscriptionStatus === "string") return input.subscriptionStatus === "SUBSCRIBED";
	return Boolean(value);
};
const query = (params: URLSearchParams) => {
	const result: Record<string, unknown> = Object.fromEntries(params);
	for (const key of ["eventTypeFilters", "externalTagFilters", "userIdFilters"]) {
		const values = params.getAll(key).flatMap((v) => v.split(",")).filter(Boolean);
		if (values.length) result[key] = values;
	}
	return result;
};

const status = (resourceGid: string, isSubscribed: boolean, overrides: unknown[] = []) => ({ resourceGid, isSubscribed, subscriptionStatus: isSubscribed ? "SUBSCRIBED" : "UNSUBSCRIBED", subscriptionOverrides: overrides });

export const gothamActivityRoute = async (ctx: Ctx): Promise<Response | undefined> => {
	const path = ctx.path.slice(prefix.length);
	if (!path.startsWith("/activity/")) return undefined;
	await migrate();
	const rest = path.slice("/activity/".length);
	const user = currentUser().id;
	const input = ctx.method === "PUT" ? object(await ctx.body()) : {};
	if (rest === "feature-flags" && ctx.method === "GET") {
		const [eventCount, subscriptionCount] = await Promise.all([pg`select count(*)::int as count from audit_log where rid is not null`, pg`select count(*)::int as count from kv where namespace = ${subscriptionNamespace(user)}`]);
		return json({ isFilterByExternalTagsEnabled: true, unreadEventsV2: eventCount[0].count > 0, subscriptions: subscriptionCount[0].count > 0, aggregation: true });
	}
	if (rest === "bulkLoad" && ctx.method === "PUT") {
		const resourceGids = list(input.resourceGids);
		return json(page(filtered(await eventsFor(resourceGids), input), input));
	}
	if (rest === "searchLatestActivity" && ctx.method === "PUT") {
		const resourceGids = [...list(input.resourceGids), ...list(input.objectRids)];
		const query = String(input.query ?? "").toLowerCase();
		const values = filtered(await eventsFor(resourceGids), input).filter((event) => !query || JSON.stringify(event).toLowerCase().includes(query));
		return json(page(values, input));
	}
	if (rest === "subscription-status/bulk-modify" && ctx.method === "PUT") {
		const modifications = Array.isArray(input.modifications) ? input.modifications : Array.isArray(input.statuses) ? input.statuses : [];
		const statuses = [];
		for (const raw of modifications) {
			const modification = object(raw);
			const resourceGid = String(modification.resourceGid ?? modification.artifactGid ?? "");
			if (!resourceGid) continue;
			const value = status(resourceGid, subscribed(modification), Array.isArray(modification.subscriptionOverrides) ? modification.subscriptionOverrides : []);
			await kvSet(subscriptionNamespace(user), resourceGid, value);
			statuses.push(value);
		}
		return json({ statuses, subscriptionStatuses: statuses });
	}
	if (rest === "user-subscriptions" && ctx.method === "GET") {
		const rows = await pg`select value from kv where namespace = ${subscriptionNamespace(user)} and value->>'isSubscribed' = 'true' order by updated_at desc`;
		return json({ subscriptions: rows.map((row) => row.value) });
	}
	const match = rest.match(/^(load-aggregation|load|read-state|subscription-status|unread-events\/status|unread-events-v2\/status)\/(.+)$/);
	if (!match) return undefined;
	const kind = match[1];
	const rid = decodeURIComponent(match[2]);
	if (kind === "read-state") {
		if (ctx.method === "PUT") {
			const timestamp = String(input.timestamp ?? new Date().toISOString());
			await kvSet(readNamespace(user), rid, { timestamp });
			return json({ timestamp });
		}
		if (ctx.method === "GET") return json((await kvGet(readNamespace(user), rid)) ?? { timestamp: null });
	}
	if (kind === "subscription-status") {
		if (ctx.method === "PUT") {
			const value = status(rid, subscribed(input), Array.isArray(input.subscriptionOverrides) ? input.subscriptionOverrides : []);
			await kvSet(subscriptionNamespace(user), rid, value);
			return json(value);
		}
		if (ctx.method === "GET") return json((await kvGet(subscriptionNamespace(user), rid)) ?? status(rid, false));
	}
	const events = await eventsFor([rid]);
	if (kind === "load" && ctx.method === "GET") {
		const params = query(ctx.url.searchParams);
		return json(page(filtered(events, params), params));
	}
	if (kind === "load-aggregation" && ctx.method === "GET") {
		const keys = ctx.url.searchParams.getAll("aggregationKeys").flatMap((key) => key.split(","));
		return json({ events: events.filter((event) => !keys.length || keys.includes(event.aggregationKey ?? "")) });
	}
	if ((kind === "unread-events/status" || kind === "unread-events-v2/status") && ctx.method === "GET") {
		const read = await kvGet<{ timestamp: string | null }>(readNamespace(user), rid);
		const deny = ctx.url.searchParams.getAll("eventTypeDenyList").flatMap((value) => value.split(","));
		const unread = events.some((event) => (!read?.timestamp || event.timestamp > read.timestamp) && !deny.includes(event.eventType));
		return json({ hasUnreadEvents: unread, unread });
	}
	return undefined;
};

export const recordGothamActivity = async (event: Partial<Activity> & { resourceGid: string; eventType: string }) => {
	const value: Activity = { id: event.id ?? crypto.randomUUID(), resourceGid: event.resourceGid, eventType: event.eventType, timestamp: event.timestamp ?? new Date().toISOString(), externalTags: event.externalTags ?? [], aggregationKey: event.aggregationKey, attribution: event.attribution ?? { userId: currentUser().id }, payload: event.payload ?? {} };
	await recordAudit({ action: event.eventType, outcome: "success", actor: { ...currentUser(), id: value.attribution.userId }, rid: value.resourceGid, detail: { activityId: value.id, timestamp: value.timestamp, eventType: value.eventType, externalTags: value.externalTags, group: value.aggregationKey, payload: value.payload } });
	return value;
};

export default { name: "gotham-activity-consumer", prefix, handle: gothamActivityRoute } satisfies Service;
