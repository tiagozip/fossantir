import { ontologyObjectTypeUsage } from "../services/ontology-metadata";
import { lintableSchedules } from "../services/scheduler";
import { byRid, filesOf, resources, txnsOf } from "./store";

export type AnalysisImpact = {
	estimatedBatchComputeSavings: number | null;
	estimatedDiskUsageSavings: number | null;
	estimatedIndexedStorageSavings: number | null;
	estimatedInteractiveComputeSavings: number | null;
	estimatedTotalSavings: number | null;
};

export type Finding = {
	rule: string;
	resource: { rid: string; type: string; branchId: string | null };
	projectRids: string[];
	englishText: string;
	impact: AnalysisImpact;
};

export type AnalysisScope =
	| { kind: "namespace"; rid: string }
	| { kind: "project"; rids: string[] }
	| { kind: "ontology"; rids: string[] };

export const analyzedRules = [
	"SCHEDULE_HAS_NAME",
	"SCHEDULE_HAS_DESCRIPTION",
	"SCHEDULE_HAS_VALID_SCOPE",
	"SCHEDULE_UNNECESSARY_FORCE_BUILD",
	"SCHEDULE_RETRIES_DISABLED",
	"USER_SCOPED_SCHEDULE",
	"SCHEDULE_ON_BRANCH",
	"SCHEDULE_POTENTIALLY_UNUSED",
	"SCHEDULE_ALWAYS_FAILS",
	"SCHEDULE_DOES_NOT_ABORT_ON_FAILURE",
	"SCHEDULE_EXCEEDED_DURATION_MODE_DISABLED",
	"DATASET_CAN_BUILD_LOCALLY",
	"INCREMENTAL_APPEND_DATASET_TOO_MANY_FILES",
	"OBJECT_TYPE_POTENTIALLY_UNUSED",
];

export const localBuildMaxBytes = 64 * 1024 * 1024;
export const tooManyFilesThreshold = 1000;
export const alwaysFailsRunCount = 3;
const defaultBranch = "master";

const noImpact = (): AnalysisImpact => ({
	estimatedBatchComputeSavings: 0,
	estimatedDiskUsageSavings: 0,
	estimatedIndexedStorageSavings: 0,
	estimatedInteractiveComputeSavings: 0,
	estimatedTotalSavings: 0,
});

const computeImpact = (seconds: number): AnalysisImpact => {
	const rounded = Math.max(0, Math.round(seconds));
	return {
		...noImpact(),
		estimatedBatchComputeSavings: rounded,
		estimatedTotalSavings: rounded,
	};
};

const ancestorsOf = (rid: string) => {
	const out: string[] = [];
	const seen = new Set<string>();
	let current = byRid(rid);
	while (current && !seen.has(current.rid)) {
		seen.add(current.rid);
		out.push(current.rid);
		current = current.parent ? byRid(current.parent) : undefined;
	}
	return out;
};

const inScope = (rid: string, scope: AnalysisScope) => {
	const chain = ancestorsOf(rid);
	const roots = scope.kind === "namespace" ? [scope.rid] : scope.rids;
	if (scope.kind === "namespace" && !byRid(scope.rid)) return false;
	return roots.some((root) => chain.includes(root));
};

const projectOf = (rid: string) =>
	ancestorsOf(rid)
		.map((ancestor) => byRid(ancestor))
		.find((item) => item?.type === "compass-project")?.rid;

const datasetBytes = (datasetRid: string) =>
	filesOf(datasetRid).reduce((sum, file) => sum + file.sizeBytes, 0);

const secondsPerBuild = (datasetRids: string[]) =>
	60 +
	Math.round(
		datasetRids.reduce((sum, rid) => sum + datasetBytes(rid), 0) / 250_000,
	);

