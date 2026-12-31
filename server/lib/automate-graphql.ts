import { monitorEvents, monitors } from "../services/object-sentinel";
import type { EffectRun } from "./monitor-effects";
import { me } from "./store";

type Event = NonNullable<ReturnType<typeof monitorEvents.get>>[number];
type Args = Record<string, unknown>;

const pageSize = 50;
const objectPrefix = "ri.phonograph2-objects.main.object.";

const cid = (s: string) => Buffer.from(`fossantir:${s}`).toString("base64");

const effectTypes: Record<string, string> = {
	action: "ACTION",
	function: "FUNCTION",
	logic: "FOUNDRY_LOGIC",
	notification: "NOTIFICATION",
	agent: "AGENT",
};

const latestOf = (rid: string) => monitors.get(rid)?.versions.at(-1);

const objectRidsIn = (value: unknown): string[] => {
	if (typeof value === "string")
		return value.startsWith(objectPrefix) ? [value] : [];
	if (Array.isArray(value)) return value.flatMap(objectRidsIn);
	if (value && typeof value === "object")
		return Object.values(value).flatMap(objectRidsIn);
	return [];
};

const affectedRids = (event: Event) => [
	...new Set(
		event.affectedObjects.flatMap((item) => {
			const rid = (item as { objectRid?: unknown }).objectRid;
			return typeof rid === "string" ? [rid] : [];
		}),
	),
];

const failedRids = (event: Event) => [
	...new Set(
		(event.effects ?? []).flatMap((run) =>
			run.executions
				.filter((execution) => execution.error)
				.flatMap((execution) => objectRidsIn(execution.input)),
		),
	),
];

const effectResult = (run: EffectRun, error?: string) => {
	if (run.status === "SKIPPED")
		return { __typename: "ObjectSetMonitorEffectResult_Skipped" };
	if (error)
		return {
			__typename: "ObjectSetMonitorEffectResult_Failure",
			failureLog: {
				__typename: "ObjectSetMonitorFailureLog",
				safeMessage: error,
				unsafeMessage: error,
			},
		};
	return { __typename: "ObjectSetMonitorEffectResult_Success" };
};

const effectLogs = (run: EffectRun) =>
	(run.executions.length
		? run.executions
		: [{ input: {}, error: run.error }]
	).map((execution) => ({
		__typename: "ObjectSetMonitorEffectLog",
		triggeredByObjectRids: objectRidsIn(execution.input),
		numRetries: 0,
		previousRetries: [],
		result: effectResult(run, execution.error),
	}));

const triggeredEffect = (event: Event, run: EffectRun) => {
	const id = `ObjectSetMonitorTriggeredEffectV2:${event.eventId}:${run.effectId}`;
	return {
		__typename: "ObjectSetMonitorTriggeredEffectV2",
		_id: cid(id),
		effectId: run.effectId,
		effectType: effectTypes[run.effectType] ?? run.effectType.toUpperCase(),
		anyEffectFailed: run.status === "FAILED",
		triggeredBatches: [
			{
				__typename: "ObjectSetMonitorTriggeredEffectBatch",
				_id: cid(`${id}:batch`),
				effectLogs: effectLogs(run),
			},
		],
		legacyEffectLogs: [],
	};
};

const monitorRef = (rid: string) => {
	const monitor = latestOf(rid);
	return {
		__typename: "ObjectSetMonitorBranchMonitor",
		_id: cid(`ObjectSetMonitorBranchMonitor:${rid}`),
		rid,
		metadata: {
			__typename: "ResourceMetadata",
			rid,
			name: monitor?.name ?? rid,
			trashedStatus: "NOT_TRASHED",
			_id: cid(`ResourceMetadata:${rid}`),
		},
	};
};

const globalBranch = (rid: string) => ({
	__typename: "GlobalBranch",
	_id: cid(`GlobalBranch:${rid}`),
	rid,
});

const branchRidOf = (rid: string) => {
	const value = latestOf(rid)?.metadata.branchRid;
	return typeof value === "string" ? value : `ri.branch..branch.${rid}-main`;
};

