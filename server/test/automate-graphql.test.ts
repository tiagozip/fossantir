import { expect, test } from "bun:test";
import type { Ctx } from "../router";
import gateway from "../services/graphql-gateway";
import sentinel, { monitorEvents } from "../services/object-sentinel";

const objectRid = (pk: string) =>
	`ri.phonograph2-objects.main.object.automate_items.${pk}`;

const post = async (
	service: typeof sentinel | typeof gateway,
	path: string,
	payload: unknown,
) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => payload,
	} satisfies Ctx);
	if (!response) throw new Error(`no response for ${path}`);
	return response;
};

const graphql = async (query: string, variables: Record<string, unknown>) => {
	const response = await post(gateway, "/graphql-gateway/api/bulk", {
		operations: { q: query },
		requests: [{ hash: "q", variables }],
	});
	const line = (await response.text()).trim().split("\n\n")[0];
	return JSON.parse(line.slice(5)).data;
};

const setup = (async () => {
	const created = await post(
		sentinel,
		"/object-sentinel/api/registry/v0/monitors",
		{ name: "automate graphql", logic: {}, metadata: {} },
	);
	const rid = (await created.json()).locator.rid as string;
	const base = {
		monitorRid: rid,
		monitorVersion: 1,
		seenBy: [],
		branchRid: undefined,
	};
	const at = (minutes: number) =>
		new Date(Date.now() - minutes * 60_000).toISOString();
	const event = (
		id: string,
		minutes: number,
		pks: string[],
		effects: unknown[],
		status = "SUCCESS",
		triggerType = "live",
	) => ({
		...base,
		eventId: id,
		id,
		status,
		triggerType,
		createdAt: at(minutes),
		timestamp: at(minutes),
		startedAt: at(minutes),
		completedAt: at(minutes),
		result: { type: "triggered", triggered: { numAffectedObjects: pks.length } },
		affectedObjects: pks.map((pk) => ({ objectRid: objectRid(pk) })),
		effects,
	});
	const ok = {
		effectId: "notify",
		effectType: "notification",
		subscriber: null,
		status: "SUCCEEDED",
		startedAt: at(30),
		completedAt: at(30),
		executions: [{ input: {}, output: null }],
	};
	const failed = {
		effectId: "assign",
		effectType: "action",
		subscriber: null,
		status: "FAILED",
		startedAt: at(5),
		completedAt: at(5),
		executions: [
			{ input: { objectRid: objectRid("b") }, error: "owner is required" },
			{ input: { objectRid: objectRid("c") }, output: {} },
		],
	};
	monitorEvents.set(rid, [
		event("ev-create", 60 * 24 * 4, [], [], "SUCCESS", "create"),
		event("ev-old", 60 * 24 * 3, ["a"], []),
		event("ev-1", 30, ["a"], [ok]),
		event("ev-2", 5, ["b", "c"], [failed], "FAILED"),
		event("ev-manual", 2, ["a"], [], "SUCCESS", "manual"),
	] as never);
	return rid;
})();

test("objectSetMonitorLatestEvents lists triggered events per object in the window", async () => {
	const rid = await setup;
	const data = await graphql(
		"query GetLatestAutomationEventsForObjects($automationRids: [RID!]!, $filters: ObjectSetMonitorLatestEventFilters!, $pageToken: String) { objectSetMonitorLatestEvents(monitorRids: $automationRids, eventFilters: $filters, pageToken: $pageToken) { values { objectRids failedObjectRids monitorEvent { id triggerTime monitorBranch { monitor { rid } } } } nextPageToken } }",
		{
			automationRids: [rid],
			filters: {
				startTime: new Date(Date.now() - 86_400_000).toISOString(),
				endTime: new Date().toISOString(),
			},
		},
	);
	const page = data.objectSetMonitorLatestEvents;
	expect(page.nextPageToken).toBeNull();
	expect(
		page.values.map((v: { monitorEvent: { id: string } }) => v.monitorEvent.id),
	).toEqual(["ev-manual", "ev-2", "ev-1"]);
	expect(page.values[1].objectRids).toEqual([objectRid("b"), objectRid("c")]);
	expect(page.values[1].failedObjectRids).toEqual([objectRid("b")]);
	expect(page.values[1].monitorEvent.monitorBranch.monitor.rid).toBe(rid);
});

