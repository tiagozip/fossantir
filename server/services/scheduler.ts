import { demoData, onDemoPurge } from "../lib/demo-data";
import { conjureErrorResponse } from "../lib/conjure";
import { kvGet, kvSet } from "../db";
import { visibilityFor, writableSet } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { nextRunTimes, validateCron, validTimeZone } from "../lib/cron";
import {
	branches,
	byRid,
	me,
	onTransactionCommit,
	resources,
	txnsOf,
} from "../lib/store";
import { json, type Service } from "../router";
import { startRun } from "./build2";
import { pathOf } from "./compass";
import { buildHooks } from "./pipeline-executor";

type Selection = {
	type: string;
	single?: { datasetRid: string; isRequired?: boolean };
	upstream?: { datasetRids: string[]; datasetRidsToIgnore?: string[] };
	connecting?: {
		upstreamDatasetRids: string[];
		downstreamDatasetRids: string[];
		datasetRidsToIgnore?: string[];
	};
	historical?: { jobSpecRid: string; datasetRids?: string[] };
};
type EventTarget = { datasetRid?: string; branch?: string };
type TriggerEvent = {
	type: string;
	jobSpecPut?: EventTarget;
	transactionCommitted?: EventTarget;
	jobSucceeded?: EventTarget;
	mediaSetUpdated?: { mediaSetRid: string; branch?: string };
	tableUpdated?: { tableRid: string; branch?: string };
	scheduledRunSucceeded?: { scheduleRid: string };
	scheduledRunFailed?: { scheduleRid: string };
};
type Trigger = {
	type: string;
	time?: { time: { cronExpression: string; timeZone: string } };
	event?: { event: TriggerEvent };
	and?: { triggers: Trigger[] };
	or?: { triggers: Trigger[] };
	never?: Record<string, never>;
};
type Action = {
	type: string;
	runBuild: {
		branch: string;
		jobSpecSelections: Selection[];
		disableNotifications: boolean;
		branchFallbacks: string[];
		forceBuild: boolean;
		retryBackoffDuration: unknown;
		numJobAttempts: number | null;
		abortOnFailure?: boolean;
		exceededDurationMode?: { type: string } | null;
	};
};
type Schedule = {
	rid: string;
	versionRid: string;
	name: string;
	description: string;
	enabled: boolean;
	enabledReason: string;
	attribution: { userId: string; time: string };
	creatorAttribution: { userId: string; time: string };
	enabledAttribution: { userId: string; time: string };
	expired: boolean;
	expirationAttribution: { userId: string; time: string };
	projectRids: string[];
	tokenMode: string;
	trigger: Trigger;
	action: Action;
	triggerAfterSuccessfulRun?: boolean;
	jitterOnInstall?: boolean;
};

const created = { userId: me.id, time: "2026-11-13T09:00:00.000Z" };
const schedules: Schedule[] = !demoData() ? [] : [
	{
		rid: "ri.scheduler.main.schedule.demo-orders",
		versionRid: "ri.scheduler.main.schedule-version.demo-orders-v1",
		name: "Orders daily refresh",
		description: "Paused demo schedule for the orders dataset.",
		enabled: false,
		enabledReason: "USER_ACTION",
		attribution: created,
		creatorAttribution: created,
		enabledAttribution: created,
		expired: false,
		expirationAttribution: created,
		projectRids: resources
			.filter((r) => r.type === "compass-project")
			.map((r) => r.rid),
		tokenMode: "USER_TOKEN",
		trigger: {
			type: "time",
			time: { time: { cronExpression: "0 0 9 * * ?", timeZone: "UTC" } },
		},
		action: {
			type: "runBuild",
			runBuild: {
				branch: "master",
				jobSpecSelections: [
					{
						type: "single",
						single: { datasetRid: "ri.foundry.main.dataset.orders" },
					},
				],
				disableNotifications: true,
				branchFallbacks: [],
				forceBuild: false,
				retryBackoffDuration: null,
				numJobAttempts: null,
			},
		},
	},
	{
		rid: "ri.scheduler.main.schedule.demo-products",
		versionRid: "ri.scheduler.main.schedule-version.demo-products-v1",
		name: "Products daily refresh",
		description: "Demo schedule for the products dataset.",
		enabled: true,
		enabledReason: "USER_ACTION",
		attribution: created,
		creatorAttribution: created,
		enabledAttribution: created,
		expired: false,
		expirationAttribution: created,
		projectRids: resources
			.filter((r) => r.type === "compass-project")
			.map((r) => r.rid),
		tokenMode: "USER_TOKEN",
		trigger: {
			type: "time",
			time: { time: { cronExpression: "0 30 6 * * ?", timeZone: "UTC" } },
		},
		action: {
			type: "runBuild",
			runBuild: {
				branch: "master",
				jobSpecSelections: [
					{
						type: "single",
						single: { datasetRid: "ri.foundry.main.dataset.products" },
					},
				],
				disableNotifications: true,
				branchFallbacks: [],
				forceBuild: false,
				retryBackoffDuration: null,
				numJobAttempts: null,
			},
		},
	},
];

const demoRunRecords = [
	{
		rid: "ri.scheduler.main.run.demo-products-seed",
		scheduleRid: "ri.scheduler.main.schedule.demo-products",
		scheduleVersionRid: "ri.scheduler.main.schedule-version.demo-products-v1",
		time: "2026-11-13T06:30:00.000Z",
		buildRid: "ri.foundry.main.build.products-seed",
	},
];

type Attribution = typeof created;
type ScheduleRequest = Schedule & { expectedVersionRidToReplace?: string };
type ScheduleState = {
	deleted: string[];
	enabled: Record<
		string,
		{ enabled: boolean; enabledAttribution: Attribution }
	>;
	saved?: Record<string, Schedule>;
	versions?: Record<string, Schedule>;
	satisfiedTriggers?: Record<string, string[]>;
};
type RunRecord = {
	deploymentRid?: string;
	deploymentParameters?: unknown[];
	rid: string;
	scheduleRid: string;
	time: string;
	buildRid: string;
	scheduleVersionRid?: string;
	status?: "SUCCEEDED" | "FAILED";
	message?: string;
	fulfilled?: Trigger[];
	userId?: string;
};

const state = (await kvGet<ScheduleState>("scheduler", "schedule-state")) ?? {
	deleted: [],
	enabled: {},
};
state.saved ??= {};
state.versions ??= {};
const saved = state.saved;
const versions = state.versions;
state.satisfiedTriggers ??= {};
const runRecords = (await kvGet<RunRecord[]>("scheduler", "runs")) ?? [];
for (const record of demoData() ? demoRunRecords : [])
	if (!runRecords.some((run) => run.rid === record.rid))
		runRecords.push(record);
const recentRunLimit = 10;

for (const rid of state.deleted) {
	const index = schedules.findIndex((s) => s.rid === rid);
	if (index >= 0) schedules.splice(index, 1);
}
for (const [index, schedule] of schedules.entries())
	if (saved[schedule.rid]) schedules[index] = saved[schedule.rid];
for (const schedule of Object.values(saved))
	if (
		!state.deleted.includes(schedule.rid) &&
		!schedules.some((s) => s.rid === schedule.rid)
	)
		schedules.push(schedule);
for (const schedule of schedules) {
	const override = state.enabled[schedule.rid];
	if (!override) continue;
	schedule.enabled = override.enabled;
	schedule.enabledAttribution = override.enabledAttribution;
}

const saveState = () => kvSet("scheduler", "schedule-state", state);
const saveRuns = () => kvSet("scheduler", "runs", runRecords);

