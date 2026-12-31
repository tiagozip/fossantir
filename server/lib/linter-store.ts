import { kvGet, kvWriter } from "../db";
import { openIssue } from "../services/issues";
import {
	deploymentCanManage,
	deploymentSchedule,
	patchSchedule,
} from "../services/scheduler";
import {
	type AnalysisScope,
	analyzedRules,
	analyzedSavingsForResource,
	analyzeScope,
	type Finding,
} from "./linter-analysis";
import { readabilityFor } from "./access";
import { currentUser } from "./current-user";
import { me, now } from "./store";


export const linterHomeNamespaceRid = "ri.compass.main.folder.home";
const defaultScheduleRid = "ri.linter.main.sweep-schedule.demo";

export const linterRulesByPreset: Record<string, string[]> = {
	PIPELINE_COST_RULES: [
		"SCHEDULE_UNNECESSARY_FORCE_BUILD",
		"SCHEDULE_RETRIES_DISABLED",
		"SCHEDULE_EXCEEDED_DURATION_MODE_DISABLED",
		"DATASET_CAN_BUILD_LOCALLY",
		"INCREMENTAL_APPEND_DATASET_TOO_MANY_FILES",
	],
	BEST_PRACTICES_RULES: [
		"SCHEDULE_HAS_NAME",
		"SCHEDULE_HAS_DESCRIPTION",
		"SCHEDULE_HAS_VALID_SCOPE",
		"SCHEDULE_DOES_NOT_ABORT_ON_FAILURE",
		"SCHEDULE_RETRIES_DISABLED",
		"USER_SCOPED_SCHEDULE",
	],
	SWIFT_DEFAULT_RULES: [
		"SCHEDULE_UNNECESSARY_FORCE_BUILD",
		"SCHEDULE_RETRIES_DISABLED",
		"SCHEDULE_HAS_NAME",
		"SCHEDULE_HAS_DESCRIPTION",
	],
	UCM_DEFAULT_RULES: [
		"SCHEDULE_UNNECESSARY_FORCE_BUILD",
		"SCHEDULE_EXCEEDED_DURATION_MODE_DISABLED",
	],
	COVERAGE_RULES: ["SCHEDULE_CAN_BE_LINTED", "PROJECT_CAN_BE_LINTED"],
	EXPERIMENTAL_RULES: ["SPARK_PLAN_POTENTIALLY_UNSTABLE"],
	CRITICAL_VIOLATION_RULES: [
		"SCHEDULE_UNNECESSARY_FORCE_BUILD",
		"SCHEDULE_ALWAYS_FAILS",
	],
	WARNING_VIOLATION_RULES: [
		"SCHEDULE_RETRIES_DISABLED",
		"USER_SCOPED_SCHEDULE",
	],
	INFO_VIOLATION_RULES: ["SCHEDULE_HAS_NAME", "SCHEDULE_HAS_DESCRIPTION"],
	ONTOLOGY_RULES: ["OBJECT_TYPE_POTENTIALLY_UNUSED"],
	AUTO_FIXABLE_RULES: [
		"SCHEDULE_UNNECESSARY_FORCE_BUILD",
		"SCHEDULE_RETRIES_DISABLED",
		"USER_SCOPED_SCHEDULE",
		"SCHEDULE_POTENTIALLY_UNUSED",
		"SCHEDULE_ON_BRANCH",
	],
	AIP_AUTO_FIXABLE_RULES: [],
};

export const linterRulePresets = [
	"PIPELINE_COST_RULES",
	"BEST_PRACTICES_RULES",
];

const stringList = (value: unknown) =>
	Array.isArray(value) ? value.map(String) : [];

export type LinterRuleScope = {
	rulePresets: string[];
	rules: string[];
	excludedRules: string[];
};

export const linterRuleScopeFromInput = (input: unknown): LinterRuleScope => ({
	rulePresets:
		input && typeof input === "object"
			? stringList((input as Record<string, unknown>).rulePresets)
			: [],
	rules:
		input && typeof input === "object"
			? stringList((input as Record<string, unknown>).rules)
			: [],
	excludedRules:
		input && typeof input === "object"
			? stringList((input as Record<string, unknown>).excludedRules)
			: [],
});

export type LinterResourceScope =
	| { kind: "namespace"; namespaceRid: string }
	| { kind: "ontology"; ontologyRids: string[] }
	| { kind: "project"; projectRids: string[] }
	| { kind: "monitoringView"; monitoringViewRids: string[] }
	| { kind: "portfolio"; portfolioRid: string };

const nestedRids = (
	input: Record<string, unknown>,
	key: string,
	field: string,
) => {
	const value = input[key];
	return value && typeof value === "object"
		? stringList((value as Record<string, unknown>)[field])
		: [];
};

