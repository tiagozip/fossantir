import {
	type Affected,
	currentRids,
	evaluate,
	scheduleOfLogic,
	specOfLogic,
} from "../lib/monitor-runtime";
import { nextRunTimes } from "../lib/cron";
import { asCurrent, getUser } from "../lib/accounts";
import {
	type CurrentUser,
	currentUser,
	fallbackUser,
	userContext,
} from "../lib/current-user";
import {
	type EffectRun,
	effectsResultOf,
	hasEffects,
	runEffects,
} from "../lib/monitor-effects";
import { type ObjectEdit, onObjectEdit } from "../lib/object-changes";
import { persistentMap } from "../lib/persistent-state";
import { onStreamAppend, type StreamRecord } from "../lib/streams";
import { me } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

type Monitor = {
	name: string;
	logic: unknown;
	metadata: Record<string, unknown> & { rid: string; version: number };
	modifiedAt?: string;
	modifiedBy?: string;
};
export type MonitorEvent = {
	eventId: string;
	id: string;
	monitorRid: string;
	monitorVersion: number;
	status: string;
	createdAt: string;
	timestamp: string;
	startedAt: string;
	completedAt: string;
	branchRid?: unknown;
	triggerType: string;
	result: Record<string, unknown>;
	affectedObjects: unknown[];
	effects: EffectRun[];
	seenBy: string[];
	userId?: string;
	retryOf?: string[];
	streamRecords?: Pick<StreamRecord, "offset" | "value">[];
};
type Entry = {
	versions: Monitor[];
	published?: number;
	publishedByBranch?: Record<string, number>;
	mutedBy: Set<string>;
};
type StoredEntry = Omit<Entry, "mutedBy"> & { mutedBy: string[] };
const persistedMonitors = await persistentMap<string, StoredEntry>(
	"object-sentinel",
	"monitors",
);
const persistedEvents = await persistentMap<string, MonitorEvent[]>(
	"object-sentinel",
	"events",
);
export const monitors = new Map<string, Entry>(
	[...persistedMonitors.map].map(([rid, entry]) => [
		rid,
		{ ...entry, mutedBy: new Set(entry.mutedBy) },
	]),
);
export const monitorEvents = persistedEvents.map;
const saveMonitors = () => {
	persistedMonitors.map.clear();
	for (const [rid, entry] of monitors) {
		persistedMonitors.map.set(rid, {
			...entry,
			mutedBy: [...entry.mutedBy],
		});
	}
	return persistedMonitors.save();
};
export const saveEvents = persistedEvents.save;
const prefix = "/object-sentinel/api";
const missing = (thing = "Monitor") =>
	json(
		{ errorCode: "NOT_FOUND", errorName: `MonitorRegistry:${thing}NotFound` },
		{ status: 404 },
	);
const page = <T>(values: T[]) => ({
	events: values,
	monitors: values,
	values,
	nextPageToken: null,
});
const latestVersion = (entry: Entry) => entry.versions[entry.versions.length - 1];
const publishedVersion = (entry: Entry) =>
	entry.versions.find((value) => value.metadata.version === entry.published) ??
	latestVersion(entry);
const MAIN_BRANCH = "master";
const branchKey = (branchRid: unknown) => String(branchRid || MAIN_BRANCH);
const branchOf = (monitor: Monitor) => branchKey(monitor.metadata.branchRid);
const latestOn = (entry: Entry, branch: string) =>
	entry.versions.findLast((monitor) => branchOf(monitor) === branch);
const latestFor = (entry: Entry, branch: string) =>
	latestOn(entry, branch) ?? latestOn(entry, MAIN_BRANCH) ?? latestVersion(entry);
const publishedFor = (entry: Entry, branch: string) => {
	const version = entry.publishedByBranch?.[branch] ?? entry.published;
	return entry.versions.find((monitor) => monitor.metadata.version === version);
};
const publishOnBranch = (entry: Entry, branch: string, version: number) => {
	if (branch === MAIN_BRANCH || !latestOn(entry, MAIN_BRANCH)) entry.published = version;
	else entry.publishedByBranch = { ...entry.publishedByBranch, [branch]: version };
};
const editableOn = (entry: Entry, branch: string) => {
	if (branch === MAIN_BRANCH)
		return [...new Set([publishedVersion(entry), latestFor(entry, branch)])];
	const latest = latestOn(entry, branch);
	if (latest) {
		const published = publishedFor(entry, branch);
		return published && branchOf(published) === branch
			? [...new Set([published, latest])]
			: [latest];
	}
	const source = publishedVersion(entry);
	const version = entry.versions.length + 1;
	const copy: Monitor = {
		...structuredClone(source),
		metadata: { ...structuredClone(source.metadata), version, branchRid: branch },
		modifiedAt: new Date().toISOString(),
		modifiedBy: currentUser().id,
	};
	entry.versions.push(copy);
	publishOnBranch(entry, branch, version);
	return [copy];
};
const historyOf = (entry: Entry, branch: string) => {
	const own = entry.versions.filter((monitor) => branchOf(monitor) === branch);
	if (branch === MAIN_BRANCH) return own.length ? own : entry.versions;
	const cutAt = own[0]?.metadata.version ?? Number.POSITIVE_INFINITY;
	return entry.versions.filter(
		(monitor) =>
			branchOf(monitor) === branch ||
			(branchOf(monitor) === MAIN_BRANCH && monitor.metadata.version < cutAt),
	);
};
const wireMonitor = ({ name, logic, metadata }: Monitor) => ({
	name,
	logic,
	metadata,
	version: metadata.version,
});
const mentions = (value: unknown, rid: string): boolean => {
	if (value === rid) return true;
	if (!value || typeof value !== "object") return false;
	return Object.values(value).some((child) => mentions(child, rid));
};
type JobConfiguration = {
	type?: string;
	batch?: { newConfiguration?: unknown };
	streaming?: { newConfiguration?: unknown };
	newConfiguration?: unknown;
};
const timeseriesStatusOf = (monitor: Monitor) => {
	const configuration = monitor.metadata.timeseriesJobConfiguration as JobConfiguration | undefined;
	if (!configuration && !tsLogicOf(monitor.logic)) return null;
	return {
		jobConfiguration:
			configuration?.batch?.newConfiguration ?? configuration?.newConfiguration ?? null,
		streamingJobConfiguration: configuration?.streaming?.newConfiguration ?? null,
		monitorsSharingSameJob: [],
	};
};
const locator = (monitor: Monitor) => ({
	rid: monitor.metadata.rid,
	version: monitor.metadata.version,
	branchRid: monitor.metadata.branchRid,
});
const monitorStatus = (rid: string) => {
	const entry = monitors.get(rid);
	if (!entry) return undefined;
	const monitor = publishedVersion(entry);
	const latestEvent = monitorEvents.get(rid)?.at(-1);
	const muted = entry.mutedBy.has(currentUser().id);
	const disabled = Boolean(
		(monitor.metadata.disabled as { isDisabledIndefinitely?: boolean } | undefined)
			?.isDisabledIndefinitely,
	);
	return {
		monitorRid: rid,
		branchRid: monitor.metadata.branchRid,
		status: disabled ? "DISABLED" : muted ? "MUTED" : "RUNNING",
		isMutedForSelf: muted,
		isDisabled: disabled,
		lastEvent: latestEvent ?? null,
		lastTriggeredEvent: latestEvent ?? null,
		lastRecoveredEvent:
			monitorEvents.get(rid)?.findLast((event) => event.triggerType === "recovered") ??
			null,
		nextExecution: nextExecution(rid),
		timeseriesStatus: timeseriesStatusOf(monitor),
	};
};
const nextExecution = (rid: string, from = new Date()) => {
	const entry = monitors.get(rid);
	const schedule = entry && scheduleOfLogic(publishedVersion(entry).logic);
	let at = new Date(from.getTime() + 60_000);
	if (schedule)
		try {
			at = nextRunTimes(schedule.cronExpression, schedule.timeZone, 1, from)[0] ?? at;
		} catch {}
	return {
		monitorRid: rid,
		nextExecutionTime: at.toISOString(),
		scheduledTime: at.toISOString(),
	};
};
const isDisabled = (monitor: Monitor) =>
	Boolean(
		(monitor.metadata.disabled as { isDisabledIndefinitely?: boolean } | undefined)
			?.isDisabledIndefinitely,
	);