const runsOf = (scheduleRid: string) =>
	runRecords.filter((run) => run.scheduleRid === scheduleRid).reverse();

const runView = (run: RunRecord) => {
	const failed = run.status === "FAILED";
	const message = run.message ?? "Build failed";
	return {
		__typename: "ScheduleRun",
		rid: run.rid,
		_id: run.rid,
		scheduleRid: run.scheduleRid,
		scheduleVersionRid:
			run.scheduleVersionRid ??
			schedules.find((s) => s.rid === run.scheduleRid)?.versionRid,
		time: run.time,
		attribution: { __typename: "Attribution", time: run.time },
		reason: run.fulfilled
			? {
					type: "conditionallyTriggered",
					conditionallyTriggered: {
						fulfilledConditionsV2: run.fulfilled.map(triggerView),
					},
				}
			: { type: "userTriggered", userTriggered: { userId: run.userId ?? me.id } },
		result: failed
			? {
					__typename: "ScheduleRunResult_Failed",
					type: "failed",
					failed: { message },
					message,
				}
			: {
					__typename: "ScheduleRunResult_Succeeded",
					type: "succeeded",
					succeeded: { resultRid: run.buildRid },
					build: {
						__typename: "Build",
						rid: run.buildRid,
						_id: run.buildRid,
						status: "SUCCEEDED",
						started: { time: run.time },
						finishedAt: run.time,
					},
				},
	};
};

const buildDatasetsOf = (action: Action) => {
	const out = new Set<string>();
	for (const selection of action.runBuild.jobSpecSelections) {
		if (selection.single) out.add(selection.single.datasetRid);
		for (const rid of selection.upstream?.datasetRids ?? []) out.add(rid);
		for (const rid of selection.connecting?.downstreamDatasetRids ?? [])
			out.add(rid);
		for (const rid of selection.historical?.datasetRids ?? []) out.add(rid);
	}
	return [...out];
};

const inputDatasetsOf = (action: Action) => [
	...new Set(
		action.runBuild.jobSpecSelections.flatMap(
			(selection) => selection.connecting?.upstreamDatasetRids ?? [],
		),
	),
];

const affectedDatasetsOf = (action: Action) => [
	...new Set([...buildDatasetsOf(action), ...inputDatasetsOf(action)]),
];

const branchFor = (datasetRid: string, action: Action) =>
	[action.runBuild.branch, ...action.runBuild.branchFallbacks].find((id) =>
		branches.some((b) => b.datasetRid === datasetRid && b.id === id),
	) ?? action.runBuild.branch;

const runSchedule = async (
	schedule: Schedule,
	actionOverride?: Partial<Action["runBuild"]>,
	fulfilled?: Trigger[],
	userId = currentUser().id,
	deployment?: { deploymentRid: string; deploymentParameters: unknown[] },
) => {
	const action: Action = actionOverride
		? {
				...schedule.action,
				runBuild: { ...schedule.action.runBuild, ...actionOverride },
			}
		: schedule.action;
	const targets = buildDatasetsOf(action);
	const builds = [];
	for (const datasetRid of targets)
		builds.push(await startRun(datasetRid, branchFor(datasetRid, action)));
	const [build] = builds;
	if (!build) return undefined;
	const failed = builds.find((item) => item.status === "FAILED");
	const run: RunRecord = {
		...deployment,
		rid: `ri.scheduler.main.run.${crypto.randomUUID()}`,
		scheduleRid: schedule.rid,
		scheduleVersionRid: schedule.versionRid,
		time: new Date().toISOString(),
		buildRid: (failed ?? build).buildRid,
		status: failed ? "FAILED" : "SUCCEEDED",
		message: failed?.error,
		fulfilled,
		userId,
	};
	runRecords.push(run);
	await saveRuns();
	return { ...run, builds };
};

const attribution = (value: typeof created) => ({
	__typename: "Attribution",
	...value,
	user: {
		__typename: "User",
		id: value.userId,
		fullName: me.displayName,
		_id: value.userId,
	},
});

const resourceView = (rid: string) => {
	const found = byRid(rid);
	return {
		__typename: "Resource",
		rid,
		_id: rid,
		metadata: {
			__typename: "ResourceMetadata",
			rid,
			_id: rid,
			name: found?.name ?? rid,
			path: found ? pathOf(found) : "",
			type: {
				__typename: "ResourceType",
				name: found?.type ?? "dataset",
				iconName: "dataset",
			},
		},
	};
};

const resourceRef = (rid: string) => ({
	__typename: "Resource",
	_id: rid,
	resource: {
		__typename: "Dataset",
		...resourceView(rid),
	},
});

const selectionView = (selection: Selection) => {
	if (selection.upstream)
		return {
			__typename: "UpstreamJobSpecSelection",
			resourcesV2: selection.upstream.datasetRids.map(resourceRef),
			resourcesToIgnoreV2: (selection.upstream.datasetRidsToIgnore ?? []).map(
				resourceRef,
			),
		};
	if (selection.connecting)
		return {
			__typename: "ConnectingJobSpecSelection",
			upstreamResourcesV2:
				selection.connecting.upstreamDatasetRids.map(resourceRef),
			downstreamResourcesV2:
				selection.connecting.downstreamDatasetRids.map(resourceRef),
			resourcesToIgnoreV2: (selection.connecting.datasetRidsToIgnore ?? []).map(
				resourceRef,
			),
		};
	if (selection.historical)
		return {
			__typename: "HistoricalJobSpecSelection",
			jobSpecRid: selection.historical.jobSpecRid,
			datasets: (selection.historical.datasetRids ?? []).map(resourceRef),
		};
	return {
		__typename: "SingleJobSpecSelection",
		resourceV2: resourceRef(selection.single?.datasetRid ?? ""),
	};
};

const scheduleStub = (rid: string) => ({
	__typename: "Schedule",
	rid,
	_id: rid,
	name: schedules.find((item) => item.rid === rid)?.name ?? rid,
});

const eventView = (event: TriggerEvent) => {
	const target =
		event.transactionCommitted ?? event.jobSpecPut ?? event.jobSucceeded;
	if (target?.datasetRid)
		return {
			__typename: "ResourceOnBranchTriggerEvent",
			resource: {
				__typename: "ResourceOnBranch",
				_id: `${target.datasetRid}:${target.branch ?? "master"}`,
				resource: resourceView(target.datasetRid),
				branchName: target.branch ?? "master",
			},
		};
	if (event.scheduledRunSucceeded)
		return {
			__typename: "ScheduledRunSucceededTriggerEvent",
			schedule: scheduleStub(event.scheduledRunSucceeded.scheduleRid),
		};
	if (event.scheduledRunFailed)
		return {
			__typename: "ScheduledRunFailedTriggerEvent",
			schedule: scheduleStub(event.scheduledRunFailed.scheduleRid),
		};
	if (event.mediaSetUpdated)
		return {
			__typename: "MediaSetUpdatedTriggerEvent",
			mediaSet: {
				__typename: "MediaSetBranch",
				_id: event.mediaSetUpdated.mediaSetRid,
				branchName: event.mediaSetUpdated.branch ?? "master",
				mediaSet: resourceView(event.mediaSetUpdated.mediaSetRid),
			},
		};
	return { __typename: "UnknownTriggerEvent" };
};

const triggerView = (trigger: Trigger): Record<string, unknown> => {
	if (trigger.type === "time")
		return { __typename: "TimeTrigger", time: trigger.time?.time };
	if (trigger.type === "event" && trigger.event)
		return {
			__typename: "EventTrigger",
			event: eventView(trigger.event.event),
		};
	if (trigger.type === "and" || trigger.type === "or")
		return {
			__typename: trigger.type === "and" ? "AndTrigger" : "OrTrigger",
			triggers: (trigger[trigger.type]?.triggers ?? []).map(triggerView),
		};
	return { __typename: "NeverTrigger" };
};