export const linterScopeFromInput = (input: unknown): LinterResourceScope => {
	if (!input || typeof input !== "object") {
		return { kind: "namespace", namespaceRid: linterHomeNamespaceRid };
	}
	const record = input as Record<string, unknown>;
	const namespaceScope = record.namespaceScope;
	if (namespaceScope && typeof namespaceScope === "object") {
		const rid = (namespaceScope as Record<string, unknown>).namespaceRid;
		return {
			kind: "namespace",
			namespaceRid: rid ? String(rid) : linterHomeNamespaceRid,
		};
	}
	const ontologyRids = nestedRids(record, "ontologyScope", "ontologyRids");
	if (ontologyRids.length) return { kind: "ontology", ontologyRids };
	const projectRids = nestedRids(record, "projectScope", "projectRids");
	if (projectRids.length) return { kind: "project", projectRids };
	const monitoringViewRids = nestedRids(
		record,
		"monitoringViewScope",
		"monitoringViewRids",
	);
	if (monitoringViewRids.length)
		return { kind: "monitoringView", monitoringViewRids };
	const portfolioScope = record.portfolioScope;
	if (portfolioScope && typeof portfolioScope === "object") {
		const rid = (portfolioScope as Record<string, unknown>).portfolioRid;
		if (rid) return { kind: "portfolio", portfolioRid: String(rid) };
	}
	return { kind: "namespace", namespaceRid: linterHomeNamespaceRid };
};

export const linterScopeRids = (scope: LinterResourceScope): string[] => {
	if (scope.kind === "namespace") return [scope.namespaceRid];
	if (scope.kind === "portfolio") return [scope.portfolioRid];
	if (scope.kind === "ontology") return scope.ontologyRids;
	if (scope.kind === "project") return scope.projectRids;
	return scope.monitoringViewRids;
};

export type LinterSweepStats = {
	recommendationStats: {
		rule: string;
		stats: { createdCount: number; updatedCount: number; resolvedCount: number };
	}[];
	impactStats: {
		rule: string;
		stats: { createdCount: number; verifiedCount: number };
	}[];
};

export type LinterSweep = {
	rid: string;
	status: string;
	startedAt: string;
	finishedAt: string | null;
	errors: string[];
	stats: LinterSweepStats;
	ruleStatus: { rule: string; status: string }[];
};

export type LinterSweepSchedule = {
	rid: string;
	name: string;
	description: string;
	enabled: boolean;
	namespaceRid: string;
	ruleScope: LinterRuleScope;
	resourceScope: LinterResourceScope;
	automationEnabled: boolean;
	ownerId?: string;
	updatedAt: string;
	sweeps: LinterSweep[];
};

export type LinterImpactContext = {
	estimatedBatchComputeSavings: number | null;
	estimatedDiskUsageSavings: number | null;
	estimatedIndexedStorageSavings: number | null;
	estimatedInteractiveComputeSavings: number | null;
	estimatedTotalSavings: number | null;
};

export type LinterRecommendationAction = {
	status: string;
	assignedOwner: string | null;
	issueRid: string | null;
	modificationMessage: string | null;
	snoozeMessage: string | null;
	snoozeUntilTime: number | null;
};

export type LinterRecommendation = {
	rid: string;
	hash: string;
	projectRids: string[];
	resource: {
		rid: string;
		type: string;
		branchId: string | null;
	};
	description: {
		rule: string;
		englishText: string;
	};
	impact: LinterImpactContext;
	sweep: {
		sweepScheduleRid: string;
		earliestSweepTime: number;
		latestSweepTime: number;
	};
	action: LinterRecommendationAction;
};

export type LinterImpactSummary = {
	recommendationRid: string;
	hash: string;
	rule: string;
	resource: {
		rid: string;
		type: string;
		branchId: string | null;
	};
	projectRids: string[];
	sweepScheduleRid: string;
	resolutionTime: string;
	assignedOwner: string | null;
	estimatedImpact: LinterImpactContext;
	verifiedImpact: { impactContext: LinterImpactContext } | null;
};

export type LinterFixProposal = {
	rid: string;
	recommendationRid: string;
	proposalContent: {
		type: string;
		[key: string]: unknown;
	};
};

const seedSchedule = (): LinterSweepSchedule => ({
	rid: defaultScheduleRid,
	name: "Default sweep schedule",
	description: "Demo linter sweep for the home space.",
	enabled: true,
	namespaceRid: linterHomeNamespaceRid,
	ruleScope: {
		rulePresets: linterRulePresets,
		rules: [],
		excludedRules: [],
	},
	resourceScope: { kind: "namespace", namespaceRid: linterHomeNamespaceRid },
	automationEnabled: false,
	updatedAt: new Date("2026-11-15T00:00:00.000Z").toISOString(),
	sweeps: [],
});

const stateVersion = 2;

type PersistedLinterState = {
	version?: number;
	schedules: Record<string, LinterSweepSchedule>;
	recommendations: Record<string, LinterRecommendation>;
	impactSummaries: LinterImpactSummary[];
	fixProposals: Record<string, LinterFixProposal>;
};

const storedState = await kvGet<Partial<PersistedLinterState>>(
	"linter",
	"state",
);
const upgrading = (storedState?.version ?? 1) < stateVersion;

const emptyStats = (): LinterSweepStats => ({
	recommendationStats: [],
	impactStats: [],
});

const normalizeSchedule = (
	schedule: LinterSweepSchedule,
): LinterSweepSchedule => ({
	...schedule,
	sweeps: upgrading
		? []
		: (schedule.sweeps ?? []).map((sweep) => ({
				...sweep,
				errors: sweep.errors ?? [],
				stats: sweep.stats ?? emptyStats(),
				ruleStatus: sweep.ruleStatus ?? [],
			})),
});

const linterSchedules = new Map<string, LinterSweepSchedule>(
	Object.entries(
		storedState?.schedules && Object.keys(storedState.schedules).length > 0
			? storedState.schedules
			: { [defaultScheduleRid]: seedSchedule() },
	).map(([rid, schedule]) => [rid, normalizeSchedule(schedule)]),
);

