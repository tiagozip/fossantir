import { expect, test } from "bun:test";
import { kvGet } from "../db";
import type { Ctx, Service } from "../router";
import events from "../services/monitor-events";
import sentinel, {
	monitorEvents,
	monitors,
	saveEvents,
} from "../services/object-sentinel";

const call = async (
	service: Service,
	method: string,
	path: string,
	payload: unknown = {},
) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({
		path: url.pathname,
		url,
		method,
		req: new Request(url, {
			method,
			...(method === "GET" ? {} : { body: JSON.stringify(payload) }),
		}),
		body: async () => payload,
	} satisfies Ctx);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	const text = await response.text();
	return { status: response.status, data: text ? JSON.parse(text) : null };
};

test("monitor event history filters, paginates, computes latest per object and persists updates", async () => {
	const created = await call(
		sentinel,
		"POST",
		"/object-sentinel/api/registry/v0/monitors",
		{
			name: "timeseries history",
			metadata: { branchRid: "test" },
			publishOnCreate: true,
		},
	);
	const rid = created.data.locator.rid;
	const first = `${rid}.first`;
	const second = `${rid}.second`;
	const other = `${rid}.other`;
	try {
		const result = await call(
			events,
			"POST",
			"/ai-fde/api/registry/v0/monitors/update-timeseries-job-events",
			{
				monitorRid: rid,
				branchRid: "test",
				events: [
					{
						eventId: first,
						timestamp: "2026-01-01T00:00:00Z",
						triggerType: "timeseries",
						affectedObjects: [{ objectRid: "obj-a" }, { objectRid: "obj-b" }],
					},
					{
						eventId: second,
						timestamp: "2026-01-01T00:01:00Z",
						triggerType: "timeseries",
						status: "FAILED",
						affectedObjects: [{ objectRid: "obj-a" }],
					},
					{
						eventId: other,
						timestamp: "2026-01-01T00:02:00Z",
						triggerType: "recovered",
						affectedObjects: [{ objectRid: "obj-c" }],
					},
				],
			},
		);
		expect(result.status).toBe(204);
		const stored = await kvGet<{ entries: [string, any][] }>(
			"object-sentinel",
			"events",
		);
		expect(
			new Map(stored?.entries)
				.get(rid)
				.find((event: any) => event.eventId === second).status,
		).toBe("FAILED");
		const all = await call(
			events,
			"GET",
			"/ai-fde/api/registry/v0/monitors-getEvents?branchRid=test&excludedFields=effects",
		);
		expect(
			all.data.events.filter((event: any) => event.monitorRid === rid),
		).toHaveLength(4);
		expect(all.data.events[0].effects).toBeUndefined();
		const page = await call(
			events,
			"PUT",
			`/ai-fde/api/registry/v0/monitors/${rid}/combined-events`,
			{ type: "start", start: { branchRid: "test", pageSize: 2 } },
		);
		expect(page.data.events).toHaveLength(2);
		expect(page.data.nextPageToken).toBe("2");
		const continued = await call(
			events,
			"PUT",
			`/ai-fde/api/registry/v0/monitors/${rid}/combined-events`,
			{ pageToken: page.data.nextPageToken, pageSize: 2 },
		);
		expect(continued.data.events.map((event: any) => event.eventId)).toEqual([
			second,
			other,
		]);
		expect(
			(
				await call(
					events,
					"GET",
					`/ai-fde/api/registry/v0/monitors/${rid}/events?branchRid=missing`,
				)
			).data.events,
		).toEqual([]);
		expect(
			(
				await call(
					events,
					"GET",
					`/ai-fde/api/registry/v0/monitors/${rid}/events?branchRid=test`,
				)
			).data.events,
		).toHaveLength(4);
		expect(
			(
				await call(
					events,
					"GET",
					`/ai-fde/api/registry/v0/monitors/${rid}/events/${second}`,
				)
			).data.event.status,
		).toBe("FAILED");
		expect(
			(
				await call(
					events,
					"GET",
					`/ai-fde/api/registry/v0/monitors/${rid}/globally-scoped-events?pageSize=1`,
				)
			).data.events,
		).toHaveLength(1);
		expect(
			(
				await call(
					events,
					"PUT",
					`/ai-fde/api/registry/v0/monitors/${rid}/globally-scoped-events`,
					{ eventType: "recovered" },
				)
			).data.events[0].eventId,
		).toBe(other);
		expect(
			(
				await call(
					events,
					"GET",
					`/ai-fde/api/registry/v0/monitors/${rid}/metadata-events`,
				)
			).data.events.map((event: any) => event.triggerType),
		).toEqual(["create"]);
		expect(
			(
				await call(
					events,
					"POST",
					"/ai-fde/api/registry/v0/monitors/bulk-events",
					{ monitorRids: [rid], eventIds: [second] },
				)
			).data.events.map((event: any) => event.eventId),
		).toEqual([second]);
		const latest = await call(
			events,
			"POST",
			"/ai-fde/api/registry/v0/monitors/latest-event-per-object",
			{ monitorRid: rid },
		);
		expect(latest.data.latestEventPerObject["obj-a"].eventId).toBe(second);
		expect(latest.data.latestEventPerObject["obj-b"].eventId).toBe(first);
		const latestV2 = await call(
			events,
			"POST",
			"/ai-fde/api/registry/v0/monitors/latest-event-per-object-v2",
			{ monitorRid: rid, objectRids: ["obj-b"] },
		);
		expect(latestV2.data.events.map((event: any) => event.eventId)).toEqual([
			first,
		]);
		expect(
			(
				await call(
					events,
					"POST",
					"/ai-fde/api/registry/v0/monitors/latest-event-of-type",
					{ monitorRid: rid, eventType: "timeseries" },
				)
			).data.events[0].eventId,
		).toBe(second);
		expect(
			(
				await call(
					events,
					"POST",
					"/ai-fde/api/registry/v0/monitors/event-summaries",
					{ monitorRids: [rid] },
				)
			).data.summaries[0].eventCount,
		).toBe(4);
		expect(
			(
				await call(
					events,
					"POST",
					"/ai-fde/api/registry/v0/monitors/seen-events",
					{ monitorRid: rid, eventIds: [second] },
				)
			).status,
		).toBe(204);
		expect(
			(
				await call(
					events,
					"POST",
					"/ai-fde/api/registry/v0/monitors/event-summaries",
					{ monitorRid: rid },
				)
			).data.summaries[0].unseenCount,
		).toBe(3);
		expect(
			(
				await call(
					events,
					"POST",
					"/ai-fde/api/registry/v0/monitors/seen-events",
					{ monitorRid: rid, eventIds: [second] },
				)
			).status,
		).toBe(204);
		expect(
			monitorEvents.get(rid)?.find((event) => event.eventId === second)?.seenBy,
		).toHaveLength(1);
		expect(
			(
				await call(
					events,
					"GET",
					`/ai-fde/api/registry/v0/reset-event-set-view/${rid}?branchRid=test`,
				)
			).status,
		).toBe(204);
		const refreshed = await call(
			events,
			"PUT",
			`/ai-fde/api/registry/v0/monitors/${rid}/combined-events`,
			{ branchRid: "test" },
		);
		expect(refreshed.data.eventSetRid).not.toBe(page.data.eventSetRid);
		expect(refreshed.data.events).toHaveLength(4);
	} finally {
		monitors.delete(rid);
		monitorEvents.delete(rid);
		await saveEvents();
	}
});