const persistedBatches = await persistentMap<
	string,
	{ monitorRid: string; eventId: string; total: number; cancelled: boolean }
>("object-sentinel", "batches");
const batches = persistedBatches.map;
const typeRidOf = (objectRid: string) => {
	const match = objectRid.match(
		/^ri\.phonograph2-objects\.main\.object\.([^.]+)\./,
	);
	return match ? `ri.ontology.main.object-type.${match[1]}` : "";
};
const persistedRuntime = await persistentMap<
	string,
	{
		baseline?: string[];
		pending?: ObjectEdit[];
		lastScheduledRun?: number;
		active?: string[];
	}
>("object-sentinel", "runtime");
const baselines = new Map<string, Set<string>>();
const pendingEdits = new Map<string, ObjectEdit[]>();
const lastScheduledRun = new Map<string, number>();
const tsActive = new Map<string, Set<string>>();
for (const [rid, state] of persistedRuntime.map) {
	if (state.baseline) baselines.set(rid, new Set(state.baseline));
	if (state.pending?.length) pendingEdits.set(rid, state.pending);
	if (state.lastScheduledRun) lastScheduledRun.set(rid, state.lastScheduledRun);
	if (state.active) tsActive.set(rid, new Set(state.active));
}
const saveRuntime = () => {
	persistedRuntime.map.clear();
	const rids = new Set([
		...baselines.keys(),
		...pendingEdits.keys(),
		...lastScheduledRun.keys(),
		...tsActive.keys(),
	]);
	for (const rid of rids) {
		if (!monitors.has(rid)) continue;
		persistedRuntime.map.set(rid, {
			baseline: baselines.has(rid) ? [...(baselines.get(rid) ?? [])] : undefined,
			pending: pendingEdits.get(rid),
			lastScheduledRun: lastScheduledRun.get(rid),
			active: tsActive.has(rid) ? [...(tsActive.get(rid) ?? [])] : undefined,
		});
	}
	persistedRuntime.save();
};
const chains = new Map<string, Promise<unknown>>();
const inChain = <T>(rid: string, work: () => Promise<T>) => {
	const next = (chains.get(rid) ?? Promise.resolve()).then(work, work);
	chains.set(rid, next);
	return next;
};
const appendEvent = (
	rid: string,
	monitor: Monitor,
	triggerType: string,
	extra: Partial<MonitorEvent> = {},
) => {
	const now = new Date().toISOString();
	const eventId = `ri.object-sentinel.main.monitor-event.${crypto.randomUUID()}`;
	const event: MonitorEvent = {
		eventId,
		id: eventId,
		monitorRid: rid,
		monitorVersion: monitor.metadata.version,
		status: "SUCCESS",
		createdAt: now,
		timestamp: now,
		startedAt: now,
		completedAt: now,
		branchRid: monitor.metadata.branchRid,
		triggerType,
		result: { type: "NO_EFFECTS", status: "NO_EFFECTS" },
		affectedObjects: [],
		effects: [],
		seenBy: [],
		...extra,
	};
	const events = monitorEvents.get(rid) ?? [];
	events.push(event);
	monitorEvents.set(rid, events);
	saveEvents();
	return event;
};
const affectedPayload = (affected: Affected[]) =>
	affected.map((item) => ({
		type: "affectedObject",
		affectedObject: {
			objectRid: item.objectRid,
			objectTypeRid: item.objectTypeRid,
			changeType: item.change,
		},
		objectRid: item.objectRid,
		objectTypeRid: item.objectTypeRid,
		changeType: item.change,
	}));
const previousRows = (edits: ObjectEdit[]) => {
	const rows = new Map<string, Record<string, string> | null>();
	for (const edit of edits)
		if (!rows.has(edit.objectRid)) rows.set(edit.objectRid, edit.before);
	return rows;
};
const loadRows = async (rids: string[]) => {
	const { loadObjectRows } = await import("./object-set-service");
	return (await loadObjectRows(rids)) as Map<string, Record<string, unknown>>;
};
function monitorOwnerId(monitor: Monitor) {
	return String(
		monitor.metadata.owner ?? monitor.metadata.createdBy ?? fallbackUser.id,
	);
}
const monitorRunner = async (
	monitor: Monitor,
): Promise<CurrentUser | undefined> => {
	const id = monitorOwnerId(monitor);
	if (id === fallbackUser.id) return fallbackUser;
	const user = await getUser(id);
	if (!user || user.status !== "active") return undefined;
	return asCurrent(user);
};
const ownerMissing = (): EffectRun => {
	const now = new Date().toISOString();
	return {
		effectId: "owner",
		effectType: "owner",
		subscriber: null,
		status: "FAILED",
		startedAt: now,
		completedAt: now,
		executions: [],
		error: "the automation owner is not an active user",
	};
};
const triggeredEvent = async (
	rid: string,
	monitor: Monitor,
	triggerType: string,
	affected: Affected[],
	extra: { edits?: ObjectEdit[]; records?: Pick<StreamRecord, "offset" | "value">[]; retryOf?: string[] } = {},
) => {
	const event = appendEvent(rid, monitor, triggerType, {
		status: hasEffects(monitor.metadata) ? "RUNNING" : "SUCCESS",
		result: {
			type: "triggered",
			status: "TRIGGERED",
			triggered: {
				numAffectedObjects: affected.length || extra.records?.length || 0,
				effectsResult: {
					type: "allEffectsSucceeded",
					allEffectsSucceeded: {},
				},
			},
		},
		affectedObjects: affectedPayload(affected),
		retryOf: extra.retryOf,
		...(extra.records
			? {
					streamRecords: extra.records.map((record) => ({
						offset: record.offset,
						value: record.value,
					})),
				}
			: {}),
	});
	if (!hasEffects(monitor.metadata)) return event;
	const runner = await monitorRunner(monitor);
	const effects = runner
		? await userContext.run(runner, () =>
				runEffects(
					{
						monitorRid: rid,
						eventId: event.eventId,
						monitorName: monitor.name,
						metadata: monitor.metadata,
						affected,
						records: extra.records?.map((record) => record.value),
					},
					{
						rows: loadRows,
						previous: previousRows(extra.edits ?? []),
						userId: runner.id,
					},
				),
			)
		: [ownerMissing()];
	const result = effectsResultOf(effects);
	event.effects = effects;
	event.status = result.type === "someEffectsFailed" ? "FAILED" : "SUCCESS";
	event.completedAt = new Date().toISOString();
	(event.result.triggered as Record<string, unknown>).effectsResult = result;
	(event.result.triggered as Record<string, unknown>).triggeredEffects =
		effects.map((run) => ({
			effectId: run.effectId,
			effectType: run.effectType,
			status: run.status,
			anyEffectFailed: run.status === "FAILED",
		}));
	saveEvents();
	return event;
};
const liveMonitors = () =>
	[...monitors.entries()].flatMap(([rid, entry]) => {
		if (entry.published == null) return [];
		const monitor = publishedVersion(entry);
		if (isDisabled(monitor)) return [];
		const parsed = specOfLogic(monitor.logic);
		if (!parsed) return [];
		return [{ rid, monitor, spec: parsed.spec, schedule: parsed.schedule }];
	});
const takeBaseline = (rid: string) => {
	const entry = monitors.get(rid);
	if (!entry) return Promise.resolve();
	const parsed = specOfLogic(publishedVersion(entry).logic);
	if (!parsed) return Promise.resolve();
	pendingEdits.delete(rid);
	lastScheduledRun.set(rid, Date.now());
	return inChain(rid, async () => {
		const rids = await currentRids(parsed.spec.objectSetRid);
		if (rids) baselines.set(rid, rids);
		saveRuntime();
	});
};
type TsPoint = { t: number; v: number | string };
export type TsPointSource = {
	getPoints(
		seriesId: string,
		fromMs: number,
		toMs: number,
		limit?: number,
	): Promise<TsPoint[]>;
	firstPoint(seriesId: string): Promise<TsPoint | null | undefined>;
	lastPoint(seriesId: string): Promise<TsPoint | null | undefined>;
};
type TsOperator = "ABOVE" | "BELOW";
type TsCondition =
	| { type: "threshold"; operator: TsOperator; value: number }
	| { type: "rateOfChange"; operator: TsOperator; value: number; windowMs: number }
	| { type: "rollingAverage"; operator: TsOperator; value: number; windowMs: number }
	| { type: "absence"; durationMs: number };