const linterRecommendationsMap = new Map<string, LinterRecommendation>(
	Object.entries(storedState?.recommendations ?? {}).filter(
		([, rec]) => !upgrading || !rec.hash.startsWith("rec-hash-"),
	),
);

const linterImpactSummaries: LinterImpactSummary[] = (
	storedState?.impactSummaries ?? []
).filter((item) => !upgrading || !item.hash.startsWith("impact-hash-"));

const linterFixProposals = new Map<string, LinterFixProposal>(
	Object.entries(storedState?.fixProposals ?? {}),
);

const saveState = kvWriter(
	"linter",
	"state",
	(): PersistedLinterState => ({
		version: stateVersion,
		schedules: Object.fromEntries(linterSchedules),
		recommendations: Object.fromEntries(linterRecommendationsMap),
		impactSummaries: linterImpactSummaries,
		fixProposals: Object.fromEntries(linterFixProposals),
	}),
);

export class LinterError extends Error {
	constructor(
		readonly status: number,
		readonly errorName: string,
		readonly errorCode: string,
		readonly parameters: Record<string, unknown> = {},
	) {
		super(errorName);
	}
}

const denied = (parameters: Record<string, unknown>) =>
	new LinterError(403, "Linter:PermissionDenied", "PERMISSION_DENIED", parameters);

const canManageSweep = (schedule: LinterSweepSchedule) => {
	const user = currentUser();
	return user.isAdmin || (!!schedule.ownerId && schedule.ownerId === user.id);
};

const manageSweep = (rid: unknown) => {
	const schedule = linterSchedules.get(String(rid));
	if (schedule && !canManageSweep(schedule))
		throw denied({ sweepScheduleRid: schedule.rid });
	return schedule;
};

const canActOnRecommendation = (rec: LinterRecommendation) => {
	const sweep = linterSchedules.get(rec.sweep.sweepScheduleRid);
	if (sweep && canManageSweep(sweep)) return true;
	if (rec.resource.type !== "SCHEDULE") return !sweep && currentUser().isAdmin;
	const target = deploymentSchedule(rec.resource.rid);
	return !!target && deploymentCanManage(target);
};

export type LinterReadable = {
	sweep: (schedule: LinterSweepSchedule) => boolean;
	recommendation: (rec: LinterRecommendation) => boolean;
};

export const linterReadable = async (): Promise<LinterReadable> => {
	const readable = await readabilityFor();
	const sweep = (schedule: LinterSweepSchedule) =>
		canManageSweep(schedule) ||
		[
			schedule.namespaceRid,
			...linterScopeRids(schedule.resourceScope),
		].every(readable);
	const recommendation = (rec: LinterRecommendation) => {
		if (currentUser().isAdmin) return true;
		const owner = linterSchedules.get(rec.sweep.sweepScheduleRid);
		if (owner && canManageSweep(owner)) return true;
		if (owner && !sweep(owner)) return false;
		return [rec.resource.rid, ...rec.projectRids].every(readable);
	};
	return { sweep, recommendation };
};

const unixOf = (iso: string) => Math.floor(Date.parse(iso) / 1000);

const resolvedRules = (scope: LinterRuleScope) => {
	const rules = new Set<string>();
	for (const preset of scope.rulePresets)
		for (const rule of linterRulesByPreset[preset] ?? []) rules.add(rule);
	for (const rule of scope.rules) rules.add(rule);
	for (const rule of scope.excludedRules) rules.delete(rule);
	return rules;
};

const analysisScopeOf = (
	scope: LinterResourceScope,
): AnalysisScope | undefined => {
	if (scope.kind === "namespace")
		return { kind: "namespace", rid: scope.namespaceRid };
	if (scope.kind === "project")
		return { kind: "project", rids: scope.projectRids };
	if (scope.kind === "ontology")
		return { kind: "ontology", rids: scope.ontologyRids };
	return undefined;
};

const hashOf = (scheduleRid: string, finding: Finding) =>
	new Bun.CryptoHasher("sha256")
		.update(
			`${scheduleRid}|${finding.rule}|${finding.resource.rid}|${finding.resource.branchId ?? ""}`,
		)
		.digest("hex");

const closedStatuses = new Set(["FIXED", "FIX_PROPOSAL_APPLIED"]);

const recordImpact = (
	rec: LinterRecommendation,
	resolutionTime: string,
	verifiedImpact: { impactContext: LinterImpactContext } | null,
) => {
	const existing = linterImpactSummaries.find(
		(item) => item.recommendationRid === rec.rid,
	);
	if (existing) {
		if (verifiedImpact && !existing.verifiedImpact) {
			existing.verifiedImpact = {
				impactContext: structuredClone(verifiedImpact.impactContext),
			};
			return true;
		}
		return false;
	}
	linterImpactSummaries.unshift({
		recommendationRid: rec.rid,
		hash: `impact-${rec.hash}`,
		rule: rec.description.rule,
		resource: structuredClone(rec.resource),
		projectRids: [...rec.projectRids],
		sweepScheduleRid: rec.sweep.sweepScheduleRid,
		resolutionTime,
		assignedOwner: rec.action.assignedOwner ?? me.id,
		estimatedImpact: structuredClone(rec.impact),
		verifiedImpact: verifiedImpact
			? { impactContext: structuredClone(verifiedImpact.impactContext) }
			: null,
	});
	return true;
};