export const scheduleDatasetRids = (scheduleRid: string) =>
	schedules
		.find((s) => s.rid === scheduleRid)
		?.action.runBuild.jobSpecSelections.map((j) => j.single.datasetRid) ?? [];

export type LintableSchedule = {
	rid: string;
	name: string;
	description: string;
	enabled: boolean;
	projectRids: string[];
	tokenMode: string;
	branch: string;
	forceBuild: boolean;
	numJobAttempts: number | null;
	abortOnFailure: boolean;
	exceededDurationModeEnabled: boolean;
	datasetRids: string[];
	recentRuns: { time: string; status: string }[];
	monthlyRuns: number;
};

const monthMs = 30 * 86400000;
const monthlyRunsOf = (schedule: Schedule, nowMs: number) => {
	if (isTimeOnly(schedule.trigger)) {
		const from = new Date(nowMs);
		const limit = nowMs + monthMs;
		const all = cronsOf(schedule.trigger).flatMap((entry) => {
			const cron = entry?.time;
			if (!cron || validateCron(cron.cronExpression)) return [];
			return nextRunTimes(cron.cronExpression, cron.timeZone, 200, from);
		});
		return all.filter((time) => time.getTime() <= limit).length;
	}
	return runsOf(schedule.rid).filter(
		(run) => nowMs - Date.parse(run.time) <= monthMs,
	).length;
};

export const lintableSchedules = (nowMs = Date.now()): LintableSchedule[] =>
	schedules.map((schedule) => ({
		monthlyRuns: monthlyRunsOf(schedule, nowMs),
		rid: schedule.rid,
		name: schedule.name,
		description: schedule.description,
		enabled: schedule.enabled,
		projectRids: [...schedule.projectRids],
		tokenMode: schedule.tokenMode,
		branch: schedule.action.runBuild.branch,
		forceBuild: schedule.action.runBuild.forceBuild,
		numJobAttempts: schedule.action.runBuild.numJobAttempts,
		abortOnFailure: schedule.action.runBuild.abortOnFailure ?? false,
		exceededDurationModeEnabled: Boolean(
			schedule.action.runBuild.exceededDurationMode,
		),
		datasetRids: buildDatasetsOf(schedule.action),
		recentRuns: runsOf(schedule.rid).map((run) => ({
			time: run.time,
			status: run.status ?? "SUCCEEDED",
		})),
	}));

export type SchedulePatch = {
	forceBuild?: boolean;
	numJobAttempts?: number | null;
	tokenMode?: string;
	enabled?: boolean;
};

export const patchSchedule = (rid: string, patch: SchedulePatch) => {
	const index = schedules.findIndex((s) => s.rid === rid);
	if (index < 0) return false;
	const current = schedules[index];
	const settings =
		patch.forceBuild !== undefined ||
		patch.numJobAttempts !== undefined ||
		patch.tokenMode !== undefined;
	const next: Schedule = settings
		? {
				...current,
				versionRid: `ri.scheduler.main.schedule-version.${crypto.randomUUID()}`,
				attribution: { userId: me.id, time: new Date().toISOString() },
				tokenMode: patch.tokenMode ?? current.tokenMode,
				action: {
					...current.action,
					runBuild: {
						...current.action.runBuild,
						forceBuild:
							patch.forceBuild ?? current.action.runBuild.forceBuild,
						numJobAttempts:
							patch.numJobAttempts === undefined
								? current.action.runBuild.numJobAttempts
								: patch.numJobAttempts,
					},
				},
			}
		: { ...current };
	if (settings) {
		versions[current.versionRid] ??= structuredClone(current);
		versions[next.versionRid] = structuredClone(next);
	}
	if (patch.enabled !== undefined) {
		next.enabled = patch.enabled;
		next.enabledAttribution = {
			userId: me.id,
			time: new Date().toISOString(),
		};
		state.enabled[rid] = {
			enabled: next.enabled,
			enabledAttribution: next.enabledAttribution,
		};
	}
	schedules[index] = next;
	saved[rid] = next;
	void saveState();
	return true;
};

export const searchSchedules = (args: Record<string, unknown>, candidates = schedules) => {
	const filter = args.filter as
		| {
				userIds?: string[];
				affectedProjects?: string[];
				affectedDatasets?: { datasetRid: string; branchName?: string }[];
				buildDatasets?: { datasetRid: string; branchName?: string }[];
		  }
		| undefined;
	const post = args.postFilter as
		| { nameOrRid?: string; enabled?: boolean; tokenMode?: string }
		| undefined;
	const sort = (
		args.sort as { direction: string; type: string }[] | undefined
	)?.[0];
	const matching = candidates
		.filter((s) => {
			const matches: boolean[] = [];
			if (filter?.userIds?.length)
				matches.push(filter.userIds.includes(s.attribution.userId));
			if (filter?.affectedProjects?.length)
				matches.push(
					s.projectRids.some((rid) => filter.affectedProjects?.includes(rid)),
				);
			if (filter?.buildDatasets?.length)
				matches.push(
					filter.buildDatasets.some(
						(d) =>
							buildDatasetsOf(s.action).includes(d.datasetRid) &&
							(!d.branchName || d.branchName === s.action.runBuild.branch),
					),
				);
			if (filter?.affectedDatasets?.length)
				matches.push(
					filter.affectedDatasets.some(
						(d) =>
							affectedDatasetsOf(s.action).includes(d.datasetRid) &&
							(!d.branchName || d.branchName === s.action.runBuild.branch),
					),
				);
			if (
				matches.length &&
				!(args.filterType === "AND"
					? matches.every(Boolean)
					: matches.some(Boolean))
			)
				return false;
			if (post?.enabled !== undefined && post.enabled !== s.enabled)
				return false;
			if (post?.tokenMode && post.tokenMode !== s.tokenMode) return false;
			return (
				!post?.nameOrRid ||
				`${s.name} ${s.rid}`
					.toLowerCase()
					.includes(post.nameOrRid.toLowerCase())
			);
		})
		.sort((a, b) => {
			const order =
				sort?.type === "NAME"
					? a.name.localeCompare(b.name)
					: sort?.type === "CREATED_DATE"
						? a.creatorAttribution.time.localeCompare(b.creatorAttribution.time)
						: sort?.type === "LAST_RAN_DATE" || sort?.type === "EXPIRATION_DATE"
							? 0
							: a.attribution.time.localeCompare(b.attribution.time);
			return sort?.direction === "DESCENDING" ? -order : order;
		});
	const offset = Math.max(0, Number(args.pageToken) || 0);
	const size = Math.min(100, Math.max(1, Number(args.pageSize) || 10));
	return {
		__typename: "SchedulePage",
		totalNumberOfResultsV2: matching.length,
		nextPageToken:
			offset + size < matching.length ? String(offset + size) : null,
		values: matching.slice(offset, offset + size).map((s) => ({
			__typename: "Schedule",
			...s,
			_id: s.rid,
			creatorAttribution: attribution(s.creatorAttribution),
			enabledAttribution: attribution(s.enabledAttribution),
			latestVersion: {
				__typename: "ScheduleVersion",
				_id: s.versionRid,
				created: attribution(s.attribution),
				trigger: triggerView(s.trigger),
				action: {
					__typename: "RunBuildScheduleAction",
					branch: s.action.runBuild.branch,
					jobSpecSelections:
						s.action.runBuild.jobSpecSelections.map(selectionView),
				},
				projectRids: s.projectRids,
				tokenMode: s.tokenMode,
			},
			recentRuns: runsOf(s.rid).slice(0, recentRunLimit).map(runView),
			permissions: {
				__typename: "SchedulePermissions",
				canEditSchedule: true,
				canDeleteSchedule: true,
			},
			healthChecks: [],
			monitorRules: [],
		})),
	};
};

