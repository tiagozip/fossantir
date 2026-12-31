import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";
import { monitorEvents, monitors } from "../services/object-sentinel";

beforeAll(loadServices);

const call = async (path: string, payload: Record<string, unknown> = {}) => {
	const url = new URL(`http://localhost/object-sentinel/api${path}`);
	const req = new Request(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(payload),
	});
	const result = await dispatch(req, url, url.pathname);
	if (!result) throw new Error(`unhandled ${path}`);
	const text = await result.text();
	return { status: result.status, value: text ? JSON.parse(text) : null };
};

test("monitor executor executes batches, summarizes them, cancels and retries persisted events", async () => {
	const rid = `ri.object-sentinel.main.monitor.${crypto.randomUUID()}`;
	monitors.set(rid, {
		versions: [
			{
				name: "batch",
				logic: { type: "event", event: {} },
				metadata: { rid, version: 1 },
			},
		],
		mutedBy: new Set(),
	});
	try {
		const validation = await call("/executor/v0/monitors/validateRun", {
			requestToValidate: { monitorRid: rid, batchSize: 5 },
		});
		expect(validation.status).toBe(200);
		expect(validation.value.errors).toEqual({});
		expect(
			(
				await call("/executor/v0/monitors/validateRun", {
					requestToValidate: { monitorRid: rid, batchSize: 0 },
				})
			).value.errors.batchSize,
		).toBeDefined();
		const batch = await call("/executor/v0/monitors/batchExecute", {
			monitorRid: rid,
		});
		expect(batch.status).toBe(200);
		const eventId = batch.value.eventId;
		expect(monitorEvents.get(rid)?.some((e) => e.eventId === eventId)).toBe(
			true,
		);
		expect(
			(
				await call("/executor/v0/monitors/batchExecuteStatusByEventId", {
					eventId,
				})
			).value.monitorRid,
		).toBe(rid);
		expect(
			(await call("/executor/v0/monitors/batchExecutionEvents", { eventId }))
				.value.events[0].eventId,
		).toBe(eventId);
		expect(
			(
				await call("/executor/v0/monitors/batchExecuteSummary", {
					eventIds: [eventId],
				})
			).value.summaries[0].eventId,
		).toBe(eventId);
		const summary = await call("/executor/v0/monitors/executionEffectSummary", {
			monitorEventId: eventId,
		});
		expect(summary.status).toBe(200);
		expect(summary.value.summary.eventId).toBe(eventId);
		const stored = monitorEvents.get(rid)?.find((event) => event.eventId === eventId);
		if (!stored) throw new Error("batch event missing");
		stored.status = "FAILED";
		expect((await call("/executor/v0/monitors/batchExecuteStatus", { eventId })).value.status).toBe("FAILED");
		stored.status = "SUCCESS";
		expect((await call("/executor/v0/monitors/batchExecuteStatus", { eventId })).value.status).toBe("COMPLETED");
		expect(
			(
				await call("/executor/v0/monitors/cancelBatchExecution", {
					executionId: eventId,
					monitorRid: "wrong",
				})
			).status,
		).toBe(404);
		expect(
			(
				await call("/executor/v0/monitors/cancelBatchExecution", {
					executionId: eventId,
				})
			).status,
		).toBe(204);
		expect(
			(
				await call("/executor/v0/monitors/batchExecuteStatusByEventId", {
					eventId,
				})
			).value.status,
		).toBe("CANCELLED");
		expect(
			(
				await call("/executor/v0/monitors/cancelExecution", {
					executionId: eventId,
				})
			).status,
		).toBe(204);
		const retryValidation = await call("/executor/v0/monitors/validateRunRetry", {
			requestToValidate: { monitorRid: rid, eventIds: [eventId] },
		});
		expect(retryValidation.status).toBe(200);
		expect(retryValidation.value.errors).toEqual({});
		const retried = await call("/executor/v0/monitors/retryEvents", {
			monitorRid: rid,
			eventIds: [eventId],
		});
		expect(retried.status).toBe(200);
		expect(
			monitorEvents
				.get(rid)
				?.some(
					(e) =>
						e.eventId === retried.value.retryEventId &&
						e.triggerType === "retry",
				),
		).toBe(true);
	} finally {
		monitors.delete(rid);
		monitorEvents.delete(rid);
	}
});