const measureVerifiedImpact = (
	rec: LinterRecommendation,
	beforeSavings: number,
): { impactContext: LinterImpactContext } => {
	const afterSavings =
		rec.resource.type === "SCHEDULE"
			? analyzedSavingsForResource(rec.resource.rid, rec.description.rule)
			: 0;
	const measured = Math.max(0, Math.round(beforeSavings - afterSavings));
	return {
		impactContext: {
			estimatedBatchComputeSavings: measured,
			estimatedDiskUsageSavings: 0,
			estimatedIndexedStorageSavings: 0,
			estimatedInteractiveComputeSavings: 0,
			estimatedTotalSavings: measured,
		},
	};
};

const bump = <T extends { rule: string; stats: Record<string, number> }>(
	list: T[],
	rule: string,
	make: () => T,
	field: string,
) => {
	let entry = list.find((item) => item.rule === rule);
	if (!entry) {
		entry = make();
		list.push(entry);
	}
	entry.stats[field] += 1;
};

const incrementSweepVerifiedCount = (rec: LinterRecommendation) => {
	const schedule = linterSchedules.get(rec.sweep.sweepScheduleRid);
	const sweep = schedule?.sweeps[0];
	if (!sweep) return;
	bump(
		sweep.stats.impactStats,
		rec.description.rule,
		() => ({
			rule: rec.description.rule,
			stats: { createdCount: 0, verifiedCount: 0 },
		}),
		"verifiedCount",
	);
};

const unsupportedRuleStatus = "CANCELED";

const sweepRetention = 50;

export const runLinterSweep = (schedule: LinterSweepSchedule) => {
	const startedAt = now();
	const startedUnix = unixOf(startedAt);
	const rules = resolvedRules(schedule.ruleScope);
	const analyzed = new Set([...rules].filter((r) => analyzedRules.includes(r)));
	const stats = emptyStats();
	const errors: string[] = [];
	let status = "SUCCEEDED";
	const sweepRid = `${schedule.rid}.sweep.${
		Math.max(
			0,
			...schedule.sweeps.map((sweep) => Number(sweep.rid.split(".").at(-1))),
		) + 1
	}`;
	try {
		const scope = analysisScopeOf(schedule.resourceScope);
		const findings = scope ? analyzeScope(scope, analyzed) : [];
		const seen = new Set<string>();
		const created = (rule: string) =>
			bump(
				stats.recommendationStats,
				rule,
				() => ({
					rule,
					stats: { createdCount: 0, updatedCount: 0, resolvedCount: 0 },
				}),
				"createdCount",
			);
		const updated = (rule: string) =>
			bump(
				stats.recommendationStats,
				rule,
				() => ({
					rule,
					stats: { createdCount: 0, updatedCount: 0, resolvedCount: 0 },
				}),
				"updatedCount",
			);
		const resolved = (rule: string) =>
			bump(
				stats.recommendationStats,
				rule,
				() => ({
					rule,
					stats: { createdCount: 0, updatedCount: 0, resolvedCount: 0 },
				}),
				"resolvedCount",
			);
		for (const finding of findings) {
			const hash = hashOf(schedule.rid, finding);
			const rid = `ri.linter.main.recommendation.${hash.slice(0, 24)}`;
			seen.add(rid);
			const existing = linterRecommendationsMap.get(rid);
			if (existing) {
				existing.description.englishText = finding.englishText;
				existing.impact = finding.impact;
				existing.projectRids = finding.projectRids;
				existing.sweep.latestSweepTime = startedUnix;
				if (closedStatuses.has(existing.action.status)) {
					existing.action.status = "OPEN";
					existing.action.modificationMessage = null;
				}
				updated(finding.rule);
				continue;
			}
			linterRecommendationsMap.set(rid, {
				rid,
				hash,
				projectRids: finding.projectRids,
				resource: finding.resource,
				description: { rule: finding.rule, englishText: finding.englishText },
				impact: finding.impact,
				sweep: {
					sweepScheduleRid: schedule.rid,
					earliestSweepTime: startedUnix,
					latestSweepTime: startedUnix,
				},
				action: {
					status: "OPEN",
					assignedOwner: null,
					issueRid: null,
					modificationMessage: null,
					snoozeMessage: null,
					snoozeUntilTime: null,
				},
			});
			created(finding.rule);
		}
		for (const rec of linterRecommendationsMap.values()) {
			if (rec.sweep.sweepScheduleRid !== schedule.rid) continue;
			if (seen.has(rec.rid) || !analyzed.has(rec.description.rule)) continue;
			if (closedStatuses.has(rec.action.status)) continue;
			if (rec.action.status === "DISMISSED") continue;
			rec.action.status = "FIXED";
			rec.action.modificationMessage =
				"Resolved: the sweep no longer finds this issue.";
			rec.sweep.latestSweepTime = startedUnix;
			resolved(rec.description.rule);
			if (recordImpact(rec, startedAt, null))
				bump(
					stats.impactStats,
					rec.description.rule,
					() => ({
						rule: rec.description.rule,
						stats: { createdCount: 0, verifiedCount: 0 },
					}),
					"createdCount",
				);
		}
	} catch (error) {
		status = "FAILED";
		errors.push(error instanceof Error ? error.message : String(error));
	}
	const sweep: LinterSweep = {
		rid: sweepRid,
		status,
		startedAt,
		finishedAt: now(),
		errors,
		stats,
		ruleStatus: [...rules].sort().map((rule) => ({
			rule,
			status: !analyzed.has(rule)
				? unsupportedRuleStatus
				: status === "FAILED"
					? "FAILED"
					: "SUCCEEDED",
		})),
	};
	schedule.sweeps.unshift(sweep);
	schedule.sweeps.splice(sweepRetention);
	schedule.updatedAt = sweep.finishedAt ?? startedAt;
	saveState();
	return sweep;
};