const scheduleRunsByResult = (buildIds: unknown, visible: (run: RunRecord) => boolean) => {
	if (!Array.isArray(buildIds)) return {};
	return Object.fromEntries(
		buildIds.flatMap((buildId) => {
			const recorded = runRecords.findLast((run) => run.buildRid === buildId && visible(run));
			if (!recorded) return [];
			const schedule = schedules.find((s) => s.rid === recorded.scheduleRid);
			const versionRid = recorded.scheduleVersionRid ?? schedule?.versionRid;
			if (!versionRid) return [];
			return [
				[
					buildId,
					{
						scheduleRid: recorded.scheduleRid,
						scheduleVersionRid: versionRid,
					},
				],
			];
		}),
	);
};

export const scheduleRunForBuild = (buildRid: string) => {
	const recorded = runRecords.findLast((run) => run.buildRid === buildRid);
	if (!recorded) return null;
	const schedule =
		schedules.find((s) => s.rid === recorded.scheduleRid) ??
		saved[recorded.scheduleRid] ??
		(recorded.scheduleVersionRid
			? versions[recorded.scheduleVersionRid]
			: undefined);
	if (!schedule) return null;
	const versionRid = recorded.scheduleVersionRid ?? schedule.versionRid;
	return {
		__typename: "ScheduleRun",
		_id: recorded.rid,
		rid: recorded.rid,
		scheduleRid: schedule.rid,
		scheduleVersionRid: versionRid,
		scheduleVersion: {
			__typename: "ScheduleVersion",
			_id: versionRid,
			schedule: {
				__typename: "Schedule",
				_id: schedule.rid,
				rid: schedule.rid,
				name: schedule.name,
			},
		},
	};
};

const resolvePreview = (action: Action | undefined) => ({
	affectedDatasetRids: action?.runBuild ? buildDatasetsOf(action) : [],
	inputDatasetRids: action?.runBuild ? inputDatasetsOf(action) : [],
});

const conjureError = (
	status: number,
	errorName: string,
	errorCode: string,
	parameters: Record<string, unknown> = {},
) =>
	json(
		{
			errorName,
			errorCode,
			errorInstanceId: crypto.randomUUID(),
			parameters,
		},
		{ status },
	);

const cronsOf = (trigger: Trigger | undefined): Trigger["time"][] => {
	if (!trigger) return [];
	if (trigger.type === "time") return [trigger.time];
	if (trigger.type === "or")
		return (trigger.or?.triggers ?? []).flatMap(cronsOf);
	return [];
};

const isTimeOnly = (trigger: Trigger | undefined): boolean => {
	if (!trigger) return false;
	if (trigger.type === "time") return true;
	if (trigger.type === "or")
		return (
			(trigger.or?.triggers ?? []).length > 0 &&
			(trigger.or?.triggers ?? []).every(isTimeOnly)
		);
	return false;
};

const nextRunOf = (schedule: Schedule, from = new Date()) => {
	if (!schedule.enabled || schedule.expired || !isTimeOnly(schedule.trigger))
		return undefined;
	const candidates = cronsOf(schedule.trigger).flatMap((entry) => {
		const cron = entry?.time;
		if (!cron || validateCron(cron.cronExpression)) return [];
		return nextRunTimes(cron.cronExpression, cron.timeZone, 1, from);
	});
	return candidates.sort((a, b) => a.getTime() - b.getTime())[0];
};

const validateTrigger = (trigger: Trigger | undefined): string | undefined => {
	if (!trigger) return "trigger is required";
	if (trigger.type === "time") {
		const cron = trigger.time?.time;
		if (!cron) return "time trigger is missing its cron";
		const error = validateCron(cron.cronExpression);
		if (error) return error;
		if (!validTimeZone(cron.timeZone))
			return `unknown time zone ${cron.timeZone}`;
		return undefined;
	}
	if (trigger.type === "and" || trigger.type === "or") {
		for (const child of trigger[trigger.type]?.triggers ?? []) {
			const error = validateTrigger(child);
			if (error) return error;
		}
		return undefined;
	}
	if (trigger.type === "event") {
		return trigger.event?.event
			? undefined
			: "event trigger is missing its event";
	}
	return trigger.type === "never" ? undefined : "unknown trigger type";
};

const validateAction = (action: Action | undefined) => {
	const selections = action?.runBuild?.jobSpecSelections;
	if (action?.type !== "runBuild" || !Array.isArray(selections))
		return "only runBuild actions are supported";
	if (selections.length === 0)
		return "at least one job spec selection is required";
	for (const selection of selections) {
		const rids = buildDatasetsOf({
			...action,
			runBuild: { ...action.runBuild, jobSpecSelections: [selection] },
		});
		if (rids.length === 0 && !selection.historical)
			return "job spec selection has no datasets";
	}
	return undefined;
};

const eventKeys = [
	"jobSpecPut",
	"transactionCommitted",
	"jobSucceeded",
	"mediaSetUpdated",
	"tableUpdated",
	"scheduledRunSucceeded",
	"scheduledRunFailed",
] as const;

const eventsOf = (trigger: Trigger | undefined): TriggerEvent[] => {
	if (!trigger) return [];
	if (trigger.type === "event")
		return trigger.event?.event ? [trigger.event.event] : [];
	if (trigger.type === "and" || trigger.type === "or")
		return (trigger[trigger.type]?.triggers ?? []).flatMap(eventsOf);
	return [];
};

const sameEvent = (a: TriggerEvent, b: TriggerEvent) => {
	if (a.type !== b.type) return false;
	const key = eventKeys.find((item) => item === a.type);
	if (!key) return false;
	const left = (a[key] ?? {}) as Record<string, unknown>;
	const right = (b[key] ?? {}) as Record<string, unknown>;
	return Object.keys(left).every((field) => left[field] === right[field]);
};

const resolveSelection = (
	candidates: Schedule[],
	datasetRids: string[],
	pick: (action: Action) => string[],
	branches?: string[],
) =>
	candidates
		.filter(
			(schedule) =>
				!branches ||
				branches.length === 0 ||
				branches.includes(schedule.action.runBuild.branch),
		)
		.map((schedule) => ({
			schedule,
			datasets: pick(schedule.action).filter((item) =>
				datasetRids.includes(item),
			),
		}))
		.filter((entry) => entry.datasets.length > 0);

const normalizeAction = (action: Action): Action => ({
	type: "runBuild",
	runBuild: {
		branch: action.runBuild.branch,
		jobSpecSelections: action.runBuild.jobSpecSelections,
		disableNotifications: action.runBuild.disableNotifications ?? false,
		branchFallbacks: action.runBuild.branchFallbacks ?? [],
		forceBuild: action.runBuild.forceBuild ?? false,
		retryBackoffDuration: action.runBuild.retryBackoffDuration ?? null,
		numJobAttempts: action.runBuild.numJobAttempts ?? null,
		abortOnFailure: action.runBuild.abortOnFailure ?? false,
		exceededDurationMode: action.runBuild.exceededDurationMode ?? null,
	},
});

const versionOf = (versionRid: string) => {
	const found =
		schedules.find((s) => s.versionRid === versionRid) ?? versions[versionRid];
	return found ? { ...found, scheduleRid: found.rid } : undefined;
};

