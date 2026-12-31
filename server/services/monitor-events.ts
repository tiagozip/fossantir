import { organizationsOf } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { persistentMap } from "../lib/persistent-state";
import { type Ctx, json, type Service } from "../router";
import {
	type MonitorEvent,
	monitorEvents,
	monitors,
	saveEvents,
} from "./object-sentinel";

type Query = {
	monitorRid?: string;
	monitorRids?: string[];
	rids?: string[];
	branchRid?: string;
	eventIds?: string[];
	eventType?: string;
	objectRids?: string[];
	excludedFields?: string[];
	pageToken?: string;
	pageSize?: number;
	events?: Partial<MonitorEvent>[];
	monitorEvents?: Partial<MonitorEvent>[];
};
const objectRidOf = (value: unknown) => {
	const object = value as {
		objectRid?: string;
		affectedObject?: { objectRid?: string };
	} | null;
	return object?.objectRid ?? object?.affectedObject?.objectRid;
};
const sameOrganization = (creator: string) => {
	const user = currentUser();
	if (!creator || creator === user.id) return true;
	const theirs = organizationsOf(creator);
	if (!theirs.length) return true;
	const mine = organizationsOf(user.id);
	if (mine.length) return mine.some((rid) => theirs.includes(rid));
	return user.isAdmin;
};
export const monitorReadable = (rid: string) => {
	const entry = monitors.get(rid);
	if (!entry) return false;
	return sameOrganization(
		String(entry.versions[0]?.metadata.createdBy ?? ""),
	);
};
const visible = (event: MonitorEvent) =>
	monitorReadable(event.monitorRid) &&
	(!event.userId || event.userId === currentUser().id);
const views = await persistentMap<string, string>(
	"object-sentinel",
	"event-views",
);
const all = () => [...monitorEvents.values()].flat();
const ids = (body: Query) =>
	body.monitorRids ?? body.rids ?? (body.monitorRid ? [body.monitorRid] : []);
const selected = (events: MonitorEvent[], request: Query) => {
	const monitorRids = ids(request);
	return events.filter(
		(event) =>
			visible(event) &&
			(!monitorRids.length || monitorRids.includes(event.monitorRid)) &&
			(request.branchRid == null || event.branchRid === request.branchRid) &&
			(!request.eventIds?.length || request.eventIds.includes(event.eventId)) &&
			(!request.eventType ||
				event.triggerType === request.eventType ||
				event.result.type === request.eventType) &&
			(!request.objectRids?.length ||
				event.affectedObjects.some((object) =>
					request.objectRids?.includes(objectRidOf(object) ?? ""),
				)),
	);
};
const project = (event: MonitorEvent, request: Query) =>
	Object.fromEntries(
		Object.entries(event).filter(
			([key]) => !request.excludedFields?.includes(key),
		),
	);