export const ensureDefaultSchedule = () => {
	if (!linterSchedules.has(defaultScheduleRid)) {
		linterSchedules.set(defaultScheduleRid, seedSchedule());
		saveState();
	}
	return linterSchedules.get(defaultScheduleRid) as LinterSweepSchedule;
};

export const listLinterSchedules = () => {
	ensureDefaultSchedule();
	return [...linterSchedules.values()];
};

export const listLinterSchedulesByNamespace = (
	namespaceRids: unknown,
	readable?: LinterReadable,
) => {
	const wanted = new Set(stringList(namespaceRids));
	return listLinterSchedules().filter(
		(schedule) =>
			(!readable || readable.sweep(schedule)) &&
			(wanted.size === 0 ||
			wanted.has(schedule.namespaceRid) ||
			linterScopeRids(schedule.resourceScope).some((rid) => wanted.has(rid))),
	);
};

export const getLinterSchedule = (rid: unknown) => {
	ensureDefaultSchedule();
	const schedule = linterSchedules.get(String(rid));
	return schedule ? { ...schedule } : undefined;
};

export const getSchedulesByRid = (rids: unknown, readable?: LinterReadable) => {
	const out: Record<string, LinterSweepSchedule> = {};
	for (const rid of stringList(rids)) {
		const schedule = getLinterSchedule(rid);
		if (schedule && (!readable || readable.sweep(schedule))) out[rid] = schedule;
	}
	return out;
};

const newScheduleRid = () =>
	`ri.linter.main.sweep-schedule.${crypto.randomUUID()}`;

export const createLinterSchedule = (input: unknown) => {
	const record = (input ?? {}) as Record<string, unknown>;
	const namespaceRid = String(
		record.namespaceRid ??
			(record.namespace && typeof record.namespace === "object"
				? ((record.namespace as Record<string, unknown>).rid ?? "")
				: "") ??
			"",
	);
	const nowIso = now();
	const scheduleRid = String(record.rid ?? newScheduleRid());
	manageSweep(scheduleRid);
	const schedule: LinterSweepSchedule = {
		rid: scheduleRid,
		name: String(record.name ?? "Untitled sweep schedule"),
		description: String(record.description ?? ""),
		enabled: record.enabled !== false,
		namespaceRid: namespaceRid || linterHomeNamespaceRid,
		ruleScope: linterRuleScopeFromInput(record.ruleScope),
		resourceScope: linterScopeFromInput(record.resourceScope),
		automationEnabled: false,
		ownerId: currentUser().id,
		updatedAt: nowIso,
		sweeps: [],
	};
	if (
		!schedule.ruleScope.rulePresets.length &&
		!schedule.ruleScope.rules.length
	) {
		schedule.ruleScope.rulePresets = ["PIPELINE_COST_RULES"];
	}
	linterSchedules.set(schedule.rid, schedule);
	if (schedule.enabled) runLinterSweep(schedule);
	saveState();
	return { ...schedule };
};

export const updateLinterSchedule = (rid: unknown, input: unknown) => {
	const schedule = manageSweep(rid);
	if (!schedule) return undefined;
	const record = (input ?? {}) as Record<string, unknown>;
	if (record.name !== undefined) schedule.name = String(record.name);
	if (record.description !== undefined) {
		schedule.description = String(record.description);
	}
	if (record.enabled !== undefined) schedule.enabled = record.enabled !== false;
	if (record.namespaceRid !== undefined) {
		schedule.namespaceRid = String(record.namespaceRid);
	}
	if (record.ruleScope !== undefined) {
		schedule.ruleScope = linterRuleScopeFromInput(record.ruleScope);
	}
	if (record.resourceScope !== undefined) {
		schedule.resourceScope = linterScopeFromInput(record.resourceScope);
	}
	schedule.updatedAt = now();
	saveState();
	return { ...schedule };
};

export const deleteLinterSchedule = (rid: unknown) => {
	if (!manageSweep(rid)) return false;
	const deleted = linterSchedules.delete(String(rid));
	if (!deleted) return false;
	for (const [recRid, rec] of linterRecommendationsMap)
		if (rec.sweep.sweepScheduleRid === String(rid))
			linterRecommendationsMap.delete(recRid);
	saveState();
	return true;
};

export const setLinterScheduleEnabled = (rid: unknown, enabled: boolean) => {
	const schedule = manageSweep(rid);
	if (!schedule) return undefined;
	schedule.enabled = enabled;
	schedule.updatedAt = now();
	saveState();
	return { ...schedule };
};

export const setLinterAutomationEnabled = (rid: unknown, enabled: boolean) => {
	const schedule = manageSweep(rid);
	if (!schedule) return undefined;
	schedule.automationEnabled = enabled;
	schedule.updatedAt = now();
	saveState();
	return { ...schedule };
};

export const clearLinterAutomation = (rid: unknown) =>
	setLinterAutomationEnabled(rid, false);

export const triggerLinterSchedule = (rid: unknown) => {
	const schedule = manageSweep(rid);
	if (!schedule) return undefined;
	runLinterSweep(schedule);
	return { ...schedule };
};