type TsLogic = {
	objectSetRid: string;
	condition: TsCondition;
	evaluationIntervalMs?: number;
};
const tsLogicOf = (logic: unknown) => {
	const body = logic as { type?: string; timeSeries?: TsLogic } | undefined;
	return body?.type === "timeSeries" &&
		typeof body.timeSeries?.objectSetRid === "string" &&
		body.timeSeries.condition
		? body.timeSeries
		: undefined;
};
let injectedPoints: TsPointSource | undefined;
export const setTsPointSource = (source: TsPointSource | undefined) => {
	injectedPoints = source;
};
const pointSource = async (): Promise<TsPointSource> =>
	injectedPoints ?? ((await import("../lib/ts-points")) as TsPointSource);
const numbers = (points: TsPoint[]) =>
	points.flatMap((point) => {
		const v = Number(point.v);
		return point.v !== "" && Number.isFinite(v) ? [{ t: point.t, v }] : [];
	});
const compare = (operator: TsOperator, value: number, actual: number) =>
	operator === "ABOVE" ? actual > value : actual < value;
const conditionMet = async (
	source: TsPointSource,
	seriesId: string,
	now: number,
	condition: TsCondition,
): Promise<boolean> => {
	if (condition.type === "absence")
		return (await source.getPoints(seriesId, now - condition.durationMs, now, 1))
			.length === 0;
	if (condition.type === "threshold") {
		const latest = await source.lastPoint(seriesId);
		const [point] = latest ? numbers([latest]) : [];
		return point !== undefined && compare(condition.operator, condition.value, point.v);
	}
	const points = numbers(
		await source.getPoints(seriesId, now - condition.windowMs, now),
	);
	if (condition.type === "rollingAverage") {
		if (!points.length) return false;
		const average = points.reduce((sum, point) => sum + point.v, 0) / points.length;
		return compare(condition.operator, condition.value, average);
	}
	const first = points[0];
	const last = points.at(-1);
	if (!first || !last || last.t === first.t) return false;
	const perSecond = (last.v - first.v) / ((last.t - first.t) / 1000);
	return compare(condition.operator, condition.value, perSecond);
};
const toAffected = (rids: string[], change: Affected["change"]): Affected[] =>
	rids.map((objectRid) => ({
		objectRid,
		objectTypeRid: typeRidOf(objectRid),
		change,
	}));
const evaluateTimeSeries = async (
	rid: string,
	monitor: Monitor,
	logic: TsLogic,
	triggerType: string,
	now: Date,
	replay?: { source: TsPointSource; current: Set<string> },
) => {
	const current = replay?.current ?? await currentRids(logic.objectSetRid);
	if (!current) return appendEvent(rid, monitor, triggerType, { status: "FAILED" });
	let met: string[];
	try {
		const source = replay?.source ?? await pointSource();
		const checks = await Promise.all(
			[...current].map(async (objectRid) => ({
				objectRid,
				hit: await conditionMet(source, objectRid, now.getTime(), logic.condition),
			})),
		);
		met = checks.filter((check) => check.hit).map((check) => check.objectRid);
	} catch (error) {
		return appendEvent(rid, monitor, triggerType, {
			status: "FAILED",
			result: {
				type: "failed",
				status: "FAILED",
				failed: { message: String(error) },
			},
		});
	}
	const active = new Set(met);
	const previous = tsActive.get(rid) ?? new Set<string>();
	const fired = met.filter((objectRid) => !previous.has(objectRid));
	const cleared = [...previous].filter((objectRid) => !active.has(objectRid));
	tsActive.set(rid, active);
	saveRuntime();
	const recovered = cleared.length
		? appendEvent(rid, monitor, "recovered", {
				affectedObjects: affectedPayload(toAffected(cleared, "REMOVED")),
			})
		: undefined;
	if (!fired.length) return recovered;
	return triggeredEvent(rid, monitor, triggerType, toAffected(fired, "PRESENT"));
};
const evaluateMonitor = (rid: string, triggerType: string, now = new Date()) =>
	inChain(rid, async () => {
		const entry = monitors.get(rid);
		if (!entry) return undefined;
		const monitor = publishedVersion(entry);
		const timeSeries = tsLogicOf(monitor.logic);
		if (timeSeries)
			return evaluateTimeSeries(rid, monitor, timeSeries, triggerType, now);
		const parsed = specOfLogic(monitor.logic);
		if (!parsed) return undefined;
		const current = await currentRids(parsed.spec.objectSetRid);
		if (!current) return appendEvent(rid, monitor, triggerType);
		const previous = baselines.get(rid) ?? current;
		const edits = pendingEdits.get(rid) ?? [];
		const affected = evaluate(parsed.spec, previous, current, edits);
		baselines.set(rid, current);
		pendingEdits.delete(rid);
		saveRuntime();
		if (!affected.length) return undefined;
		return triggeredEvent(rid, monitor, triggerType, affected, { edits });
	});
const pendingAffected = async (rid: string) => {
	const entry = monitors.get(rid);
	if (!entry) return [];
	const parsed = specOfLogic(publishedVersion(entry).logic);
	if (!parsed) return [];
	await chains.get(rid);
	const current = await currentRids(parsed.spec.objectSetRid);
	if (!current) return [];
	return evaluate(
		parsed.spec,
		baselines.get(rid) ?? current,
		current,
		pendingEdits.get(rid) ?? [],
	);
};
const runMonitor = (rid: string, triggerType = "automatic") => {
	const entry = monitors.get(rid);
	if (!entry) return undefined;
	const monitor = publishedVersion(entry);
	if (isDisabled(monitor)) return monitorEvents.get(rid)?.at(-1);
	if (tsLogicOf(monitor.logic)) {
		if (triggerType === "create" || triggerType === "publish") {
			tsActive.delete(rid);
			lastScheduledRun.set(rid, Date.now());
			saveRuntime();
			return appendEvent(rid, monitor, triggerType);
		}
		return monitorEvents.get(rid)?.at(-1);
	}
	if (specOfLogic(monitor.logic)) {
		if (triggerType === "create" || triggerType === "publish") {
			void takeBaseline(rid);
			return appendEvent(rid, monitor, triggerType);
		}
		return monitorEvents.get(rid)?.at(-1);
	}
	if (streamLogicOf(monitor.logic) && triggerType !== "create" && triggerType !== "publish")
		return monitorEvents.get(rid)?.at(-1);
	return appendEvent(rid, monitor, triggerType);
};
export const runScheduledMonitors = async (now = new Date()) => {
	const events: MonitorEvent[] = [];
	for (const rid of monitors.keys()) {
		const entry = monitors.get(rid);
		if (!entry || entry.published == null) continue;
		const monitor = publishedVersion(entry);
		if (isDisabled(monitor)) continue;
		const timeSeries = tsLogicOf(monitor.logic);
		if (timeSeries) {
			const last = lastScheduledRun.get(rid) ?? now.getTime();
			if (now.getTime() - last < (timeSeries.evaluationIntervalMs ?? 60_000))
				continue;
			lastScheduledRun.set(rid, now.getTime());
			saveRuntime();
			const event = await evaluateMonitor(rid, "scheduled", now);
			if (event) events.push(event);
			continue;
		}
		const schedule = scheduleOfLogic(monitor.logic);
		if (!schedule) continue;
		const last = lastScheduledRun.get(rid) ?? now.getTime();
		let due: Date | undefined;
		try {
			due = nextRunTimes(
				schedule.cronExpression,
				schedule.timeZone,
				1,
				new Date(last),
			)[0];
		} catch {
			continue;
		}
		if (!due || due.getTime() > now.getTime()) continue;
		lastScheduledRun.set(rid, now.getTime());
		saveRuntime();
		if (specOfLogic(monitor.logic)) {
			const event = await evaluateMonitor(rid, "scheduled");
			if (event) events.push(event);
			continue;
		}
		events.push(appendEvent(rid, monitor, "scheduled"));
	}
	return events;
};
export const executeMonitorNow = async (rid: string, triggerType = "manual") => {
	const entry = monitors.get(rid);
	if (!entry) return undefined;
	const monitor = publishedVersion(entry);
	if (!specOfLogic(monitor.logic) && !tsLogicOf(monitor.logic))
		return appendEvent(rid, monitor, triggerType);
	const event = await evaluateMonitor(rid, triggerType);
	return event ?? appendEvent(rid, monitor, triggerType);
};
const pointIndex = (points: TsPoint[], time: number) => {
	let low = 0;
	let high = points.length;
	while (low < high) {
		const mid = Math.floor((low + high) / 2);
		if (points[mid].t < time) low = mid + 1;
		else high = mid;
	}
	return low;
};
export const replayTimeseriesMonitor = async (rid: string, from: number, to: number, reset: boolean) =>
	inChain(rid, async () => {
		const entry = monitors.get(rid);
		if (!entry) return undefined;
		const monitor = publishedVersion(entry);
		const logic = tsLogicOf(monitor.logic);
		if (!logic) return undefined;
		const source = await pointSource();
		const current = await currentRids(logic.objectSetRid);
		if (!current) return undefined;
		const history = new Map(await Promise.all([...current].map(async id => [id, await source.getPoints(id, from, to)] as const)));
		const times = [...new Set([...history.values()].flatMap(values => values.map(point => point.t)))].sort((a, b) => a - b);
		if (reset) tsActive.delete(rid);
		const eventIds: string[] = [];
		for (const time of times) {
			const cutoff = time + 1;
			const bounded: TsPointSource = {
				async getPoints(id, start, end, limit) {
					const points = history.get(id) ?? [];
					const lower = pointIndex(points, start);
					const upper = pointIndex(points, Math.min(cutoff, end));
					return points.slice(lower, limit === undefined ? upper : Math.min(upper, lower + limit));
				},
				async firstPoint(id) { return history.get(id)?.[0]; },
				async lastPoint(id) {
					const points = history.get(id) ?? [];
					return points[pointIndex(points, cutoff) - 1];
				},
			};
			const event = await evaluateTimeSeries(rid, monitor, logic, "replay", new Date(cutoff), { source: bounded, current });
			if (event) eventIds.push(event.eventId);
		}
		await persistedEvents.save();
		await persistedRuntime.save();
		return { monitorRid: rid, evaluated: times.length, eventIds };
	});