export const analyzeScope = (
	scope: AnalysisScope,
	rules: Set<string>,
	nowMs = Date.now(),
): Finding[] => {
	const findings: Finding[] = [];
	const wants = (rule: string) => rules.has(rule);

	if (scope.kind === "ontology") {
		if (!wants("OBJECT_TYPE_POTENTIALLY_UNUSED")) return findings;
		const wanted = new Set(scope.rids);
		for (const ot of ontologyObjectTypeUsage()) {
			if (wanted.size && !wanted.has(ot.ontologyRid)) continue;
			if (ot.linked) continue;
			findings.push({
				rule: "OBJECT_TYPE_POTENTIALLY_UNUSED",
				resource: { rid: ot.rid, type: "OBJECT_TYPE", branchId: null },
				projectRids: [],
				englishText: `Object type ${ot.name} has no links to other object types, so it may be unused. Removing orphaned object types keeps the ontology lean.`,
				impact: noImpact(),
			});
		}
		return findings;
	}

	const schedules = lintableSchedules(nowMs);
	for (const schedule of schedules) {
		const inScopeProjects = schedule.projectRids.filter((rid) =>
			inScope(rid, scope),
		);
		if (!inScopeProjects.length) continue;
		const resource = {
			rid: schedule.rid,
			type: "SCHEDULE",
			branchId: schedule.branch,
		};
		const label = schedule.name.trim() || schedule.rid;
		const add = (
			rule: string,
			englishText: string,
			impact: AnalysisImpact = noImpact(),
		) =>
			findings.push({
				rule,
				resource,
				projectRids: inScopeProjects,
				englishText,
				impact,
			});
		const perRun = secondsPerBuild(schedule.datasetRids);

		if (wants("SCHEDULE_HAS_NAME") && !schedule.name.trim())
			add("SCHEDULE_HAS_NAME", `Schedule ${schedule.rid} has no name.`);
		if (wants("SCHEDULE_HAS_DESCRIPTION") && !schedule.description.trim())
			add(
				"SCHEDULE_HAS_DESCRIPTION",
				`Schedule ${label} has no description. Describing what it builds and why helps future maintainers.`,
			);
		if (
			wants("SCHEDULE_HAS_VALID_SCOPE") &&
			schedule.projectRids.some((rid) => byRid(rid)?.type !== "compass-project")
		)
			add(
				"SCHEDULE_HAS_VALID_SCOPE",
				`Schedule ${label} is scoped to a project that no longer exists.`,
			);
		if (wants("USER_SCOPED_SCHEDULE") && schedule.tokenMode === "USER_TOKEN")
			add(
				"USER_SCOPED_SCHEDULE",
				`${label} runs with a user-scoped token instead of a project-scoped token, so its runs depend on a single user's permissions.`,
			);
		if (wants("SCHEDULE_ALWAYS_FAILS")) {
			const latest = schedule.recentRuns.slice(0, alwaysFailsRunCount);
			if (
				latest.length === alwaysFailsRunCount &&
				latest.every((run) => run.status === "FAILED")
			)
				add(
					"SCHEDULE_ALWAYS_FAILS",
					`The last ${alwaysFailsRunCount} runs of ${label} all failed.`,
					computeImpact(perRun * schedule.monthlyRuns),
				);
		}
		if (!schedule.enabled) continue;
		if (
			wants("SCHEDULE_DOES_NOT_ABORT_ON_FAILURE") &&
			!schedule.abortOnFailure
		)
			add(
				"SCHEDULE_DOES_NOT_ABORT_ON_FAILURE",
				`${label} keeps building its remaining targets after a job fails. Aborting the build on the first failure stops wasted compute on downstream jobs that depend on the failed output.`,
				computeImpact(
					perRun *
						schedule.recentRuns.filter((run) => run.status === "FAILED")
							.length *
						0.5,
				),
			);
		if (
			wants("SCHEDULE_EXCEEDED_DURATION_MODE_DISABLED") &&
			!schedule.exceededDurationModeEnabled
		)
			add(
				"SCHEDULE_EXCEEDED_DURATION_MODE_DISABLED",
				`${label} has no maximum duration configured, so a hung or runaway job can run indefinitely. Enabling the exceeded-duration abort mode caps the compute a single run can consume.`,
				computeImpact(perRun * schedule.monthlyRuns * 0.1),
			);
		if (wants("SCHEDULE_UNNECESSARY_FORCE_BUILD") && schedule.forceBuild)
			add(
				"SCHEDULE_UNNECESSARY_FORCE_BUILD",
				`${label} forces a rebuild of its targets on every run even when their inputs are unchanged. Disabling force build skips up-to-date datasets.`,
				computeImpact(perRun * schedule.monthlyRuns * 0.5),
			);
		if (
			wants("SCHEDULE_RETRIES_DISABLED") &&
			(schedule.numJobAttempts ?? 1) <= 1
		)
			add(
				"SCHEDULE_RETRIES_DISABLED",
				`Retries are disabled for failed jobs on ${label}. Enabling retries improves resilience against transient compute failures.`,
				computeImpact(
					perRun *
						schedule.recentRuns.filter((run) => run.status === "FAILED").length,
				),
			);
		if (wants("SCHEDULE_ON_BRANCH") && schedule.branch !== defaultBranch)
			add(
				"SCHEDULE_ON_BRANCH",
				`${label} is running on branch ${schedule.branch} instead of ${defaultBranch}.`,
				computeImpact(perRun * schedule.monthlyRuns),
			);
		if (wants("SCHEDULE_POTENTIALLY_UNUSED") && !schedule.datasetRids.length)
			add(
				"SCHEDULE_POTENTIALLY_UNUSED",
				`${label} is enabled but has no build targets.`,
			);
	}

	const targeted = new Map<string, number>();
	for (const schedule of schedules)
		if (schedule.enabled)
			for (const rid of schedule.datasetRids)
				targeted.set(rid, (targeted.get(rid) ?? 0) + schedule.monthlyRuns);

	for (const dataset of resources) {
		if (dataset.type !== "dataset" || !inScope(dataset.rid, scope)) continue;
		const projectRid = projectOf(dataset.rid);
		const projectRids = projectRid ? [projectRid] : [];
		const resource = {
			rid: dataset.rid,
			type: "DATASET",
			branchId: defaultBranch,
		};
		const bytes = datasetBytes(dataset.rid);
		const committed = txnsOf(dataset.rid).some((t) => t.status === "COMMITTED");
		const monthly = targeted.get(dataset.rid);
		if (
			wants("DATASET_CAN_BUILD_LOCALLY") &&
			committed &&
			monthly !== undefined &&
			bytes <= localBuildMaxBytes
		)
			findings.push({
				rule: "DATASET_CAN_BUILD_LOCALLY",
				resource,
				projectRids,
				englishText: `Dataset ${dataset.name} is small enough to run with local compute instead of distributed executors.`,
				impact: computeImpact(secondsPerBuild([dataset.rid]) * monthly * 0.4),
			});
		const fileCount = filesOf(dataset.rid).length;
		if (
			wants("INCREMENTAL_APPEND_DATASET_TOO_MANY_FILES") &&
			fileCount >= tooManyFilesThreshold
		)
			findings.push({
				rule: "INCREMENTAL_APPEND_DATASET_TOO_MANY_FILES",
				resource,
				projectRids,
				englishText: `Dataset ${dataset.name} has ${fileCount} files. Compacting small files with a snapshot reduces read overhead.`,
				impact: noImpact(),
			});
	}
	return findings;
};

export const analyzedSavingsForResource = (
	resourceRid: string,
	rule: string,
	nowMs = Date.now(),
): number => {
	const projectRids = [
		...new Set(
			lintableSchedules(nowMs).flatMap((schedule) =>
				schedule.rid === resourceRid ? schedule.projectRids : [],
			),
		),
	];
	if (!projectRids.length) return 0;
	return analyzeScope({ kind: "project", rids: projectRids }, new Set([rule]), nowMs)
		.filter(
			(finding) =>
				finding.resource.rid === resourceRid && finding.rule === rule,
		)
		.reduce(
			(sum, finding) =>
				sum + (finding.impact.estimatedBatchComputeSavings ?? 0),
			0,
		);
};