export const sweepIntervalMs = 24 * 3600 * 1000;

export const runDueLinterSweeps = (nowMs = Date.now()) => {
	let ran = 0;
	for (const schedule of linterSchedules.values()) {
		if (!schedule.enabled) continue;
		const last = schedule.sweeps[0];
		if (last && nowMs - Date.parse(last.startedAt) < sweepIntervalMs) continue;
		runLinterSweep(schedule);
		ran += 1;
	}
	return ran;
};

runDueLinterSweeps();
setInterval(() => runDueLinterSweeps(), 60_000).unref();

export const linterAutomationConfig = (rid: unknown) => {
	const schedule = getLinterSchedule(rid);
	return {
		enabled: schedule?.automationEnabled ?? false,
		ruleConfigurations: [],
		globalResourceExclusions: [],
		updatedByUserId: me.id,
		updatedAt: schedule?.updatedAt ?? new Date(0).toISOString(),
	};
};

export const listLinterRecommendations = (): LinterRecommendation[] => [
	...linterRecommendationsMap.values(),
];

export const getLinterRecommendation = (
	rid: unknown,
): LinterRecommendation | undefined => {
	const rec = linterRecommendationsMap.get(String(rid));
	return rec ? structuredClone(rec) : undefined;
};

const matchesClause = (
	rec: LinterRecommendation,
	clause: unknown,
): boolean => {
	if (!clause || typeof clause !== "object") return true;
	const c = clause as Record<string, unknown>;
	if (Array.isArray(c.resourceRid) && c.resourceRid.length > 0 && !c.type) {
		return stringList(c.resourceRid).includes(rec.resource.rid);
	}
	const type = typeof c.type === "string" ? c.type : undefined;
	if (type === "and" || Array.isArray(c.and)) {
		const children = Array.isArray(c.and) ? c.and : [];
		return children.every((child) => matchesClause(rec, child));
	}
	if (type === "or" || Array.isArray(c.or)) {
		const children = Array.isArray(c.or) ? c.or : [];
		return children.some((child) => matchesClause(rec, child));
	}
	if (type === "not" || c.not !== undefined) {
		return !matchesClause(rec, c.not);
	}
	if (type === "rule" || Array.isArray(c.rule)) {
		const rules = stringList(c.rule);
		return rules.length === 0 || rules.includes(rec.description.rule);
	}
	if (type === "resourceType" || Array.isArray(c.resourceType)) {
		const types = stringList(c.resourceType);
		return types.length === 0 || types.includes(rec.resource.type);
	}
	if (type === "projectRid" || Array.isArray(c.projectRid)) {
		const projects = stringList(c.projectRid);
		return (
			projects.length === 0 ||
			rec.projectRids.some((projectRid) => projects.includes(projectRid))
		);
	}
	if (type === "status" || Array.isArray(c.status)) {
		const statuses = stringList(c.status);
		return statuses.length === 0 || statuses.includes(rec.action.status);
	}
	if (type === "assignedOwner" || Array.isArray(c.assignedOwner)) {
		const owners = stringList(c.assignedOwner);
		return (
			owners.length === 0 ||
			(rec.action.assignedOwner !== null &&
				owners.includes(rec.action.assignedOwner))
		);
	}
	if (type === "sweepScheduleRid" || Array.isArray(c.sweepScheduleRid)) {
		const schedules = stringList(c.sweepScheduleRid);
		return (
			schedules.length === 0 ||
			schedules.includes(rec.sweep.sweepScheduleRid)
		);
	}
	if (type === "recommendationRid" || Array.isArray(c.recommendationRid)) {
		const rids = stringList(c.recommendationRid);
		return rids.length === 0 || rids.includes(rec.rid);
	}
	if (type === "resourceRid" || Array.isArray(c.resourceRid)) {
		const rids = stringList(c.resourceRid);
		return rids.length === 0 || rids.includes(rec.resource.rid);
	}
	if (
		type === "minEstimatedBatchComputeSavings" ||
		typeof c.minEstimatedBatchComputeSavings === "number"
	) {
		const minSavings = Number(c.minEstimatedBatchComputeSavings ?? 0);
		return (rec.impact.estimatedBatchComputeSavings ?? 0) >= minSavings;
	}
	if (type === "maxSnoozeUntilTime" || typeof c.maxSnoozeUntilTime === "number") {
		const maxSnooze = Number(c.maxSnoozeUntilTime ?? 0);
		return (
			rec.action.snoozeUntilTime === null ||
			rec.action.snoozeUntilTime <= maxSnooze
		);
	}
	return true;
};

export const searchLinterRecommendations = (
	body: unknown,
	readable?: LinterReadable,
) => {
	const req = (body ?? {}) as {
		clause?: unknown;
		limit?: unknown;
	};
	const filtered = listLinterRecommendations().filter(
		(rec) =>
			(!readable || readable.recommendation(rec)) &&
			matchesClause(rec, req.clause),
	);
	filtered.sort(
		(a, b) =>
			(b.impact.estimatedBatchComputeSavings ?? 0) -
			(a.impact.estimatedBatchComputeSavings ?? 0),
	);
	const limit =
		typeof req.limit === "number" && req.limit > 0
			? req.limit
			: filtered.length;
	const sliced = filtered.slice(0, limit);
	return {
		hits: sliced.map((recommendation) => ({
			recommendation: structuredClone(recommendation),
		})),
		nextPageToken: null,
	};
};