test("executor summarizes per execution and retries selected objects with real effects", async () => {
	const created = await call("/registry/v0/monitors", {
		name: "retry notifications",
		metadata: {
			branchRid: "test",
			scopedTokenEffects: {
				sideEffects: {
					triggerEffects: {
						notify: { type: "notification", notification: {} },
					},
				},
			},
		},
		publishOnCreate: true,
	});
	const rid = created.value.locator.rid;
	const source = monitorEvents.get(rid)?.[0];
	if (!source) throw new Error("created monitor has no initial event");
	source.affectedObjects = [
		{ objectRid: "obj-a", objectTypeRid: "type-A", changeType: "PRESENT" },
	];
	source.effects = [
		{
			effectId: "notify",
			effectType: "notification",
			subscriber: null,
			status: "FAILED",
			startedAt: source.startedAt,
			completedAt: source.completedAt,
			executions: [
				{ input: { x: 1 }, output: "ok" },
				{ input: { x: 2 }, error: "failed" },
			],
		},
	];
	const summary = await call("/executor/v0/monitors/executionEffectSummary", {
		monitorRid: rid,
		monitorEventId: source.eventId,
		branchRid: "test",
	});
	expect(summary.status).toBe(200);
	expect(summary.value.summary.effectSummaries.notify).toEqual({
		SUCCEEDED: { count: 1 },
		FAILED: { count: 1 },
	});
	expect(
		(
			await call("/executor/v0/monitors/executionEffectSummary", {
				monitorRid: rid,
				monitorEventId: source.eventId,
				branchRid: "other",
			})
		).status,
	).toBe(404);
	expect(
		(
			await call("/executor/v0/monitors/validateRun", {
				requestToValidate: { monitorRid: "missing", batchSize: 1 },
			})
		).value.errors.monitorRid,
	).toBeDefined();
	expect(
		(
			await call("/executor/v0/monitors/validateRun", {
				requestToValidate: { monitorRid: rid, batchSize: 1.5 },
			})
		).value.errors.batchSize,
	).toBeDefined();
	expect(
		(
			await call("/executor/v0/monitors/validateRunRetry", {
				requestToValidate: {
					monitorRid: rid,
					branchRid: "other",
					eventIds: [source.eventId],
				},
			})
		).value.errors.eventIds,
	).toBeDefined();
	const validated = await call("/executor/v0/monitors/validateRunRetry", {
		requestToValidate: {
			monitorRid: rid,
			branchRid: "test",
			monitorEventIds: [source.eventId],
		},
	});
	expect(validated.status).toBe(200);
	expect(validated.value.errors).toEqual({});
	const retried = await call("/executor/v0/monitors/retryEvents", {
		validatedValue: validated.value.validatedValue,
	});
	expect(retried.status).toBe(200);
	const stored = await kvGet<{
		entries: [
			string,
			{
				eventId: string;
				retryOf: string[];
				affectedObjects: unknown[];
				effects: { status: string }[];
			}[],
		][];
	}>("object-sentinel", "events");
	const event = new Map(stored?.entries)
		.get(rid)
		?.find((value) => value.eventId === retried.value.eventId);
	expect(event?.retryOf).toEqual([source.eventId]);
	expect(retried.value.eventId).not.toBe(source.eventId);
	expect(event?.affectedObjects).toMatchObject([{ objectRid: "obj-a" }]);
	expect(event?.effects[0].status).toBe("SUCCEEDED");
	expect(
		(
			await call("/executor/v0/monitors/retryEvents", {
				monitorRid: rid,
				eventIds: [],
			})
		).status,
	).toBe(404);
});
