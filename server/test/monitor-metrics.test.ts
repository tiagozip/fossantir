import { expect, test } from "bun:test";
import type { Ctx, Service } from "../router";
import metrics from "../services/monitor-metrics";
import events from "../services/monitor-events";
import sentinel from "../services/object-sentinel";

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

test("monitor metrics derive dependency, history, buckets and traces from monitor execution state", async () => {
	const created = await call(
		sentinel,
		"POST",
		"/object-sentinel/api/registry/v0/monitors",
		{
			name: "upstream",
			logic: {
				type: "event",
				event: {
					eventType: {
						type: "objectSetEvent",
						objectSetEvent: { objectTypeRid: "type-A" },
					},
				},
			},
			metadata: { branchRid: "test" },
			publishOnCreate: true,
		},
	);
	const upstream = created.data.locator.rid;
	const dependent = await call(
		sentinel,
		"POST",
		"/object-sentinel/api/registry/v0/monitors",
		{
			name: "dependent",
			logic: {
				type: "automationDependency",
				automationDependency: {
					automationDependencyCondition: { monitorRid: upstream },
				},
			},
			metadata: { branchRid: "test" },
			publishOnCreate: true,
		},
	);
	const downstream = dependent.data.locator.rid;
	const eventId = `${upstream}.metrics`;
	await call(
		events,
		"POST",
		"/ai-fde/api/registry/v0/monitors/update-timeseries-job-events",
		{
			monitorRid: upstream,
			branchRid: "test",
			events: [
				{
					eventId,
					timestamp: "2026-01-01T01:02:03Z",
					status: "FAILED",
					effects: [
						{
							effectId: "work",
							effectType: "function",
							status: "FAILED",
							startedAt: "2026-01-01T01:02:03Z",
							completedAt: "2026-01-01T01:02:04Z",
							executions: [{ input: { x: 3 }, error: "oops" }],
						},
					],
				},
			],
		},
	);
	const running = await call(
		metrics,
		"POST",
		"/ai-fde/api/monitorMetrics/runningMonitors",
		{ objectTypeRid: "type-A" },
	);
	expect(
		running.data.monitors.map(
			(value: { monitorRid: string }) => value.monitorRid,
		),
	).toContain(upstream);
	expect(
		running.data.monitors.map(
			(value: { monitorRid: string }) => value.monitorRid,
		),
	).not.toContain(downstream);
	expect(
		(
			await call(
				metrics,
				"POST",
				"/ai-fde/api/monitorMetrics/runningMonitors",
				{ objectTypeRid: "type-B" },
			)
		).data.monitors,
	).toEqual([]);
	const information = await call(
		metrics,
		"GET",
		`/ai-fde/api/monitorMetrics/evaluationInformation/${upstream}?branchRid=test`,
	);
	expect(information.data.totalEvaluations).toBe(2);
	expect(information.data.lastEvaluation.eventId).toBe(eventId);
	expect(
		(
			await call(
				metrics,
				"GET",
				`/ai-fde/api/monitorMetrics/evaluationInformation/${upstream}?branchRid=other`,
			)
		).status,
	).toBe(404);
	for (const path of [
		"/ai-fde/api/monitorMetrics/dependentAutomations",
		"/ai-fde/api/monitorMetrics/downstreamAutomationEventTriggers",
	]) {
		const result = await call(metrics, "POST", path, { monitorRid: upstream });
		expect(
			result.data.values.some(
				(edge: { downstreamRid: string }) => edge.downstreamRid === downstream,
			),
		).toBe(true);
	}
	const upstreamEdges = await call(
		metrics,
		"POST",
		"/ai-fde/api/monitorMetrics/upstreamAutomationEventTriggers",
		{ monitorRid: downstream },
	);
	expect(upstreamEdges.data.values[0].upstreamRid).toBe(upstream);
	expect(
		(
			await call(
				metrics,
				"POST",
				"/ai-fde/api/monitorMetrics/upstreamAutomationEventTriggers",
				{ monitorRid: upstream },
			)
		).data.values,
	).toEqual([]);
	const buckets = await call(
		metrics,
		"POST",
		"/ai-fde/api/monitorMetrics/telemetry/bucketed",
		{
			monitorRid: upstream,
			startTime: "2026-01-01T00:00:00Z",
			endTime: "2026-01-02T00:00:00Z",
			bucketSizeMs: 60000,
		},
	);
	expect(buckets.data.buckets).toEqual([
		{ startTime: "2026-01-01T01:02:00.000Z", count: 1, failures: 1 },
	]);
	expect(
		(
			await call(
				metrics,
				"POST",
				"/ai-fde/api/monitorMetrics/telemetry/bucketed",
				{
					monitorRid: downstream,
					startTime: "2026-01-01T00:00:00Z",
					endTime: "2026-01-02T00:00:00Z",
				},
			)
		).data.buckets,
	).toEqual([]);
	expect(
		(
			await call(
				metrics,
				"GET",
				`/ai-fde/api/monitorMetrics/telemetrySession/${upstream}`,
			)
		).data.telemetrySession.lastEventId,
	).toBe(eventId);
	const trace = await call(
		metrics,
		"POST",
		"/ai-fde/api/monitorMetrics/traceData",
		{ monitorRid: upstream, eventId },
	);
	expect(trace.data.traceData.work[0].traceMetadata).toMatchObject({
		input: { x: 3 },
		error: "oops",
		status: "FAILED",
	});
	expect(
		(
			await call(metrics, "POST", "/ai-fde/api/monitorMetrics/traceData", {
				monitorRid: downstream,
				eventId,
			})
		).status,
	).toBe(404);
});