const stateOf = (schedule: Schedule) => {
	const next = nextRunOf(schedule);
	return {
		enabled: schedule.enabled,
		nextRunTime: next ? next.toISOString() : null,
	};
};

const notFound = (scheduleRid: string) =>
	json(
		{
			errorName: "Scheduler:ScheduleNotFound",
			errorCode: "NOT_FOUND",
			errorInstanceId: crypto.randomUUID(),
			parameters: { scheduleRid },
		},
		{ status: 404 },
	);

const keyOf = (trigger: Trigger) => JSON.stringify(trigger);

const evaluateTrigger = (
	scheduleRid: string,
	trigger: Trigger | undefined,
): boolean => {
	if (!trigger) return false;
	if (trigger.type === "time" || trigger.type === "event")
		return state.satisfiedTriggers?.[scheduleRid]?.includes(keyOf(trigger)) ?? false;
	const children = trigger[trigger.type as "and" | "or"]?.triggers ?? [];
	if (trigger.type === "or")
		return children.some((child) => evaluateTrigger(scheduleRid, child));
	if (trigger.type === "and")
		return (
			children.length > 0 &&
			children.every((child) => evaluateTrigger(scheduleRid, child))
		);
	return false;
};

const leavesOf = (trigger: Trigger | undefined): Trigger[] => {
	if (!trigger) return [];
	if (trigger.type === "time" || trigger.type === "event") return [trigger];
	if (trigger.type === "and" || trigger.type === "or")
		return (trigger[trigger.type]?.triggers ?? []).flatMap(leavesOf);
	return [];
};

const fulfilledOf = (schedule: Schedule) =>
	leavesOf(schedule.trigger).filter((leaf) =>
		state.satisfiedTriggers?.[schedule.rid]?.includes(keyOf(leaf)),
	);

const ancestors = (rid: string) => {
	const chain: string[] = [];
	let current = byRid(rid);
	while (current && !chain.includes(current.rid)) {
		chain.push(current.rid);
		current = current.parent ? byRid(current.parent) : undefined;
	}
	return chain;
};

const canManage = (schedule: Schedule) =>
	currentUser().isAdmin || schedule.attribution.userId === currentUser().id;

export const deploymentSchedule = (rid: string) => schedules.find((schedule) => schedule.rid === rid);
export const deploymentCanManage = canManage;
export const latestDeploymentRun = (rid: string) => {
	const run = runRecords.findLast((entry) => entry.deploymentRid === rid);
	return run ? runView(run) : null;
};
export const runDeploymentSchedule = async (schedule: Schedule, deploymentRid: string, deploymentParameters: unknown[], userId: string) => {
	const run = await runSchedule(schedule, undefined, undefined, userId, { deploymentRid, deploymentParameters });
	return run ? runView(run) : undefined;
};

const scopeErrors = (request: Pick<Schedule, "action" | "projectRids" | "tokenMode">) => {
	if (!request.tokenMode || request.tokenMode === "USER_TOKEN") return [];
	const projects = request.projectRids ?? [];
	return buildDatasetsOf(request.action).filter(
		(rid) => !ancestors(rid).some((ancestor) => projects.includes(ancestor)),
	).map((datasetRid) => ({ datasetRid, message: "Dataset is outside the schedule project scope" }));
};

const inScope = (schedule: Schedule) => {
	if (schedule.tokenMode === "USER_TOKEN" || schedule.projectRids.length === 0)
		return true;
	return buildDatasetsOf(schedule.action).every((rid) =>
		ancestors(rid).some((item) => schedule.projectRids.includes(item)),
	);
};

const blockedReason = (schedule: Schedule) => {
	if (!schedule.enabled) return "paused";
	if (schedule.expired) return "expired";
	if (!inScope(schedule)) return "out of scope";
	if (
		schedule.triggerAfterSuccessfulRun &&
		runsOf(schedule.rid).find((run) => run.status)?.status === "FAILED"
	)
		return "previous run failed";
	return undefined;
};

const firing = new Set<string>();

const fire = async (schedule: Schedule) => {
	if (firing.has(schedule.rid)) return;
	firing.add(schedule.rid);
	try {
		const fulfilled = fulfilledOf(schedule);
		if (state.satisfiedTriggers?.[schedule.rid]) {
			delete state.satisfiedTriggers[schedule.rid];
			await saveState();
		}
		if (blockedReason(schedule)) return;
		const run = await runSchedule(schedule, undefined, fulfilled);
		if (!run) return;
		for (const build of run.builds)
			if (build.status === "SUCCEEDED" && !build.transactionRid)
				await dispatch({
					type: "jobSucceeded",
					jobSucceeded: { datasetRid: build.datasetRid, branch: build.branch },
				});
		const outcome =
			run.status === "FAILED" ? "scheduledRunFailed" : "scheduledRunSucceeded";
		await dispatch({
			type: outcome,
			[outcome]: { scheduleRid: schedule.rid },
		});
	} catch {
		return;
	} finally {
		firing.delete(schedule.rid);
	}
};

const markSatisfied = (schedule: Schedule, matches: (leaf: Trigger) => boolean) => {
	const fresh = leavesOf(schedule.trigger).filter(
		(leaf) =>
			matches(leaf) &&
			!state.satisfiedTriggers?.[schedule.rid]?.includes(keyOf(leaf)),
	);
	if (fresh.length === 0) return false;
	state.satisfiedTriggers ??= {};
	state.satisfiedTriggers[schedule.rid] = [
		...(state.satisfiedTriggers[schedule.rid] ?? []),
		...fresh.map(keyOf),
	];
	return true;
};

const settle = async (schedule: Schedule, changed: boolean) => {
	if (evaluateTrigger(schedule.rid, schedule.trigger)) return fire(schedule);
	if (changed) await saveState();
};

export const dispatch = async (event: TriggerEvent) => {	for (const schedule of [...schedules]) {
		if (!schedule.enabled || schedule.expired) continue;
		const changed = markSatisfied(
			schedule,
			(leaf) =>
				leaf.type === "event" &&
				Boolean(leaf.event?.event) &&
				sameEvent(event, leaf.event.event),
		);
		await settle(schedule, changed);
	}
};

const evaluatedAt: Record<string, number> = {};

export const tickSchedules = async (now = new Date()) => {
	for (const schedule of [...schedules]) {
		const since = evaluatedAt[schedule.rid] ?? Date.parse(schedule.attribution.time);
		evaluatedAt[schedule.rid] = Math.max(since || 0, now.getTime());
		if (!schedule.enabled || schedule.expired) continue;
		const changed = markSatisfied(schedule, (leaf) => {
			const cron = leaf.type === "time" ? leaf.time?.time : undefined;
			if (!cron || validateCron(cron.cronExpression)) return false;
			const [next] = nextRunTimes(
				cron.cronExpression,
				cron.timeZone,
				1,
				new Date(Number.isNaN(since) ? now.getTime() : since),
			);
			return Boolean(next) && next.getTime() <= now.getTime();
		});
		await settle(schedule, changed);
	}
};

setInterval(() => void tickSchedules(), 15_000).unref();

const pendingBuilds = new Set<string>();

buildHooks.push(async (datasetRid, branch) => {
	pendingBuilds.add(`${datasetRid}\u0000${branch}`);
});