const allowsCycles = (monitor: Monitor) =>
	(monitor.metadata.cycleDetectionSettings as { type?: string } | undefined)
		?.type === "cyclesAllowed";
onObjectEdit(async (edit) => {
	const work: Promise<unknown>[] = [];
	let queued = false;
	for (const { rid, monitor, spec, schedule } of liveMonitors()) {
		if (edit.origin?.includes(rid) && !allowsCycles(monitor)) continue;
		const edits = pendingEdits.get(rid) ?? [];
		edits.push(edit);
		pendingEdits.set(rid, edits);
		queued = true;
		if (schedule || spec.kind === "ALL_OBJECTS") continue;
		work.push(evaluateMonitor(rid, "live"));
	}
	if (queued) saveRuntime();
	await Promise.all(work);
});
type StreamLogic = {
	datasetRid?: string;
	datasetBranchId?: string;
	eventType?: { type?: string };
};
const streamLogicOf = (logic: unknown) => {
	const body = logic as { type?: string; streamCondition?: StreamLogic };
	return body?.type === "streamCondition" ? body.streamCondition : undefined;
};
export const isStreamMonitor = (rid: string) => {
	const entry = monitors.get(rid);
	return Boolean(entry && streamLogicOf(publishedVersion(entry).logic));
};
let streamWork: Promise<unknown> = Promise.resolve();
onStreamAppend((stream, records) => {
	for (const [rid, entry] of monitors) {
		if (entry.published == null) continue;
		const monitor = publishedVersion(entry);
		if (isDisabled(monitor)) continue;
		const logic = streamLogicOf(monitor.logic);
		if (!logic || logic.datasetRid !== stream.datasetRid) continue;
		if ((logic.datasetBranchId ?? "master") !== stream.branch) continue;
		streamWork = streamWork.then(() =>
			inChain(rid, () => triggeredEvent(rid, monitor, "live", [], { records })),
		);
	}
});
export const flushMonitorStreams = async () => {
	await streamWork;
};
setInterval(() => {
	void runScheduledMonitors();
}, 30_000).unref();
export const automationSummaries = () =>
	[...monitors.entries()].map(([rid, entry]) => {
		const monitor = publishedVersion(entry);
		const status = monitorStatus(rid);
		const lastEvent = monitorEvents.get(rid)?.at(-1);
		return {
			rid,
			automationRid: rid,
			monitorRid: rid,
			name: monitor.name,
			version: monitor.metadata.version,
			branchRid: monitor.metadata.branchRid ?? null,
			status: status?.status ?? "RUNNING",
			isPublished: entry.published != null,
			isMutedForSelf: Boolean(status?.isMutedForSelf),
			createdBy: monitor.metadata.createdBy ?? me.id,
			createdAt: monitor.metadata.createdAt ?? null,
			lastRun: lastEvent
				? {
						runRid: lastEvent.eventId,
						status: lastEvent.status,
						startTime: lastEvent.startedAt,
						endTime: lastEvent.completedAt,
					}
				: null,
			nextExecution: status?.nextExecution ?? null,
		};
	});
const branchesOf = (entry: Entry) => {
	const branches = new Map<string, Monitor>();
	for (const monitor of entry.versions) {
		const branch = String(monitor.metadata.branchRid ?? "master");
		const current = branches.get(branch);
		if (!current || current.metadata.version < monitor.metadata.version)
			branches.set(branch, monitor);
	}
	return [...branches].map(([branchRid, monitor]) => ({
		branchRid,
		monitorRid: monitor.metadata.rid,
		version: monitor.metadata.version,
		isDefaultBranch: branchRid === "master",
	}));
};
const monitorInputs = (monitor: Monitor) => {
	const inputs: Array<{ type: string; rid: string }> = [];
	const seen = new Set<string>();
	const visit = (value: unknown, key = "") => {
		if (typeof value === "string" && /(?:Rid|rid|dataset|objectSet|function)/.test(key)) {
			const identity = `${key}:${value}`;
			if (!seen.has(identity)) {
				seen.add(identity);
				inputs.push({ type: key, rid: value });
			}
			return;
		}
		if (Array.isArray(value)) for (const item of value) visit(item, key);
		else if (value && typeof value === "object")
			for (const [childKey, child] of Object.entries(value)) visit(child, childKey);
	};
	visit(monitor.logic);
	visit(monitor.metadata.subscribers, "subscriberRid");
	return inputs;
};
const rawBodyRids = (body: unknown) => {
	if (!body || typeof body !== "object") return [];
	const record = body as Record<string, unknown>;
	const values = [
		record.monitorRids,
		record.rids,
		record.monitorRid,
		record.rid,
		record.monitors,
		record.monitorLocators,
	]
		.flat()
		.filter(Boolean);
	return values
		.map((value) =>
			typeof value === "string"
				? value
				: typeof value === "object" && value
					? ((value as Record<string, unknown>).monitorRid ??
						(value as Record<string, unknown>).rid)
					: undefined,
		)
		.filter((value): value is string => typeof value === "string");
};
type Access = { read: (rid: string) => boolean; manage: (rid: string) => boolean };
export const accessFor = (monitorReadable: (rid: string) => boolean): Access => {
	const read = (rid: string) => !monitors.has(rid) || monitorReadable(rid);
	const manage = (rid: string) => {
		const entry = monitors.get(rid);
		if (!entry) return true;
		if (!monitorReadable(rid)) return false;
		const user = currentUser();
		return user.isAdmin || monitorOwnerId(latestVersion(entry)) === user.id;
	};
	return { read, manage };
};
const readableKeys = (access: Access) =>
	[...monitors.keys()].filter((rid) => access.read(rid));