const paginate = (events: MonitorEvent[], request: Query) => {
	const offset = Math.max(0, Number(request.pageToken) || 0);
	const size = Math.max(1, Math.min(1000, Number(request.pageSize) || 100));
	const values = events
		.slice(offset, offset + size)
		.map((event) => project(event, request));
	return {
		events: values,
		values,
		nextPageToken: offset + size < events.length ? String(offset + size) : null,
	};
};
export const handleMonitorEvents = async (ctx: Ctx) => {
	const path = ctx.path.replace(/^\/(?:object-sentinel|ai-fde)\/api/, "");
	if (!path.startsWith("/registry/v0/")) return undefined;
	const body = ctx.method === "GET" ? {} : ((await ctx.body()) ?? {});
	const request =
		body.type === "start"
			? body.start
			: body.type === "continue"
				? body.continue
				: body;
	const query: Query = {
		...request,
		...Object.fromEntries(ctx.url.searchParams),
	};
	if (ctx.url.searchParams.has("excludedFields"))
		query.excludedFields = ctx.url.searchParams
			.getAll("excludedFields")
			.flatMap((value) => value.split(","));
	const reset = path.match(/^\/registry\/v0\/reset-event-set-view\/([^/]+)$/);
	if (ctx.method === "GET" && reset) {
		const rid = decodeURIComponent(reset[1]);
		if (!monitorReadable(rid))
			return json(
				{ errorCode: "NOT_FOUND", errorName: "Default:NotFound" },
				404,
			);
		views.map.delete(`${currentUser().id}:${rid}:${query.branchRid ?? ""}`);
		await views.save();
		return new Response(null, { status: 204 });
	}
	const route = path.match(
		/^\/registry\/v0\/monitors\/([^/]+)\/(events(?:\/[^/]+)?|globally-scoped-events|metadata-events|combined-events)$/,
	);
	if (
		route &&
		(route[2] === "globally-scoped-events"
			? ["GET", "PUT"].includes(ctx.method)
			: ctx.method === (route[2] === "combined-events" ? "PUT" : "GET"))
	) {
		const rid = decodeURIComponent(route[1]);
		if (!monitorReadable(rid))
			return json(
				{ errorCode: "NOT_FOUND", errorName: "Default:NotFound" },
				404,
			);
		const events = selected(monitorEvents.get(rid) ?? [], query);
		if (route[2].startsWith("events/")) {
			const event = events.find(
				(event) => event.eventId === decodeURIComponent(route[2].slice(7)),
			);
			return event
				? json({
						event: project(event, query),
						monitorEvent: project(event, query),
					})
				: json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound" }, 404);
		}
		const filtered =
			route[2] === "metadata-events"
				? events.filter((event) =>
						["create", "publish", "metadata"].includes(event.triggerType),
					)
				: route[2] === "globally-scoped-events"
					? events.filter((event) => !event.userId)
					: events;
		if (route[2] !== "combined-events") return json(paginate(filtered, query));
		const key = `${currentUser().id}:${rid}:${query.branchRid ?? ""}`;
		if (!views.map.has(key)) {
			views.map.set(
				key,
				`ri.object-sentinel.main.event-set.${crypto.randomUUID()}`,
			);
			await views.save();
		}
		return json({
			...paginate(filtered, query),
			eventSetRid: views.map.get(key),
		});
	}
	if (ctx.method === "GET" && path === "/registry/v0/monitors-getEvents")
		return json(paginate(selected(all(), query), query));
	if (ctx.method !== "POST") return undefined;
	if (path === "/registry/v0/monitors/bulk-events")
		return json(
			paginate(
				selected(all(), {
					...query,
					monitorRids: Array.isArray(body) ? body : ids(query),
				}),
				query,
			),
		);
	if (
		[
			"/registry/v0/monitors/latest-event-per-object",
			"/registry/v0/monitors/latest-event-per-object-v2",
			"/registry/v0/monitors/latest-event-of-type",
		].includes(path)
	) {
		const events = selected(all(), query);
		const latest = new Map<string, MonitorEvent>();
		for (const event of events) {
			const keys = path.endsWith("latest-event-of-type")
				? [event.monitorRid]
				: event.affectedObjects
						.map(objectRidOf)
						.filter(
							(key): key is string =>
								Boolean(key) &&
								(!query.objectRids?.length ||
									query.objectRids.includes(key ?? "")),
						);
			for (const key of keys) {
				const previous = latest.get(key);
				if (
					!previous ||
					Date.parse(previous.timestamp) <= Date.parse(event.timestamp)
				)
					latest.set(key, event);
			}
		}
		return json({
			...paginate([...new Set(latest.values())], query),
			latestEventPerObject: Object.fromEntries(latest),
			latestEvents: Object.fromEntries(latest),
		});
	}
	if (path === "/registry/v0/monitors/event-summaries") {
		const events = selected(all(), query);
		const rids: string[] = (
			ids(query).length ? ids(query) : [...monitors.keys()]
		).filter(monitorReadable);
		const summaries = rids.map((monitorRid) => {
			const values = events.filter((event) => event.monitorRid === monitorRid);
			return {
				monitorRid,
				eventCount: values.length,
				latestEvent: values.at(-1) ?? null,
				unseenCount: values.filter(
					(event) => !event.seenBy.includes(currentUser().id),
				).length,
			};
		});
		return json({ summaries, values: summaries });
	}
	if (path === "/registry/v0/monitors/seen-events") {
		if (!ids(query).length && !query.eventIds?.length)
			return json(
				{ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" },
				400,
			);
		for (const event of selected(all(), query))
			if (!event.seenBy.includes(currentUser().id))
				event.seenBy.push(currentUser().id);
		await saveEvents();
		return new Response(null, { status: 204 });
	}
	if (path === "/registry/v0/monitors/update-timeseries-job-events") {
		const rid = String(query.monitorRid ?? "");
		const entry = monitorReadable(rid) ? monitors.get(rid) : undefined;
		if (!entry)
			return json(
				{ errorCode: "NOT_FOUND", errorName: "Default:NotFound" },
				404,
			);
		const monitor = entry.versions.findLast(
			(version) =>
				query.branchRid == null ||
				version.metadata.branchRid === query.branchRid,
		);
		if (!monitor)
			return json(
				{ errorCode: "NOT_FOUND", errorName: "Default:NotFound" },
				404,
			);
		const updates = query.events ?? query.monitorEvents;
		if (
			!Array.isArray(updates) ||
			!updates.length ||
			updates.some(
				(update) =>
					!update ||
					typeof update !== "object" ||
					(update.timestamp && !Number.isFinite(Date.parse(update.timestamp))),
			)
		)
			return json(
				{ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" },
				400,
			);
		const events = monitorEvents.get(rid) ?? [];
		for (const update of updates) {
			const eventId = String(
				update.eventId ??
					`ri.object-sentinel.main.monitor-event.${crypto.randomUUID()}`,
			);
			const existing = events.find((event) => event.eventId === eventId);
			const now = new Date().toISOString();
			const event = {
				userId: existing?.userId ?? update.userId,
				eventId,
				id: eventId,
				monitorRid: rid,
				monitorVersion: monitor.metadata.version,
				branchRid: query.branchRid ?? monitor.metadata.branchRid,
				status: update.status ?? existing?.status ?? "SUCCESS",
				triggerType:
					update.triggerType ?? existing?.triggerType ?? "timeseries",
				timestamp: update.timestamp ?? existing?.timestamp ?? now,
				createdAt: existing?.createdAt ?? now,
				startedAt: update.startedAt ?? existing?.startedAt ?? now,
				completedAt: update.completedAt ?? existing?.completedAt ?? now,
				result: update.result ?? existing?.result ?? {},
				affectedObjects:
					update.affectedObjects ?? existing?.affectedObjects ?? [],
				effects: update.effects ?? existing?.effects ?? [],
				seenBy: existing?.seenBy ?? [],
			} satisfies MonitorEvent;
			if (existing) events[events.indexOf(existing)] = event;
			else events.push(event);
		}
		monitorEvents.set(rid, events);
		await saveEvents();
		return new Response(null, { status: 204 });
	}
	return undefined;
};
export default {
	name: "monitor-events",
	prefix: "/ai-fde/api/registry/v0",
	handle: handleMonitorEvents,
} satisfies Service;