const logicUpdates = new Set(["create", "publish"]);

const typenameOf = (event: Event) => {
	if (logicUpdates.has(event.triggerType))
		return "ObjectSetMonitorHistoryEvent_MonitorLogicUpdated";
	if (event.triggerType === "recovered")
		return "ObjectSetMonitorHistoryEvent_MonitorRecovered";
	return "ObjectSetMonitorHistoryEvent_MonitorTriggered";
};

const principal = (id: unknown) => ({
	__typename: "User",
	_id: cid(`User:${id}`),
	id: typeof id === "string" ? id : me.id,
});

export const historyEvent = (event: Event) => {
	const rid = event.monitorRid;
	const runs = event.effects ?? [];
	const runtimeError =
		event.status === "FAILED" && !runs.length
			? {
					__typename: "ObjectSetMonitorFailureLog",
					safeMessage: "the automation failed to evaluate",
					unsafeMessage: "the automation failed to evaluate",
				}
			: null;
	return {
		__typename: typenameOf(event),
		_id: cid(`ObjectSetMonitorHistoryEvent:${event.eventId}`),
		id: event.eventId,
		triggerTime: event.timestamp,
		triggerReason: event.triggerType,
		scenarioRid: null,
		isScoped: false,
		triggeredByObjectRids: affectedRids(event),
		monitorBranch: {
			__typename: "ObjectSetMonitorBranch",
			_id: cid(`ObjectSetMonitorBranch:${rid}`),
			monitor: monitorRef(rid),
			globalBranch: globalBranch(branchRidOf(rid)),
		},
		monitorVersion: {
			__typename: "ObjectSetMonitorVersion",
			_id: cid(`ObjectSetMonitorVersion:${rid}:${event.monitorVersion}`),
			version: event.monitorVersion,
			monitorLogicV3: null,
			mergedEffects: [],
		},
		triggeredEffectsV2: runs.map((run) => triggeredEffect(event, run)),
		numIgnoredObjects: 0,
		triggerUsers: [],
		runtimeError,
		userWhoUpdatedMonitorLogic: principal(latestOf(rid)?.metadata.createdBy),
	};
};

const eventsOf = (rid: string) => [...(monitorEvents.get(rid) ?? [])];

const isComplete = (event: Event) => event.status !== "RUNNING";

const filterNames = (event: Event) => {
	const names = new Set<string>();
	if (logicUpdates.has(event.triggerType)) return new Set(["CONDITION_EDITED"]);
	if (event.triggerType === "recovered") return new Set(["RECOVERED"]);
	if (event.triggerType === "manual" || event.triggerType === "batch")
		names.add("MANUAL_EXECUTION");
	else names.add("TRIGGERED");
	if ((event.effects ?? []).some((run) => run.status === "FAILED"))
		names.add("EFFECT_FAILED");
	if (event.status === "FAILED" && !(event.effects ?? []).length)
		names.add("EVALUATION_FAILED");
	if (event.triggerType === "recovered") names.add("RECOVERED");
	return names;
};

const pageOf = <T>(values: T[], token: unknown, size = pageSize) => {
	const offset = Math.max(0, Number(token) || 0);
	return {
		values: values.slice(offset, offset + size),
		nextPageToken: offset + size < values.length ? String(offset + size) : null,
	};
};

const combinedEvents = (rid: string) => (args: Args) => {
	const filters = Array.isArray(args.filters)
		? (args.filters as string[])
		: [];
	const endTime =
		typeof args.endTime === "string" ? Date.parse(args.endTime) : Number.NaN;
	const events = eventsOf(rid)
		.filter(
			(event) =>
				Number.isNaN(endTime) || Date.parse(event.timestamp) <= endTime,
		)
		.filter(
			(event) =>
				!filters.length ||
				[...filterNames(event)].some((name) => filters.includes(name)),
		)
		.reverse();
	const page = pageOf(events, args.pageToken);
	return {
		__typename: "ObjectSetMonitorCombinedHistoryEventPage",
		nextPageToken: page.nextPageToken,
		values: page.values.map((event) => ({
			__typename: "ObjectSetMonitorCombinedHistoryEvent_ProjectScoped",
			event: historyEvent(event),
		})),
	};
};