const pathChecks: Array<[RegExp, "read" | "manage"]> = [
	[/^\/registry\/v0\/monitors\/([^/]+)\/events\/[^/]+\/effect-logs$/, "read"],
	[/^\/registry\/v0\/monitors\/([^/]+)\/versions\/[^/]+\/publish$/, "manage"],
	[/^\/registry\/v0\/monitors\/([^/]+)\/(?:versions(?:\/[^/]+)?|published)$/, "read"],
	[/^\/registry\/v0\/monitors\/([^/]+)$/, "manage"],
	[/^\/executor\/v0\/monitors\/([^/]+)\/execute$/, "manage"],
	[/^\/registry\/v0\/monitors-getLiveEvaluationInformation\/([^/]+)$/, "read"],
	[/^\/registry\/v0\/monitors-getMonitorStatus\/([^/]+)$/, "read"],
	[/^\/registry\/v0\/getNextExecutionAffectedObjects\/([^/]+)$/, "read"],
	[/^\/registry\/v0\/monitors-(?:muteForSelf|unmuteForSelf)\/([^/]+)$/, "read"],
	[/^\/registry\/v0\/monitors-muteOnBehalfOf\/([^/]+)$/, "manage"],
	[/^\/registry\/v0\/disable\/([^/]+)$/, "manage"],
	[/^\/registry\/v0\/take-ownership(?:-v2)?\/([^/]+)$/, "manage"],
	[/^\/registry\/v0\/all-branches\/([^/]+)$/, "read"],
	[/^\/registry\/v0\/update-timeseries-job-configuration(?:-v2)?\/([^/]+)$/, "manage"],
	[/^\/validation\/v0\/([^/]+)\/validate-update$/, "read"],
];
const bodyChecks: Record<string, "read" | "manage"> = {
	"/executor/v0/monitors/batchExecute": "manage",
	"/executor/v0/monitors/retryEvents": "manage",
	"/executor/v0/monitors/cancelBatchExecution": "manage",
	"/executor/v0/monitors/cancelExecution": "manage",
	"/registry/v0/rebase-automation": "manage",
	"/executor/v0/monitors/executionEffectSummary": "read",
	"/executor/v0/monitors/validateRun": "read",
	"/executor/v0/monitors/validateRunRetry": "read",
	"/executor/v0/monitors/batchExecutionEvents": "read",
	"/executor/v0/monitors/batchExecuteStatus": "read",
	"/executor/v0/monitors/batchExecuteSummary": "read",
	"/executor/v0/monitors/batchExecuteStatusByEventId": "read",
	"/registry/v0/get-automation-changes": "read",
	"/registry/v0/get-monitor-inputs": "read",
};
const singleRidsOf = (body: Record<string, any>) =>
	[
		body.monitorRid,
		body.rid,
		body.validatedValue?.monitorRid,
		body.requestToValidate?.monitorRid,
	].filter((value): value is string => typeof value === "string");
const sentinelDenied = (access: Access, path: string, body: () => Promise<any>) => {
	for (const [pattern, mode] of pathChecks) {
		const matched = pattern.exec(path);
		if (!matched) continue;
		const rid = decodeURIComponent(matched[1]);
		if (!access[mode](rid)) return true;
		return false;
	}
	const mode = bodyChecks[path];
	if (!mode) return undefined;
	return body().then((value) => {
		const rids = singleRidsOf(value && typeof value === "object" ? value : {});
		return rids.some((rid) => !access[mode](rid));
	});
};

const takeOwnership = (entry: Entry) => {
	for (const { metadata } of entry.versions) {
		metadata.owner = currentUser().id;
		metadata.ownerRid = currentUser().id;
	}
};

const withoutIdentity = (metadata: unknown) => {
	if (!metadata || typeof metadata !== "object") return {};
	const { createdBy, owner, ownerRid, createdAt, ...rest } = metadata as Record<
		string,
		unknown
	>;
	return rest;
};