onTransactionCommit((datasetRid) => {
	const committed = txnsOf(datasetRid)
		.filter((txn) => txn.status === "COMMITTED")
		.at(-1);
	const branch = committed?.branchId ?? "master";
	void (async () => {
		await dispatch({
			type: "transactionCommitted",
			transactionCommitted: { datasetRid, branch },
		});
		if (!pendingBuilds.delete(`${datasetRid}\u0000${branch}`)) return;
		await dispatch({
			type: "jobSucceeded",
			jobSucceeded: { datasetRid, branch },
		});
	})();
});

const svc: Service = {
	name: "scheduler",
	prefix: "/scheduler/api",
	handle: async ({ path, method, url, body, req: httpRequest }) => {
		const rest = path.slice("/scheduler/api".length);
		const visible = await visibilityFor();
		const sees = (schedule: Schedule) => {
			const datasets = affectedDatasetsOf(schedule.action);
			return canManage(schedule) || !datasets.length || datasets.some(visible);
		};
		const seen = () => schedules.filter(sees);
		const runVisible = (run: RunRecord) => {
			const schedule = schedules.find((s) => s.rid === run.scheduleRid) ?? versions[run.scheduleVersionRid ?? ""];
			return schedule ? sees(schedule) : currentUser().isAdmin || run.userId === currentUser().id;
		};
		if (method === "POST" && ["/scheduler/search-schedules", "/scheduler/search-schedules-2"].includes(rest)) {
			return json(searchSchedules((await body()) ?? {}, seen()));
		}
		const resultMatch = rest.match(/^\/scheduler\/results\/([^/]+)$/);
		if (method === "GET" && resultMatch) {
			const resultRid = decodeURIComponent(resultMatch[1]);
			const run = runRecords.filter((item) => item.buildRid === resultRid && runVisible(item)).at(-1);
			return run ? json(runView(run)) : conjureError(404, "Scheduler:ScheduleRunNotFound", "NOT_FOUND", { resultRid });
		}
		if (method === "POST" && rest === "/scheduler/get-schedules") {
			const req = await body();
			const rids = Array.isArray(req) ? req : (req?.scheduleRids ?? []);
			return json(
				Object.fromEntries(
					seen().filter((s) => rids.includes(s.rid)).map((s) => [s.rid, s]),
				),
			);
		}
		if (
			method === "POST" &&
			["/scheduler/enable-schedules", "/scheduler/disable-schedules"].includes(
				rest,
			)
		) {
			const rids = await body();
			if (!Array.isArray(rids))
				return conjureErrorResponse("INVALID_ARGUMENT");
			const missing = rids.find((rid) => !seen().some((s) => s.rid === rid));
			if (missing) return notFound(missing);
			const refused = seen().find((s) => rids.includes(s.rid) && !canManage(s));
			if (refused) return conjureError(403, "Scheduler:PermissionDenied", "PERMISSION_DENIED", { scheduleRid: refused.rid });
			for (const schedule of seen().filter((s) => rids.includes(s.rid))) {
				schedule.enabled = rest === "/scheduler/enable-schedules";
				schedule.enabledAttribution = {
					userId: me.id,
					time: new Date().toISOString(),
				};
				state.enabled[schedule.rid] = {
					enabled: schedule.enabled,
					enabledAttribution: schedule.enabledAttribution,
				};
			}
			await saveState();
			return json(null);
		}
		if (method === "POST" && rest === "/scheduler/delete-schedules") {
			const rids = await body();
			if (!Array.isArray(rids))
				return conjureErrorResponse("INVALID_ARGUMENT");
			const missing = rids.find((rid) => !seen().some((s) => s.rid === rid));
			if (missing) return notFound(missing);
			const refused = seen().find((s) => rids.includes(s.rid) && !canManage(s));
			if (refused) return conjureError(403, "Scheduler:PermissionDenied", "PERMISSION_DENIED", { scheduleRid: refused.rid });
			for (let index = schedules.length - 1; index >= 0; index--) {
				const deleted = schedules[index].rid;
				if (!rids.includes(deleted)) continue;
				schedules.splice(index, 1);
				state.deleted.push(deleted);
				delete state.enabled[deleted];
				delete saved[deleted];
			}
			await saveState();
			return json(null);
		}

		if (
			method === "POST" &&
			[
				"/scheduler/get-schedules-by-run-build-dataset",
				"/scheduler/get-schedules-by-run-build-dataset2",
			].includes(rest)
		) {
			const req = await body();
			const datasetRids: string[] = req?.datasetRids ?? [];
			const matching = resolveSelection(
				seen(),
				datasetRids,
				buildDatasetsOf,
				req?.branch ? [req.branch] : undefined,
			);
			if (rest.endsWith("dataset2"))
				return json(
					matching.map((entry) => ({
						schedule: entry.schedule,
						buildDatasets: entry.datasets,
					})),
				);
			return json(matching.map((entry) => entry.schedule));
		}
		if (
			method === "POST" &&
			rest === "/scheduler/get-bulk-schedules-by-run-build-dataset"
		) {
			const req = await body();
			const datasetRids: string[] = req?.datasetRids ?? [];
			const out: Record<string, Schedule[]> = {};
			for (const rid of datasetRids)
				out[rid] = resolveSelection(
					seen(),
					[rid],
					buildDatasetsOf,
					req?.branch ? [req.branch] : undefined,
				).map((entry) => entry.schedule);
			return json(out);
		}
		if (
			method === "POST" &&
			[
				"/scheduler/get-schedules-by-affected-dataset",
				"/scheduler/get-schedules-by-affected-dataset2",
				"/scheduler/get-schedules-by-affected-dataset3",
			].includes(rest)
		) {
			const req = await body();
			const branches: string[] | undefined =
				req?.branches ?? (req?.branch ? [req.branch] : undefined);
			const matching = resolveSelection(
				seen(),
				req?.datasetRids ?? [],
				affectedDatasetsOf,
				branches,
			);
			if (rest === "/scheduler/get-schedules-by-affected-dataset")
				return json(matching.map((entry) => entry.schedule));
			return json(
				matching.map((entry) => ({
					schedule: entry.schedule,
					affectedDatasets: entry.datasets,
				})),
			);
		}
		if (
			method === "POST" &&
			[
				"/scheduler/get-schedules-by-input-dataset",
				"/scheduler/get-schedules-by-input-dataset2",
			].includes(rest)
		) {
			const req = await body();
			const matching = resolveSelection(
				seen(),
				req?.datasetRids ?? [],
				inputDatasetsOf,
			);
			return json(
				matching.map((entry) => ({
					schedule: entry.schedule,
					inputDatasets: entry.datasets,
				})),
			);
		}
		if (method === "POST" && rest === "/scheduler/get-schedules-by-event") {
			const req = await body();
			const wanted: TriggerEvent[] = Array.isArray(req?.events)
				? req.events
				: [];
			return json(
				seen().filter((schedule) =>
					eventsOf(schedule.trigger).some((event) =>
						wanted.some((candidate) => sameEvent(candidate, event)),
					),
				),
			);
		}
		if (method === "POST" && rest === "/scheduler/get-schedules-by-user") {
			const req = await body();
			const userId = req?.userId ?? req?.userIds?.[0];
			return json(
				seen().filter(
					(schedule) =>
						!userId || schedule.creatorAttribution.userId === userId,
				),
			);
		}
		if (method === "POST" && rest === "/scheduler/recent-runs-bulk") {
			const req = await body();
			const limit = Math.max(1, Number(req?.maxRunsPerSchedule) || 10);
			const out: Record<string, unknown[]> = {};
			for (const rid of Array.isArray(req?.scheduleRids)
				? req.scheduleRids
				: [])
				out[rid] = runsOf(rid).filter(runVisible).slice(0, limit).map(runView);
			return json(out);
		}
		if (method === "POST" && rest === "/scheduler/validate-cron-expression") {
			const req = await body();
			const expression = typeof req === "string" ? req : req?.cronExpression;
			return json({ error: validateCron(String(expression ?? "")) ?? null });
		}
		if (method === "POST" && rest === "/scheduler/get-next-run-times") {
			const req = await body();
			const rids: string[] = Array.isArray(req)
				? req
				: (req?.scheduleRids ?? []);
			const out: Record<string, string> = {};
			for (const rid of rids) {
				const found = seen().find((s) => s.rid === rid);
				const next = found ? nextRunOf(found) : undefined;
				if (next) out[rid] = next.toISOString();
			}
			return json(out);
		}
		if (method === "POST" && rest === "/scheduler/get-schedule-states") {
			const req = await body();
			const rids: string[] = Array.isArray(req)
				? req
				: (req?.scheduleRids ?? []);
			return json(
				Object.fromEntries(
					seen().filter((s) => rids.includes(s.rid))
						.map((s) => [s.rid, stateOf(s)]),
				),
			);
		}
		if (method === "POST" && rest === "/scheduler/schedules/can-create-schedule") {
			const request = await body();
			if (validateTrigger(request?.trigger) || validateAction(request?.action) || scopeErrors(request).length) return json(false);
			const rids = [...new Set<string>([...affectedDatasetsOf(request.action), ...(request.projectRids ?? [])])];
			return json((await writableSet(rids)).size === rids.length);
		}
		if (method === "POST" && rest === "/scheduler/validate-scope-for-schedules") {
			const req = await body();
			const requests = Array.isArray(req) ? req : (req?.requests ?? [req]);
			if (requests.some((request: Schedule) => validateAction(request?.action)))
				return conjureErrorResponse("INVALID_ARGUMENT");
			return json({ errors: requests.flatMap(scopeErrors) });
		}
		if (method === "POST" && rest === "/scheduler/create-schedules") {
			const req = await body();
			const requests = Array.isArray(req) ? req : (req?.requests ?? []);
			const out: Record<string, Schedule> = {};
			for (const request of requests) {
				const error =
					validateTrigger(request?.trigger) ?? validateAction(request?.action);
				if (error)
					return conjureError(
						400,
						validateTrigger(request?.trigger)
							? "Scheduler:InvalidTrigger"
							: "Scheduler:InvalidAction",
						"INVALID_ARGUMENT",
						{ message: error },
					);
			}
			for (const request of requests) {
				const attribution = { userId: currentUser().id, time: new Date().toISOString() };
				const schedule: Schedule = {
					rid: `ri.scheduler.main.schedule.${crypto.randomUUID()}`,
					versionRid: `ri.scheduler.main.schedule-version.${crypto.randomUUID()}`,
					name: request.name ?? "",
					description: request.description ?? "",
					enabled: true,
					enabledReason: "",
					attribution,
					creatorAttribution: attribution,
					enabledAttribution: attribution,
					expired: false,
					expirationAttribution: { userId: "", time: "" },
					projectRids: request.projectRids ?? [],
					tokenMode: request.tokenMode ?? "USER_TOKEN",
					trigger: request.trigger,
					action: normalizeAction(request.action),
					triggerAfterSuccessfulRun: request.triggerAfterSuccessfulRun,
					jitterOnInstall: request.jitterOnInstall,
				};
				schedules.push(schedule);
				saved[schedule.rid] = schedule;
				versions[schedule.versionRid] = structuredClone(schedule);
				out[schedule.rid] = schedule;
			}
			await saveState();
			return json(out);
		}
		if (method === "POST" && ["/scheduler/update-schedules", "/scheduler/update-schedules-on-behalf-of-owner"].includes(rest)) {
			const req = await body();
			const entries = Object.entries(req ?? {}) as [string, ScheduleRequest][];
			for (const [rid, request] of entries) {
				const schedule = seen().find((s) => s.rid === rid);
				if (!schedule) return notFound(rid);
				if (!canManage(schedule)) return conjureError(403, "Scheduler:PermissionDenied", "PERMISSION_DENIED", { scheduleRid: rid });
				if (
					request.expectedVersionRidToReplace &&
					request.expectedVersionRidToReplace !== schedule.versionRid
				)
					return conjureError(
						409,
						"Scheduler:ScheduleVersionIdHasChanged",
						"CONFLICT",
						{ scheduleRid: rid },
					);
				const error =
					validateTrigger(request.trigger) ?? validateAction(request.action);
				if (error)
					return conjureError(
						400,
						validateTrigger(request.trigger) ? "Scheduler:InvalidTrigger" : "Scheduler:InvalidAction",
						"INVALID_ARGUMENT",
						{
							message: error,
						},
					);
			}
			const out: Record<string, Schedule> = {};
			for (const [rid, request] of entries) {
				const schedule = seen().find((s) => s.rid === rid) as Schedule;
				versions[schedule.versionRid] ??= structuredClone(schedule);
				const next: Schedule = {
					...schedule,
					versionRid: `ri.scheduler.main.schedule-version.${crypto.randomUUID()}`,
					attribution: { userId: rest.endsWith("on-behalf-of-owner") ? schedule.attribution.userId : currentUser().id, time: new Date().toISOString() },
					trigger: request.trigger,
					action: normalizeAction(request.action),
					tokenMode: request.tokenMode ?? schedule.tokenMode,
					projectRids: request.projectRids ?? schedule.projectRids,
					triggerAfterSuccessfulRun: request.triggerAfterSuccessfulRun,
					jitterOnInstall: request.jitterOnInstall,
				};
				schedules[schedules.indexOf(schedule)] = next;
				saved[rid] = next;
				versions[next.versionRid] = structuredClone(next);
				out[rid] = next;
			}
			await saveState();
			return json(out);
		}
		if (method === "POST" && rest === "/scheduler/update-schedule-metadatas") {
			const req = await body();
			const entries = Object.entries(req ?? {}) as [string, ScheduleRequest][];
			const missing = entries.find(
				([rid]) => !seen().some((s) => s.rid === rid),
			);
			if (missing) return notFound(missing[0]);
			const refused = entries
				.map(([rid]) => seen().find((s) => s.rid === rid) as Schedule)
				.find((schedule) => !canManage(schedule));
			if (refused) return conjureError(403, "Scheduler:PermissionDenied", "PERMISSION_DENIED", { scheduleRid: refused.rid });
			for (const [rid, request] of entries) {
				const schedule = seen().find((s) => s.rid === rid) as Schedule;
				schedule.name = request.name ?? "";
				schedule.description = request.description ?? "";
				saved[rid] = schedule;
			}
			await saveState();
			return json(null);
		}
		if (method === "POST" && rest === "/scheduler/update-schedule-expiration") {
			const req = await body();
			const rids: string[] = Array.isArray(req)
				? req
				: Array.isArray(req?.scheduleRids)
					? req.scheduleRids
					: req?.scheduleRid
						? [req.scheduleRid]
						: Object.keys(req ?? {}).filter((k) => k.startsWith("ri."));
			const missing = rids.find(
				(rid) => !seen().some((s) => s.rid === rid),
			);
			if (missing) return notFound(missing);
			const refused = seen().find((s) => rids.includes(s.rid) && !canManage(s));
			if (refused) return conjureError(403, "Scheduler:PermissionDenied", "PERMISSION_DENIED", { scheduleRid: refused.rid });
			const now = new Date().toISOString();
			const expired = Boolean(req?.expired);
			for (const rid of rids) {
				const schedule = seen().find((s) => s.rid === rid) as Schedule;
				schedule.expired = expired;
				schedule.expirationAttribution = { userId: me.id, time: now };
				saved[rid] = schedule;
			}
			await saveState();
			return json(null);
		}
		if (method === "POST" && rest === "/scheduler/acquireOwnership") {
			const req = await body();
			const rids: string[] = Array.isArray(req)
				? req
				: Array.isArray(req?.scheduleRids)
					? req.scheduleRids
					: req?.scheduleRid
						? [req.scheduleRid]
						: [];
			const missing = rids.find(
				(rid) => !seen().some((s) => s.rid === rid),
			);
			if (missing) return notFound(missing);
			const refused = seen().find((s) => rids.includes(s.rid) && !canManage(s));
			if (refused) return conjureError(403, "Scheduler:PermissionDenied", "PERMISSION_DENIED", { scheduleRid: refused.rid });
			const requestedOwner = typeof req?.userId === "string" && req.userId ? req.userId : undefined;
			if (requestedOwner && requestedOwner !== currentUser().id && !currentUser().isAdmin)
				return conjureErrorResponse("PERMISSION_DENIED");
			const now = new Date().toISOString();
			const ownerId = requestedOwner ?? currentUser().id;
			for (const rid of rids) {
				const schedule = seen().find((s) => s.rid === rid) as Schedule;
				schedule.attribution = { userId: ownerId, time: now };
				saved[rid] = schedule;
			}
			await saveState();
			return json(null);
		}
		if (method === "POST" && rest === "/scheduler/get-schedule-runs-by-result")
			return json(scheduleRunsByResult(await body(), runVisible));
		if (rest === "/scheduler/get-schedule-versions") {
			const rids = await body();
			return json(
				Object.fromEntries(
					(Array.isArray(rids) ? rids : [])
						.map((rid) => [rid, versionOf(String(rid))] as const)
						.filter(([, version]) => version && sees(version)),
				),
			);
		}
		if (method === "POST" && rest === "/scheduler/get-schedules-by-project") {
			const req = await body();
			const matching = seen().filter(
				(s) => !req?.projectRid || s.projectRids.includes(req.projectRid),
			);
			const offset = Math.max(
				0,
				Number(url.searchParams.get("pageToken")) || 0,
			);
			const size = Math.min(
				100,
				Math.max(1, Number(url.searchParams.get("pageSize")) || 100),
			);
			return json({
				data: matching.slice(offset, offset + size),
				nextPageToken:
					offset + size < matching.length ? String(offset + size) : null,
			});
		}
		const resolveMatch = rest.match(/^\/scheduler\/resolve-schedule\/([^/]+)$/);
		if (method === "GET" && resolveMatch) {
			const found = seen().find(
				(s) => s.rid === decodeURIComponent(resolveMatch[1]),
			);
			return found
				? json(resolvePreview(found.action))
				: notFound(resolveMatch[1]);
		}
		if (method === "POST" && rest === "/scheduler/resolve-schedule-preview") {
			const req = await body();
			const error = validateAction(req?.action);
			if (error) return conjureError(400, "Scheduler:InvalidResolvedAction", "INVALID_ARGUMENT", { message: error });
			return json(resolvePreview(req.action));
		}
		const versionMatch = rest.match(/^\/scheduler\/versions\/([^/]+)$/);
		if (method === "GET" && versionMatch) {
			const found = versionOf(decodeURIComponent(versionMatch[1]));
			return found && sees(found) ? json(found) : notFound(versionMatch[1]);
		}
		if (method === "GET" && rest.startsWith("/scheduler/runs/single/")) {
			const scheduleRunRid = decodeURIComponent(rest.split("/").at(-1) ?? "");
			const run = runRecords.find((item) => item.rid === scheduleRunRid && runVisible(item));
			return run ? json(runView(run)) : conjureError(404, "Scheduler:ScheduleRunNotFound", "NOT_FOUND", { scheduleRunRid });
		}
		const match = rest.match(/^\/scheduler\/schedules\/([^/]+)(?:\/(.*))?$/);
		if (match) {
			const rid = decodeURIComponent(match[1]);
			const schedule = seen().find((s) => s.rid === rid);
			if (!schedule) return notFound(rid);
			if (!match[2] && method === "GET") return json(schedule);
			if (method === "GET" && ["can-edit-schedule", "can-delete-schedule"].includes(match[2]))
				return json(canManage(schedule));
			if (match[2] === "state" && method === "GET")
				return json(stateOf(schedule));
			if (match[2] === "next" && method === "GET") {
				const next = nextRunOf(schedule);
				return json(next ? next.toISOString() : null);
			}
			if (
				method === "POST" &&
				["run", "run-with-overrides", "rerun", "run-on-behalf"].includes(match[2])
			) {
				const req =
					match[2] === "run" ? undefined : ((await body()) as Record<string, unknown>);
				if (match[2] === "rerun" && req?.previousRunResultRid && !runRecords.some((run) => run.scheduleRid === rid && run.buildRid === req.previousRunResultRid))
					return conjureError(404, "Scheduler:ScheduleRunNotFound", "NOT_FOUND", { resultRid: req.previousRunResultRid });
				const overrides = (req?.runBuild ??
					(req?.action as { runBuild?: Partial<Action["runBuild"]> } | undefined)
						?.runBuild ??
					(req?.branch || req?.forceBuild !== undefined
						? {
								...(typeof req.branch === "string" ? { branch: req.branch } : {}),
								...(typeof req.forceBuild === "boolean"
									? { forceBuild: req.forceBuild }
									: {}),
							}
						: undefined)) as Partial<Action["runBuild"]> | undefined;
				if (!canManage(schedule))
					return conjureError(403, "Scheduler:PermissionDenied", "PERMISSION_DENIED", { scheduleRid: rid });
				const onBehalfOf = match[2] === "run-on-behalf" ? httpRequest.headers.get("On-Behalf-Of") : null;
				if (onBehalfOf && onBehalfOf !== currentUser().id && !currentUser().isAdmin)
					return conjureErrorResponse("PERMISSION_DENIED");
				const run = await runSchedule(schedule, overrides, undefined, onBehalfOf ?? currentUser().id);
				return run
					? json(runView(run))
					: json(
							{
								errorName: "Default:InvalidArgument",
								errorCode: "INVALID_ARGUMENT",
								errorInstanceId: crypto.randomUUID(),
								parameters: { scheduleRid: rid },
							},
							{ status: 400 },
						);
			}
		}
		const runsMatch = rest.match(/^\/scheduler\/runs\/([^/]+)$/);
		if (runsMatch && method === "GET") {
			const scheduleRid = decodeURIComponent(runsMatch[1]);
			if (!seen().some((s) => s.rid === scheduleRid))
				return notFound(runsMatch[1]);
			const all = runsOf(scheduleRid);
			const size = Math.min(
				500,
				Math.max(1, Number(url.searchParams.get("pageSize")) || 100),
			);
			const offset = Math.max(
				0,
				Number(url.searchParams.get("pageToken")) || 0,
			);
			return json({
				runs: all.slice(offset, offset + size).map(runView),
				nextPageToken:
					offset + size < all.length ? String(offset + size) : null,
			});
		}
		return undefined;
	},
};

export default svc;

onDemoPurge(() => {
	for (const rid of ["ri.scheduler.main.schedule.demo-orders", "ri.scheduler.main.schedule.demo-products"]) {
		const index = schedules.findIndex((s) => s.rid === rid);
		if (index >= 0) schedules.splice(index, 1);
	}
	const index = runRecords.findIndex((run) => run.rid === "ri.scheduler.main.run.demo-products-seed");
	if (index < 0) return;
	runRecords.splice(index, 1);
	return saveRuns();
});