const statsFields = [
	"RESOURCE_TYPE",
	"RULE",
	"PROJECT_RID",
	"STATUS",
	"SWEEP_SCHEDULE_RID",
];

const breakdownFor = (
	items: LinterRecommendation[],
	field: string,
): { breakdownValue: string; breakdownCount: number }[] => {
	const counts = new Map<string, number>();
	const inc = (val: string | null | undefined) => {
		if (!val) return;
		counts.set(val, (counts.get(val) ?? 0) + 1);
	};
	for (const rec of items) {
		if (field === "RESOURCE_TYPE") inc(rec.resource.type);
		else if (field === "RULE") inc(rec.description.rule);
		else if (field === "PROJECT_RID") {
			for (const p of rec.projectRids) inc(p);
		} else if (field === "STATUS") inc(rec.action.status);
		else if (field === "SWEEP_SCHEDULE_RID") inc(rec.sweep.sweepScheduleRid);
		else if (field === "ASSIGNED_OWNER") inc(rec.action.assignedOwner);
	}
	return [...counts.entries()].map(([breakdownValue, breakdownCount]) => ({
		breakdownValue,
		breakdownCount,
	}));
};

export const computeLinterRecommendationsStats = (
	body: unknown,
	readable?: LinterReadable,
) => {
	const req = (body ?? {}) as {
		globalClause?: unknown;
		clause?: unknown;
		fieldNames?: unknown;
	};
	const clause = req.globalClause ?? req.clause;
	const matching = listLinterRecommendations().filter(
		(rec) =>
			(!readable || readable.recommendation(rec)) && matchesClause(rec, clause),
	);
	const requestedFields = Array.isArray(req.fieldNames)
		? stringList(req.fieldNames)
		: statsFields;
	const statistics: Record<
		string,
		{ breakdownValue: string; breakdownCount: number }[]
	> = {};
	for (const field of new Set([...statsFields, ...requestedFields])) {
		statistics[field] = breakdownFor(matching, field);
	}
	return {
		totalCount: matching.length,
		statistics,
	};
};

const recordImpactIfResolved = (
	rec: LinterRecommendation,
	verifiedImpact: { impactContext: LinterImpactContext } | null = null,
) => {
	if (!closedStatuses.has(rec.action.status)) return;
	recordImpact(rec, now(), verifiedImpact);
};

const requireActionable = (rids: string[]) => {
	const refused = rids.find((rid) => {
		const recommendation = linterRecommendationsMap.get(rid);
		return recommendation && !canActOnRecommendation(recommendation);
	});
	if (refused) throw denied({ recommendationRid: refused });
};

export const updateLinterRecommendations = (body: unknown) => {
	if (!body || typeof body !== "object") return {};
	const updates = body as Record<
		string,
		{ action?: Partial<LinterRecommendationAction> }
	>;
	requireActionable(Object.keys(updates));
	const out: Record<string, LinterRecommendation> = {};
	for (const [rid, patch] of Object.entries(updates)) {
		const existing = linterRecommendationsMap.get(rid);
		const actionPatch = patch?.action ?? {};
		if (existing) {
			existing.action = {
				...existing.action,
				...actionPatch,
				status: actionPatch.status ?? existing.action.status,
			};
			recordImpactIfResolved(existing);
			out[rid] = structuredClone(existing);
		}
	}
	saveState();
	return out;
};

export const createIssuesForLinterRecommendations = (body: unknown) => {
	const rids = Array.isArray(body)
		? stringList(body)
		: body && typeof body === "object"
			? stringList(
					(body as { recommendationRids?: unknown }).recommendationRids ??
						Object.keys(body as Record<string, unknown>),
				)
			: [];
	requireActionable(rids);
	const out: Record<string, LinterRecommendation> = {};
	for (const rid of rids) {
		const rec = linterRecommendationsMap.get(rid);
		if (!rec) continue;
		const issue = openIssue({
			title: `[Linter] ${rec.description.rule}`,
			description: rec.description.englishText,
			severity: "MEDIUM",
			linkedResourceRid: rec.resource.rid,
			assigneeIds: rec.action.assignedOwner
				? [rec.action.assignedOwner]
				: [me.id],
		});
		rec.action.issueRid = issue.rid;
		if (rec.action.status === "OPEN") rec.action.status = "UNDER_INVESTIGATION";
		out[rid] = structuredClone(rec);
	}
	saveState();
	return out;
};

const fixes: Record<
	string,
	{
		proposal: string;
		patch: Parameters<typeof patchSchedule>[1];
	}
> = {
	SCHEDULE_RETRIES_DISABLED: {
		proposal: "updateScheduleSettingsFixProposal",
		patch: { numJobAttempts: 3 },
	},
	SCHEDULE_UNNECESSARY_FORCE_BUILD: {
		proposal: "updateScheduleForceBuildFixProposal",
		patch: { forceBuild: false },
	},
	USER_SCOPED_SCHEDULE: {
		proposal: "updateScheduleTokenModeFixProposal",
		patch: { tokenMode: "SCOPED_TOKEN" },
	},
	SCHEDULE_ON_BRANCH: {
		proposal: "pauseScheduleFixProposal",
		patch: { enabled: false },
	},
	SCHEDULE_POTENTIALLY_UNUSED: {
		proposal: "pauseScheduleFixProposal",
		patch: { enabled: false },
	},
};