const latestEvents = (rid: string) => {
	const events = eventsOf(rid).filter(
		(event) => event.result?.type === "triggered",
	);
	const complete = events.findLast(isComplete);
	const running = events.findLast((event) => !isComplete(event));
	return {
		__typename: "ObjectSetMonitorLatestEvents",
		completeTriggered: complete ? historyEvent(complete) : null,
		inProgressTriggered: running ? historyEvent(running) : null,
	};
};

const monitorBranch = (rid: string) => ({
	__typename: "ObjectSetMonitorBranch",
	_id: cid(`ObjectSetMonitorBranch:${rid}`),
	monitor: monitorRef(rid),
	globalBranch: globalBranch(branchRidOf(rid)),
	latestEvents: latestEvents(rid),
	event: (args: Args) => {
		const event = eventsOf(rid).find(
			(item) => item.eventId === args.id || item.id === args.id,
		);
		return event ? historyEvent(event) : null;
	},
	combinedEvents: combinedEvents(rid),
	scenarioTarget: null,
	scopedEffectEvents: {
		__typename: "ObjectSetMonitorHistoryEventPage",
		values: [],
		nextPageToken: null,
	},
});

export const objectSetMonitorEntity = (rid: string) => {
	if (!monitors.has(rid)) return undefined;
	const branch = monitorBranch(rid);
	return {
		__typename: "ObjectSetMonitor",
		_id: cid(`ObjectSetMonitor:${rid}`),
		rid,
		defaultBranchV2: branch,
		defaultBranch: branch,
		branch: () => branch,
	};
};

export const monitorResourceMetadata = (rid: string) => {
	const resource = objectSetMonitorEntity(rid);
	if (!resource) return undefined;
	return {
		__typename: "ResourceMetadata",
		_id: cid(`ResourceMetadata:${rid}`),
		rid,
		name: latestOf(rid)?.name ?? rid,
		trashedStatus: "NOT_TRASHED",
		path: `/${latestOf(rid)?.name ?? rid}`,
		description: null,
		urlVariables: [],
		ancestors: [],
		modified: { time: latestOf(rid)?.metadata.createdAt ?? null, user: null },
		created: { time: latestOf(rid)?.metadata.createdAt ?? null, user: null },
		createdBy: latestOf(rid)?.metadata.createdBy ?? me.id,
		resource,
	};
};

export const objectSetMonitorLatestEvents = (args: Args) => {
	const rids = Array.isArray(args.monitorRids)
		? (args.monitorRids as unknown[]).filter(
				(rid): rid is string => typeof rid === "string",
			)
		: [];
	const filters = (args.eventFilters ?? {}) as Args;
	const start =
		typeof filters.startTime === "string"
			? Date.parse(filters.startTime)
			: Number.NaN;
	const end =
		typeof filters.endTime === "string"
			? Date.parse(filters.endTime)
			: Number.NaN;
	const values = rids
		.flatMap(eventsOf)
		.filter((event) => event.result?.type === "triggered")
		.filter((event) => {
			const at = Date.parse(event.timestamp);
			return (
				(Number.isNaN(start) || at >= start) && (Number.isNaN(end) || at <= end)
			);
		})
		.sort((a, b) => b.timestamp.localeCompare(a.timestamp))
		.map((event) => ({
			__typename: "ObjectSetMonitorHistoryEventForObjects",
			objectRids: affectedRids(event),
			failedObjectRids: failedRids(event),
			monitorEvent: historyEvent(event),
		}))
		.filter((item) => item.objectRids.length);
	const page = pageOf(values, args.pageToken, 200);
	return {
		__typename: "ObjectSetMonitorHistoryEventForObjectsPage",
		...page,
	};
};