export default {
	name: "objectSentinelApi",
	prefix,
	async handle(ctx: Ctx) {
		const eventsModule = await import("./monitor-events");
		const eventsResponse = await eventsModule.handleMonitorEvents(ctx);
		if (eventsResponse) return eventsResponse;
		const metricsResponse = await (await import("./monitor-metrics")).handleMonitorMetrics(ctx);
		if (metricsResponse) return metricsResponse;
		const path = ctx.path.slice(prefix.length);
		const access = accessFor(eventsModule.monitorReadable);
		const refusal = await sentinelDenied(access, path, () => ctx.body());
		if (refusal) return missing();
		const bodyRids = (body: unknown) => rawBodyRids(body).filter(access.read);
		const manageRids = (body: unknown) => rawBodyRids(body).filter(access.manage);
		if (ctx.method === "POST" && path === "/validation/v0/validate-create") {
			const body = await ctx.body();
			const request = body.request ?? body;
			const errors = [];
			if (!String(request.name ?? "").trim()) errors.push({ message: "Name is required" });
			return json({ errors, warnings: [], projectScopeIssues: [] });
		}
		const validation = path.match(
			/^\/validation\/v0\/([^/]+)\/validate-update$/,
		);
		if (ctx.method === "PUT" && validation) {
			if (!monitors.has(decodeURIComponent(validation[1]))) return missing();
			const body = await ctx.body();
			const request = body.request ?? body;
			const errors = [];
			if (!String(request.name ?? "").trim()) errors.push({ message: "Name is required" });
			return json({ errors, warnings: [], projectScopeIssues: [] });
		}
		if (ctx.method === "PUT" && path === "/registry/v0/monitors-search") {
			const visible = readableKeys(access);
			const body = await ctx.body();
			let values = visible.map((rid) =>
				latestFor(monitors.get(rid) as Entry, MAIN_BRANCH),
			);

			if (body.filter) {
				const getValue = (obj: any, path: string) => {
					return path.split('.').reduce((acc, part) => acc?.[part], obj);
				};
				const evaluate = (filter: any, monitor: Monitor): boolean => {
					if (!filter) return true;
					if (filter.type === "versionedObjectSetRidFilter")
						return mentions(
							monitor.logic,
							String(filter.versionedObjectSetRidFilter?.versionedObjectSetRid ?? ""),
						);
					if (filter.type === "and" && filter.and) {
						return (filter.and || []).every((f: any) => evaluate(f, monitor));
					}
					if (filter.type === "and") {
						return (filter.filters || []).every((f: any) => evaluate(f, monitor));
					}
					if (filter.type === "or" && filter.or) {
						return (filter.or || []).some((f: any) => evaluate(f, monitor));
					}
					if (filter.type === "or") {
						return (filter.filters || []).some((f: any) => evaluate(f, monitor));
					}
					if (filter.type === "exactMatch") {
						const val = filter.field === "name" ? monitor.name : getValue(monitor, filter.field) ?? getValue(monitor.metadata, filter.field);
						return val === filter.value;
					}
					if (filter.type === "in") {
						const val = filter.field === "name" ? monitor.name : getValue(monitor, filter.field) ?? getValue(monitor.metadata, filter.field);
						return Array.isArray(filter.values) && filter.values.includes(val);
					}
					if (filter.type === "contains") {
						const val = filter.field === "name" ? monitor.name : getValue(monitor, filter.field) ?? getValue(monitor.metadata, filter.field);
						return typeof val === "string" && val.includes(filter.value);
					}
					return true;
				};
				values = values.filter((m) => evaluate(body.filter, m));
			}

			if (body.query) {
				const q = body.query.toLowerCase();
				values = values.filter((m) => m.name?.toLowerCase().includes(q));
			}

			const found = values.map(wireMonitor);
			return json({ monitors: found, values: found, nextPageToken: null });
		}
		if (ctx.method === "POST" && path === "/registry/v0/monitors") {
			const body = await ctx.body();
			const rid = `ri.object-sentinel.main.monitor.${crypto.randomUUID()}`;
			const monitor: Monitor = {
				name: body.name ?? "Untitled automation",
				logic: body.logic ?? {},
				metadata: {
					...withoutIdentity(body.metadata),
					rid,
					version: 1,
					createdBy: currentUser().id,
					createdAt: new Date().toISOString(),
				},
				modifiedAt: new Date().toISOString(),
				modifiedBy: currentUser().id,
			};
			monitors.set(rid, {
				versions: [monitor],
				published: body.publishOnCreate ? 1 : undefined,
				mutedBy: new Set(),
			});
			saveMonitors();
			if (body.publishOnCreate) runMonitor(rid, "create");
			return json({
				locator: { rid, version: 1, branchRid: body.metadata?.branchRid },
			});
		}
		if (ctx.method === "POST" && path === "/registry/v0/monitors/published") {
			const rids = bodyRids(await ctx.body());
			const values = rids.flatMap((rid) => {
				const entry = monitors.get(rid);
				if (!entry || entry.published == null) return [];
				return [publishedVersion(entry)];
			});
			return json({ monitors: values, values });
		}
		if (
			ctx.method === "PUT" &&
			(path === "/registry/v0/monitors-getVersions" ||
				path === "/registry/v0/monitors-getVersions-v2")
		) {
			const rids = bodyRids(await ctx.body());
			const values = rids.flatMap((rid) => monitors.get(rid)?.versions ?? []);
			return json({ monitors: values, versions: values, values });
		}
		if (ctx.method === "PUT" && path === "/registry/v0/monitors-getMonitors") {
			const body = await ctx.body();
			const found = bodyRids(body).flatMap((rid) => {
				const entry = monitors.get(rid);
				return entry ? [[rid, wireMonitor(latestFor(entry, branchKey(body.branchRid)))] as const] : [];
			});
			return json({ monitors: Object.fromEntries(found) });
		}
		if (ctx.method === "PUT" && path === "/registry/v0/getNextExecution") {
			const body = await ctx.body();
			const rids = bodyRids(body);
			const values = (rids.length ? rids : readableKeys(access)).map((rid) => nextExecution(rid));
			return json({ nextExecutions: values, values, nextExecution: values[0] ?? null });
		}
		const execute = path.match(/^\/executor\/v0\/monitors\/([^/]+)\/execute$/);
		if (ctx.method === "POST" && execute) {
			const rid = decodeURIComponent(execute[1]);
			if (!monitors.has(rid)) return missing();
			await executeMonitorNow(rid, "manual");
			return new Response(null, { status: 204 });
		}
		if (ctx.method === "POST" && path === "/executor/v0/monitors/batchExecute") {
			const body = await ctx.body();
			const rid = typeof body.monitorRid === "string" ? body.monitorRid : "";
			const entry = monitors.get(rid);
			if (!entry) return missing();
			const monitor = publishedVersion(entry);
			const setRid = body.objectSetSource?.objectSetRid;
			const rids = typeof setRid === "string" ? await currentRids(setRid) : undefined;
			const affected: Affected[] = [...(rids ?? [])].map((objectRid) => ({
				objectRid,
				objectTypeRid: typeRidOf(objectRid),
				change: "PRESENT",
			}));
			const event = await inChain(rid, () =>
				triggeredEvent(rid, monitor, "batch", affected),
			);
			batches.set(event.eventId, {
				monitorRid: rid,
				eventId: event.eventId,
				total: affected.length,
				cancelled: false,
			});
			await persistedBatches.save();
			return json({ eventId: event.eventId, batchExecutionEventId: event.eventId });
		}
		if (ctx.method === "POST" && path === "/executor/v0/monitors/executionEffectSummary") {
			const body = await ctx.body();
			const eventId = String(body.monitorEventId ?? body.eventId ?? "");
			const candidates =
				typeof body.monitorRid === "string"
					? (monitorEvents.get(body.monitorRid) ?? [])
					: readableKeys(access).flatMap((rid) => monitorEvents.get(rid) ?? []);
			const event = candidates.find(
				(value) =>
					value.eventId === eventId &&
					(body.branchRid == null || value.branchRid === body.branchRid),
			);
			if (!event) return missing("MonitorEvent");
			const effectSummaries = new Map<string, Record<string, { count: number }>>();
			for (const effect of event.effects) {
				const summary = effectSummaries.get(effect.effectId) ?? {};
				const statuses = effect.executions.length
					? effect.executions.map((execution) =>
							execution.error === undefined ? "SUCCEEDED" : "FAILED",
						)
					: [effect.status];
				for (const status of statuses)
					summary[status] = { count: (summary[status]?.count ?? 0) + 1 };
				effectSummaries.set(effect.effectId, summary);
			}
			return json({
				summary: { eventId, effectSummaries: Object.fromEntries(effectSummaries) },
			});
		}
		if (
			ctx.method === "POST" &&
			(path === "/executor/v0/monitors/validateRun" ||
				path === "/executor/v0/monitors/validateRunRetry")
		) {
			const body = await ctx.body();
			const request = body.requestToValidate ?? body;
			const monitorRid = String(request.monitorRid ?? "");
			const errors: Record<string, unknown> = {};
			if (!monitors.has(monitorRid))
				errors.monitorRid = [{ type: "MONITOR_NOT_FOUND", monitorRid }];
			if (path.endsWith("validateRun")) {
				if (!Number.isSafeInteger(request.batchSize) || request.batchSize <= 0)
					errors.batchSize = [{ type: "INVALID_BATCH_SIZE" }];
				const setRid = request.objectSetSource?.objectSetRid;
				if (typeof setRid === "string" && !(await currentRids(setRid)))
					errors.objectSetSource = [{ type: "OBJECT_SET_NOT_FOUND" }];
			}
			if (path.endsWith("validateRunRetry")) {
				const ids = request.eventIds ?? request.monitorEventIds;
				const events = monitorEvents.get(monitorRid) ?? [];
				if (
					!Array.isArray(ids) ||
					ids.length === 0 ||
					ids.some(
						(id: unknown) =>
							!events.some(
								(event) =>
									event.eventId === id &&
									(request.branchRid == null || event.branchRid === request.branchRid),
							),
					)
				)
					errors.eventIds = [{ type: "EVENTS_NOT_FOUND" }];
			}
			return json({
				errors,
				warnings: {},
				validatedValue: Object.keys(errors).length ? null : request,
			});
		}
		if (ctx.method === "POST" && path === "/executor/v0/monitors/retryEvents") {
			const body = await ctx.body();
			const monitorRid = String(
				body.monitorRid ?? body.validatedValue?.monitorRid ?? "",
			);
			const entry = monitors.get(monitorRid);
			if (!entry) return missing();
			const ids =
				body.eventIds ?? body.monitorEventIds ?? body.validatedValue?.eventIds ?? body.validatedValue?.monitorEventIds;
			if (!Array.isArray(ids) || !ids.length) return missing("MonitorEvent");
			const branch = body.branchRid ?? body.validatedValue?.branchRid;
			const sources = (monitorEvents.get(monitorRid) ?? []).filter(
				(event) =>
					ids.includes(event.eventId) &&
					(branch == null || event.branchRid === branch),
			);
			if (sources.length !== ids.length) return missing("MonitorEvent");
			const monitor =
				branch == null
					? publishedVersion(entry)
					: entry.versions.findLast(
							(version) => version.metadata.branchRid === branch,
						);
			if (!monitor || isDisabled(monitor))
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "MonitorExecutor:CannotExecuteDisabledAutomation",
					},
					400,
				);
			const affected = sources
				.flatMap((event) => event.affectedObjects)
				.map((value) => {
					const object = value as {
						objectRid?: string;
						objectTypeRid?: string;
						changeType?: Affected["change"];
					};
					return {
						objectRid: object.objectRid ?? "",
						objectTypeRid: object.objectTypeRid ?? "",
						change: object.changeType ?? "PRESENT",
					} as Affected;
				});
			const records = sources.flatMap((source) => source.streamRecords ?? []);
			if (records.length && affected.length)
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "MonitorExecutor:CannotRetryEventsWithMixedExecutionScopes",
					},
					400,
				);
			const event = await inChain(monitorRid, () =>
				triggeredEvent(monitorRid, monitor, "retry", affected, {
					retryOf: sources.map((source) => source.eventId),
					records: records.length ? records : undefined,
				}),
			);
			await saveEvents();
			return json({ retryEventId: event.eventId, eventId: event.eventId });
		}
		const batchRoute = path.match(
			/^\/executor\/v0\/monitors\/(batchExecutionEvents|batchExecuteStatus|batchExecuteSummary|batchExecuteStatusByEventId|cancelBatchExecution|cancelExecution)$/,
		);
		if (ctx.method === "POST" && batchRoute) {
			const body = await ctx.body();
			const eventId = String(body.eventId ?? body.batchExecutionEventId ?? body.executionId ?? body.monitorEventId ?? body.eventIds?.[0] ?? "");
			const findBatch = (id: string) => {
				const batch = batches.get(id);
				if (!batch || (body.monitorRid && body.monitorRid !== batch.monitorRid)) return undefined;
				const allowed = batchRoute[1].startsWith("cancel")
					? access.manage(batch.monitorRid)
					: access.read(batch.monitorRid);
				return allowed ? batch : undefined;
			};
			if (batchRoute[1] === "batchExecuteSummary") {
				const ids = Array.isArray(body.eventIds) ? body.eventIds : [eventId];
				const summaries = ids.flatMap((id: string) => {
					const batch = findBatch(id);
					const event = batch && monitorEvents.get(batch.monitorRid)?.find(e => e.eventId === id);
					if (!batch || !event) return [];
					const status = batch.cancelled ? "CANCELLED" : event.status === "FAILED" ? "FAILED" : "COMPLETED";
					return [{ eventId: id, statuses: { [status]: { count: 1 } }, estimatedCompletionTime: event.completedAt }];
				});
				return json({ summaries });
			}
			const batch = findBatch(eventId);
			if (!batch) return missing("MonitorEvent");
			if (batchRoute[1].startsWith("cancel")) {
				batch.cancelled = true;
				await persistedBatches.save();
				return new Response(null, { status: 204 });
			}
			const failed = !batch.cancelled && monitorEvents.get(batch.monitorRid)?.find((event) => event.eventId === eventId)?.status === "FAILED";
			const summary = {
				eventId,
				monitorRid: batch.monitorRid,
				status: batch.cancelled ? "CANCELLED" : failed ? "FAILED" : "COMPLETED",
				numTotal: batch.total,
				numProcessed: batch.cancelled ? 0 : batch.total,
				numSucceeded: batch.cancelled || failed ? 0 : batch.total,
				numFailed: failed ? batch.total : 0,
			};
			if (batchRoute[1] === "batchExecutionEvents") {
				const events = (monitorEvents.get(batch.monitorRid) ?? []).filter(
					(event) => event.eventId === eventId,
				);
				return json({ events, values: events, nextPageToken: null });
			}
			return json(summary);
		}
		const liveEvaluation = path.match(
			/^\/registry\/v0\/monitors-getLiveEvaluationInformation\/([^/]+)$/,
		);
		if (ctx.method === "GET" && liveEvaluation) {
			const objectSetRid = decodeURIComponent(liveEvaluation[1]);
			const known = (await currentRids(objectSetRid)) !== undefined;
			return json({
				objectSetRid,
				canEvaluateLive: known,
				isLiveEvaluationSupported: known,
				reason: known ? null : "OBJECT_SET_NOT_FOUND",
			});
		}
		const status = path.match(
			/^\/registry\/v0\/monitors-getMonitorStatus\/([^/]+)$/,
		);
		if (ctx.method === "GET" && status) {
			const value = monitorStatus(decodeURIComponent(status[1]));
			if (!value) return missing();
			return json(value);
		}
		const affected = path.match(
			/^\/registry\/v0\/getNextExecutionAffectedObjects\/([^/]+)$/,
		);
		if (ctx.method === "GET" && affected) {
			const rid = decodeURIComponent(affected[1]);
			if (!monitors.has(rid)) return missing();
			const values = affectedPayload(await pendingAffected(rid));
			return json({ affectedObjects: values, values, nextPageToken: null });
		}
		const mute = path.match(
			/^\/registry\/v0\/monitors-(muteForSelf|unmuteForSelf)\/([^/]+)$/,
		);
		if (ctx.method === "GET" && mute) {
			const entry = monitors.get(decodeURIComponent(mute[2]));
			if (!entry) return missing();
			if (mute[1] === "muteForSelf") entry.mutedBy.add(currentUser().id);
			else entry.mutedBy.delete(currentUser().id);
			saveMonitors();
			return json(monitorStatus(decodeURIComponent(mute[2])));
		}
		const muteForOther = path.match(
			/^\/registry\/v0\/monitors-muteOnBehalfOf\/([^/]+)$/,
		);
		if (ctx.method === "POST" && muteForOther) {
			const entry = monitors.get(decodeURIComponent(muteForOther[1]));
			if (!entry) return missing();
			const body = await ctx.body();
			const userId = String(body.userId ?? body.userRid ?? body.onBehalfOf ?? currentUser().id);
			entry.mutedBy.add(userId);
			saveMonitors();
			return new Response(null, { status: 204 });
		}
		if (
			ctx.method === "POST" &&
			path === "/registry/v0/monitors/latest-events"
		) {
			const rids = bodyRids(await ctx.body());
			const values = (rids.length ? rids : readableKeys(access))
				.map((rid) => monitorEvents.get(rid)?.at(-1))
				.filter(Boolean);
			return json(page(values));
		}
		const effectLogs = path.match(
			/^\/registry\/v0\/monitors\/([^/]+)\/events\/([^/]+)\/effect-logs$/,
		);
		if (ctx.method === "PUT" && effectLogs) {
			const rid = decodeURIComponent(effectLogs[1]);
			if (!monitors.has(rid)) return missing();
			const eventId = decodeURIComponent(effectLogs[2]);
			const event = monitorEvents.get(rid)?.find((value) => value.eventId === eventId);
			if (!event) return missing("MonitorEvent");
			const logs = (event.effects ?? []).flatMap((run) =>
				(run.executions.length ? run.executions : [{ input: {}, error: run.error }]).map(
					(execution) => ({
						effectId: run.effectId,
						effectType: run.effectType,
						status: run.status,
						startTime: run.startedAt,
						endTime: run.completedAt,
						inputs: execution.input,
						output: "output" in execution ? (execution.output ?? null) : null,
						result:
							run.status === "SKIPPED"
								? { type: "skipped", skipped: {} }
								: "error" in execution && execution.error
									? {
											type: "failed",
											failed: { safeMessage: execution.error, unsafeMessage: execution.error },
										}
									: { type: "succeeded", succeeded: {} },
					}),
				),
			);
			return json({ logs, values: logs, nextPageToken: null });
		}
		const match = path.match(/^\/registry\/v0\/monitors\/([^/]+)(?:\/(.*))?$/);
		if (match) {
			const rid = decodeURIComponent(match[1]);
			const suffix = match[2] ?? "";
			const supported =
				(ctx.method === "GET" && /^(published|versions(?:\/[^/]+)?)$/.test(suffix)) ||
				(ctx.method === "POST" &&
					(suffix === "" || /^versions\/[^/]+\/publish$/.test(suffix)));
			if (!supported) return undefined;
			const entry = monitors.get(rid);
			if (!entry) return missing();
			if (ctx.method === "POST" && suffix === "") {
				const body = await ctx.body();
				const branch = body.metadata
					? branchKey(body.metadata.branchRid)
					: branchOf(latestVersion(entry));
				const previous = latestFor(entry, branch);
				const branchRid =
					body.metadata?.branchRid ??
					(branchOf(previous) === branch || !latestOn(entry, MAIN_BRANCH)
						? previous.metadata.branchRid
						: undefined);
				const version = entry.versions.length + 1;
				entry.versions.push({
					name: body.name ?? previous.name,
					logic: body.logic ?? previous.logic,
					metadata: {
						...previous.metadata,
						...withoutIdentity(body.metadata),
						rid,
						version,
						branchRid,
						createdBy: previous.metadata.createdBy,
						owner: previous.metadata.owner,
						ownerRid: previous.metadata.ownerRid,
					},
					modifiedAt: new Date().toISOString(),
					modifiedBy: currentUser().id,
				});
				if (body.publishOnUpdate === true) publishOnBranch(entry, branch, version);
				await saveMonitors();
				if (body.publishOnUpdate === true && entry.published === version) runMonitor(rid, "publish");
				return json({
					locator: { rid, version, branchRid },
				});
			}
			if (suffix === "versions") {
				const history = historyOf(entry, branchKey(ctx.url.searchParams.get("branchRid"))).toReversed();
				const start = Math.max(0, Number.parseInt(ctx.url.searchParams.get("pageToken") ?? "0", 10) || 0);
				const size = Math.max(1, Math.min(1000, Number.parseInt(ctx.url.searchParams.get("pageSize") ?? "100", 10) || 100));
				return json({
					entries: history.slice(start, start + size).map((monitor) => ({
						monitorVersionData: wireMonitor(monitor),
						modifiedAt: monitor.modifiedAt ?? monitor.metadata.createdAt,
						modifiedBy: monitor.modifiedBy ?? monitor.metadata.createdBy,
					})),
					nextPageToken: start + size < history.length ? String(start + size) : null,
				});
			}
			if (suffix === "published" || suffix.startsWith("versions/")) {
				const version = Number(suffix.split("/")[1]);
				const monitor =
					suffix === "published"
						? publishedFor(entry, branchKey(ctx.url.searchParams.get("branchRid")))
						: entry.versions.find((value) => value.metadata.version === version);
				if (!monitor) return missing("MonitorVersion");
				if (ctx.method === "POST") {
					entry.published = version;
					saveMonitors();
					runMonitor(rid, "publish");
					return new Response(null, { status: 204 });
				}
				return json({ monitor: wireMonitor(monitor), locator: locator(monitor) });
			}
			return undefined;
		}
		const disable = path.match(
			/^\/registry\/v0\/(disable|take-ownership|take-ownership-v2)\/([^/]+)$/,
		);
		if (ctx.method === "POST" && disable) {
			const entry = monitors.get(decodeURIComponent(disable[2]));
			if (!entry) return missing();
			const body = await ctx.body();
			if (disable[1] === "disable") {
				const branch = branchKey(body.branchRid ?? ctx.url.searchParams.get("branchRid"));
				for (const monitor of editableOn(entry, branch))
					monitor.metadata.disabled = {
						isDisabledIndefinitely: body.disable === true,
					};
			} else takeOwnership(entry);
			saveMonitors();
			return new Response(null, { status: 204 });
		}
		if (ctx.method === "POST" && path === "/registry/v0/all-branches-bulk") {
			const rids = bodyRids(await ctx.body());
			const results = Object.fromEntries(
				rids.flatMap((rid) => {
					const entry = monitors.get(rid);
					return entry ? [[rid, branchesOf(entry)]] : [];
				}),
			);
			return json({ results, branches: Object.values(results).flat(), values: results });
		}
		if (ctx.method === "POST" && path === "/registry/v0/bulk-take-ownership") {
			const body = await ctx.body();
			const rids = manageRids(body);
			for (const rid of rids) {
				const entry = monitors.get(rid);
				if (entry) takeOwnership(entry);
			}
			saveMonitors();
			return json({ monitorRids: rids.filter((rid) => monitors.has(rid)), values: rids });
		}
		if (ctx.method === "POST" && path === "/registry/v0/bulk-update-references") {
			const body = await ctx.body();
			const rids = [...new Set(rawBodyRids(body))];
			const failure = (type: string) => ({ type: "failure", failure: { type, [type]: {} } });
			const responses: Record<string, unknown> = {};
			for (const rid of rids) {
				const entry = monitors.get(rid);
				if (!entry || !access.read(rid)) {
					responses[rid] = failure("notFound");
					continue;
				}
				if (!access.manage(rid)) {
					responses[rid] = failure("permissionDenied");
					continue;
				}
				const strategies = body.functionReplacementStrategies ?? {};
				const replace = (value: unknown): unknown => {
					if (Array.isArray(value)) return value.map(replace);
					if (!value || typeof value !== "object") return value;
					const record = value as Record<string, unknown>;
					const functionRid = String(record.functionRid ?? record.rid ?? "");
					const strategy = strategies[functionRid];
					return Object.fromEntries(
						Object.entries(record).map(([key, child]) => [
							key,
							(key === "version" || key === "functionVersion") && strategy?.type === "targetVersion"
								? strategy.targetVersion
								: replace(child),
						]),
					);
				};
				const referencing = ({ logic, metadata }: Monitor) =>
					JSON.stringify([logic, metadata.subscribers, metadata.scopedTokenEffects]);
				const branch = branchKey(body.branch);
				const source = latestFor(entry, branch);
				const candidates = latestOn(entry, branch) ? editableOn(entry, branch) : [source];
				const outdated = candidates.some(
					(monitor) => JSON.stringify(replace(JSON.parse(referencing(monitor)))) !== referencing(monitor),
				);
				if (!outdated) {
					responses[rid] = { type: "noChange", noChange: {} };
					continue;
				}
				for (const monitor of editableOn(entry, branch)) {
					monitor.logic = replace(monitor.logic);
					monitor.metadata.subscribers = replace(monitor.metadata.subscribers);
					monitor.metadata.scopedTokenEffects = replace(monitor.metadata.scopedTokenEffects);
					monitor.metadata.references = {
						functionReplacementStrategies: strategies,
						branch: body.branch ?? null,
						updatedAt: new Date().toISOString(),
					};
				}
				responses[rid] = { type: "success", success: {} };
			}
			saveMonitors();
			return json({ monitorUpdateResponses: responses });
		}
		if (ctx.method === "POST" && path === "/registry/v0/rebase-automation") {
			const body = await ctx.body();
			const rid = String(body.monitorRid ?? "");
			const entry = monitors.get(rid);
			if (!entry) return missing();
			const branchRid = String(body.branchRid ?? "master");
			const branch = [...entry.versions]
				.reverse()
				.find((monitor) => String(monitor.metadata.branchRid ?? "master") === branchRid);
			const main = [...entry.versions]
				.reverse()
				.find((monitor) => String(monitor.metadata.branchRid ?? "master") === "master");
			if (!branch || !main) return missing("MonitorVersion");
			if (body.rebasingStrategy?.type === "useLatestFromMain") {
				const version = entry.versions.length + 1;
				entry.versions.push({
					...structuredClone(main),
					metadata: { ...structuredClone(main.metadata), rid, version, branchRid, rebasedFromVersion: main.metadata.version },
					modifiedAt: new Date().toISOString(),
					modifiedBy: currentUser().id,
				});
				if (entry.publishedByBranch?.[branchRid] !== undefined) publishOnBranch(entry, branchRid, version);
			} else if (body.rebasingStrategy?.type === "keepExistingVersionOnBranch") {
				branch.metadata.rebasedAt = new Date().toISOString();
				branch.metadata.rebasedFromVersion = main.metadata.version;
			} else {
				return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, { status: 400 });
			}
			saveMonitors();
			return new Response(null, { status: 204 });
		}
		if (ctx.method === "POST" && path === "/registry/v0/get-automation-changes") {
			const body = await ctx.body();
			const rid = String(body.monitorRid ?? "");
			const entry = monitors.get(rid);
			if (!entry) return missing();
			const branchRid = String(body.branchRid ?? "master");
			const main = latestOn(entry, MAIN_BRANCH);
			const branch = latestOn(entry, branchRid);
			const cutAt = entry.versions.find((monitor) => branchOf(monitor) === branchRid)?.metadata.version ?? 0;
			const baseVersion =
				branch?.metadata.rebasedFromVersion ??
				entry.versions.findLast(
					(monitor) => branchOf(monitor) === MAIN_BRANCH && monitor.metadata.version < cutAt,
				)?.metadata.version;
			const base = entry.versions.find((monitor) => monitor.metadata.version === baseVersion);
			const changes = branchRid !== MAIN_BRANCH && main && branch && base && (main.name !== base.name || JSON.stringify(main.logic) !== JSON.stringify(base.logic))
				? [{ type: "monitorChanged", monitorChanged: { fromVersion: base.metadata.version, toVersion: main.metadata.version } }]
				: [];
			return json({ changes, values: changes });
		}
		if (ctx.method === "POST" && path === "/registry/v0/get-monitor-inputs") {
			const body = await ctx.body();
			const rid = String(body.monitorRid ?? body.rid ?? "");
			const entry = monitors.get(rid);
			if (!entry) return missing();
			const inputs = monitorInputs(publishedVersion(entry));
			return json({ inputs, values: inputs });
		}
		if (
			ctx.method === "POST" &&
			path === "/registry/v0/get-streaming-timeseries-monitor-group"
		) {
			const body = await ctx.body();
			const requested = new Set(bodyRids(body));
			const values = [...monitors.entries()].flatMap(([rid, entry]) => {
				if (requested.size && !requested.has(rid)) return [];
				if (!access.read(rid)) return [];
				const monitor = publishedVersion(entry);
				const configuration = monitor.metadata.timeseriesJobConfiguration;
				return tsLogicOf(monitor.logic) || configuration
					? [{ monitorRid: rid, configuration: configuration ?? null }]
					: [];
			});
			return json({ monitors: values, values });
		}
		const branches = path.match(/^\/registry\/v0\/all-branches\/([^/]+)$/);
		if (ctx.method === "GET" && branches) {
			const entry = monitors.get(decodeURIComponent(branches[1]));
			if (!entry) return missing();
			const values = branchesOf(entry);
			return json({ branches: values, values });
		}
		const timeSeries = path.match(
			/^\/registry\/v0\/update-timeseries-job-configuration(?:-v2)?\/([^/]+)$/,
		);
		if (ctx.method === "POST" && timeSeries) {
			const entry = monitors.get(decodeURIComponent(timeSeries[1]));
			if (!entry) return missing();
			const configuration = await ctx.body();
			for (const monitor of editableOn(entry, MAIN_BRANCH))
				monitor.metadata.timeseriesJobConfiguration = configuration;
			saveMonitors();
			return new Response(null, { status: 204 });
		}
		return undefined;
	},
} satisfies Service;