const assertCanFix = (rec: LinterRecommendation) => {
	if (rec.resource.type !== "SCHEDULE")
		throw new LinterError(404, "Linter:ScheduleNotFound", "NOT_FOUND", {
			scheduleRid: rec.resource.rid,
		});
	const schedule = deploymentSchedule(rec.resource.rid);
	if (!schedule)
		throw new LinterError(404, "Linter:ScheduleNotFound", "NOT_FOUND", {
			scheduleRid: rec.resource.rid,
		});
	if (!deploymentCanManage(schedule))
		throw new LinterError(
			403,
			"Linter:PermissionDenied",
			"PERMISSION_DENIED",
			{ scheduleRid: rec.resource.rid },
		);
	return schedule;
};

const recommendationOrThrow = (rid: unknown) => {
	const rec = linterRecommendationsMap.get(String(rid));
	if (!rec)
		throw new LinterError(404, "Linter:ResourceNotFound", "NOT_FOUND", {
			recommendationRid: String(rid),
		});
	return rec;
};

export const generateLinterFixProposal = (body: unknown) => {
	const req = (body ?? {}) as { recommendationRid?: unknown };
	const rec = recommendationOrThrow(req.recommendationRid);
	assertCanFix(rec);
	const fix = fixes[rec.description.rule];
	if (!fix)
		throw new LinterError(
			400,
			"Linter:AutoFixNotSupported",
			"INVALID_ARGUMENT",
			{ recommendationRid: rec.rid, rule: rec.description.rule },
		);
	if (closedStatuses.has(rec.action.status))
		throw new LinterError(
			409,
			"Linter:RecommendationAlreadyFixed",
			"CONFLICT",
			{ recommendationRid: rec.rid },
		);
	const proposalRid = `ri.linter.main.fix-proposal.${rec.rid.split(".").at(-1)}`;
	const proposal: LinterFixProposal = {
		rid: proposalRid,
		recommendationRid: rec.rid,
		proposalContent: {
			type: fix.proposal,
			[fix.proposal]: {},
		},
	};
	linterFixProposals.set(proposalRid, proposal);
	if (rec.action.status === "OPEN") rec.action.status = "FIX_PROPOSAL_GENERATED";
	saveState();
	return { fixProposal: structuredClone(proposal) };
};

export const acceptLinterFixProposal = (body: unknown) => {
	const req = (body ?? {}) as {
		recommendationRid?: unknown;
		fixProposalRid?: unknown;
	};
	const rec = recommendationOrThrow(req.recommendationRid);
	assertCanFix(rec);
	if (closedStatuses.has(rec.action.status))
		throw new LinterError(
			409,
			"Linter:RecommendationAlreadyFixed",
			"CONFLICT",
			{ recommendationRid: rec.rid },
		);
	const fix = fixes[rec.description.rule];
	const proposal = linterFixProposals.get(String(req.fixProposalRid));
	if (!fix || !proposal || proposal.recommendationRid !== rec.rid)
		throw new LinterError(
			400,
			"Linter:FixProposalInvalid",
			"INVALID_ARGUMENT",
			{ recommendationRid: rec.rid },
		);
	const beforeSavings = analyzedSavingsForResource(
		rec.resource.rid,
		rec.description.rule,
	);
	if (!patchSchedule(rec.resource.rid, fix.patch))
		throw new LinterError(
			404,
			"Linter:ScheduleNotFound",
			"NOT_FOUND",
			{ scheduleRid: rec.resource.rid },
		);
	const modificationMessage = `Applied automated fix for ${rec.description.rule} on ${rec.resource.rid}`;
	rec.action.status = "FIXED";
	rec.action.modificationMessage = modificationMessage;
	const verifiedImpact = measureVerifiedImpact(rec, beforeSavings);
	recordImpactIfResolved(rec, verifiedImpact);
	incrementSweepVerifiedCount(rec);
	saveState();
	return {
		newStatus: "FIXED",
		modificationMessage,
		response: {
			type: "acceptModifyScheduleFixProposalResponse",
			acceptModifyScheduleFixProposalResponse: {
				scheduleRid: rec.resource.rid,
			},
		},
	};
};

export const listImpactSummariesForSchedule = (
	sweepScheduleRid: string,
	lookbackDurationInDays?: number,
	readable?: LinterReadable,
): LinterImpactSummary[] => {
	const owner = linterSchedules.get(sweepScheduleRid);
	if (readable && owner && !readable.sweep(owner)) return [];
	const cutoff =
		typeof lookbackDurationInDays === "number" && lookbackDurationInDays > 0
			? Date.now() - lookbackDurationInDays * 86400 * 1000
			: 0;
	return linterImpactSummaries
		.filter(
			(item) =>
				item.sweepScheduleRid === sweepScheduleRid &&
				new Date(item.resolutionTime).getTime() >= cutoff,
		)
		.map((item) => structuredClone(item));
};

export const getImpactSummariesByScheduleMap = (
	body: unknown,
	readable?: LinterReadable,
) => {
	const req = (body ?? {}) as {
		sweepScheduleRids?: unknown;
		lookbackDurationInDays?: unknown;
	};
	const lookback =
		typeof req.lookbackDurationInDays === "number"
			? req.lookbackDurationInDays
			: undefined;
	const out: Record<string, LinterImpactSummary[]> = {};
	for (const rid of stringList(req.sweepScheduleRids)) {
		out[rid] = listImpactSummariesForSchedule(rid, lookback, readable);
	}
	return out;
};