test("AutomationNotificationEventQuery resolves the event through resourceMetadata", async () => {
	const rid = await setup;
	const data = await graphql(
		"query AutomationNotificationEventQuery($monitorRid: RID!, $eventId: String!) { resourceMetadata(rid: $monitorRid) { resource { _id ... on ObjectSetMonitor { defaultBranchV2 { event(id: $eventId) { _id triggerTime ... on ObjectSetMonitorHistoryEvent_MonitorTriggered { triggeredEffectsV2 { effectType anyEffectFailed triggeredBatches { effectLogs { triggeredByObjectRids result { __typename ... on ObjectSetMonitorEffectResult_Failure { failureLog { safeMessage } } } } } } numIgnoredObjects runtimeError { safeMessage } } } } } } } }",
		{ monitorRid: rid, eventId: "ev-2" },
	);
	const event = data.resourceMetadata.resource.defaultBranchV2.event;
	expect(event.triggeredEffectsV2).toHaveLength(1);
	expect(event.triggeredEffectsV2[0].effectType).toBe("ACTION");
	expect(event.triggeredEffectsV2[0].anyEffectFailed).toBe(true);
	const logs = event.triggeredEffectsV2[0].triggeredBatches[0].effectLogs;
	expect(logs[0].triggeredByObjectRids).toEqual([objectRid("b")]);
	expect(logs[0].result.failureLog.safeMessage).toBe("owner is required");
	expect(logs[1].result.__typename).toBe("ObjectSetMonitorEffectResult_Success");
	expect(event.runtimeError).toBeNull();
	const missing = await graphql(
		"query AutomationNotificationEventQuery($monitorRid: RID!, $eventId: String!) { resourceMetadata(rid: $monitorRid) { resource { _id ... on ObjectSetMonitor { defaultBranchV2 { event(id: $eventId) { _id } } } } } }",
		{ monitorRid: rid, eventId: "nope" },
	);
	expect(missing.resourceMetadata.resource.defaultBranchV2.event).toBeNull();
});

test("combinedEvents pages the history newest first and honours filters", async () => {
	const rid = await setup;
	const query =
		"query EventsTableQuery($automationRid: RID!, $filters: [ObjectSetMonitorCombinedHistoryEventFilter!], $pageToken: PageToken) { objectSetMonitor(rid: $automationRid) { branch(globalBranchRid: null) { combinedEvents(filters: $filters, pageToken: $pageToken) { nextPageToken values { __typename ... on ObjectSetMonitorCombinedHistoryEvent_ProjectScoped { event { __typename id triggerTime } } } } latestEvents { completeTriggered { id } } } } }";
	const all = await graphql(query, { automationRid: rid, filters: [] });
	const branch = all.objectSetMonitor.branch;
	expect(
		branch.combinedEvents.values.map((v: { event: { id: string } }) => v.event.id),
	).toEqual(["ev-manual", "ev-2", "ev-1", "ev-old", "ev-create"]);
	expect(branch.combinedEvents.values[4].event.__typename).toBe(
		"ObjectSetMonitorHistoryEvent_MonitorLogicUpdated",
	);
	expect(branch.latestEvents.completeTriggered.id).toBe("ev-manual");
	const errors = await graphql(query, {
		automationRid: rid,
		filters: ["EFFECT_FAILED", "EVALUATION_FAILED"],
	});
	expect(
		errors.objectSetMonitor.branch.combinedEvents.values.map(
			(v: { event: { id: string } }) => v.event.id,
		),
	).toEqual(["ev-2"]);
	const manual = await graphql(query, {
		automationRid: rid,
		filters: ["MANUAL_EXECUTION"],
	});
	expect(manual.objectSetMonitor.branch.combinedEvents.values).toHaveLength(1);
	const edits = await graphql(query, {
		automationRid: rid,
		filters: ["CONDITION_EDITED"],
	});
	expect(
		edits.objectSetMonitor.branch.combinedEvents.values.map(
			(v: { event: { id: string } }) => v.event.id,
		),
	).toEqual(["ev-create"]);
});
