import { kvGet, kvWriter } from "../db";
import { authorize, requireWrite, requireWriteOn, visibilityFor } from "../lib/access";
import { handleJobSpecs, readable, storedJobSpec, storedJobSpecs } from "./job-specs";
import {
	type BuildRun,
	buildRuns,
	canceledRids,
	inputDatasetsOf,
	saveBuildRuns,
} from "../lib/build-runs";
import { depths, lineageEdges } from "../lib/dataset-lineage";
import {
	byRid,
	isDataset,
	me,
	now,
	type Resource,
	resources,
	txnsOf,
} from "../lib/store";
import { json, type Service } from "../router";
import { buildCodeOutput } from "./code-transform-build";
import { inputBranchOf, runPipelineBuild } from "./pipeline-executor";
import { propagateDatasetMarkings } from "../lib/lineage-markings";
import { addNotification } from "./notifications";
import { currentUser } from "../lib/current-user";

type Run = BuildRun & {
	graphRid?: string;
	dependsOn?: string[];
	inputTxns?: Record<string, string>;
	attempts?: number;
	maxRetries?: number;
	skipped?: boolean;
	cancelReason?: string;
};

type BuildPolicy = Record<string, unknown>;
type DatasetBuildPolicy = {
	defaultBuildPolicy: BuildPolicy;
	branchBuildPolicies: Record<string, BuildPolicy>;
};

const defaultPolicy = (): DatasetBuildPolicy => ({
	defaultBuildPolicy: { type: "always", always: {} },
	branchBuildPolicies: {},
});

const buildPolicies: Record<string, DatasetBuildPolicy> =
	(await kvGet<Record<string, DatasetBuildPolicy>>("build2", "policies")) ?? {};

const saveBuildPolicies = kvWriter("build2", "policies", () => buildPolicies);

const submittedJobSpecs =
	(await kvGet<Record<string, Record<string, unknown>>>("build2", "submitted-job-specs")) ?? {};
const saveSubmittedJobSpecs = kvWriter("build2", "submitted-job-specs", () => submittedJobSpecs);

const policyOf = (datasetRid: string, policies = buildPolicies): DatasetBuildPolicy => {
	const existing = Object.hasOwn(policies, datasetRid) ? policies[datasetRid] : undefined;
	if (!existing) return defaultPolicy();
	return {
		defaultBuildPolicy:
			existing.defaultBuildPolicy ?? defaultPolicy().defaultBuildPolicy,
		branchBuildPolicies: existing.branchBuildPolicies ?? {},
	};
};

let counter = 0;

const seeded = (ds: Resource): Run | undefined => {
	const txn = txnsOf(ds.rid)
		.filter((t) => t.status === "COMMITTED")
		.at(-1);
	if (!txn) return undefined;
	const buildRid = `ri.foundry.main.build.${ds.name}-seed`;
	const jobRid = `ri.foundry.main.job.${ds.name}-seed`;
	return {
		buildRid,
		jobRid,
		datasetRid: ds.rid,
		branch: txn.branchId,
		status:
			canceledRids.includes(buildRid) || canceledRids.includes(jobRid)
				? "CANCELED"
				: "SUCCEEDED",
		startedAt: txn.startedAt,
		finishedAt: txn.closedAt ?? txn.startedAt,
	};
};

const allRuns = () => {
	const seeds = resources
		.filter((r) => r.type === "dataset")
		.flatMap((ds) => seeded(ds) ?? [])
		.filter(
			(seed) =>
				!buildRuns.some(
					(run) => run.buildRid === seed.buildRid || run.jobRid === seed.jobRid,
				),
		);
	return [
		...seeds,
		...buildRuns.map((run) =>
			canceledRids.includes(run.buildRid) || canceledRids.includes(run.jobRid)
				? { ...run, status: "CANCELED" as const }
				: run,
		),
	];
};

export const latestJobRid = (datasetRid: string) =>
	allRuns()
		.filter((run) => run.datasetRid === datasetRid)
		.at(-1)?.jobRid;

export const hasJobSpecOn = (datasetRid: string, branch: string) =>
	allRuns().some(
		(run) => run.datasetRid === datasetRid && run.branch === branch,
	);

const inputDatasetRidsOf = (datasetRid: string) => inputDatasetsOf(datasetRid);

const jobSpecOf = (run: Run) => ({
	jobSpec: submittedJobSpecs[`${run.jobRid}:spec`] ?? {
		rid: `${run.jobRid}:spec`,
		workerType: "SNAPSHOT",
		computationParameters: { transforms: { transformType: "SNAPSHOT" } },
		inputSpecs: inputDatasetRidsOf(run.datasetRid).map((datasetRid) => ({
			inputType: "dataset",
			datasetLocator: {
				datasetRid,
				branchId: run.branch,
				datasetProperties: {},
			},
		})),
		outputSpecs: [
			{
				outputType: "dataset",
				datasetLocator: {
					datasetRid: run.datasetRid,
					branchId: run.branch,
					datasetProperties: {},
				},
			},
		],
		runtimeParameters: {},
		permissions: {
			canRun: true,
			canEdit: false,
			canRemove: false,
			canView: true,
		},
	},
});

const stagesOf = (run: Run) => {
	const startMs = Date.parse(run.startedAt) || Date.now();
	const finishMs = Math.max(
		startMs + 4000,
		Date.parse(run.finishedAt) || startMs + 5000,
	);
	const span = finishMs - startMs;
	const t0 = new Date(startMs).toISOString();
	const t1 = new Date(startMs + Math.round(span * 0.15)).toISOString();
	const t2 = new Date(startMs + Math.round(span * 0.35)).toISOString();
	const t3 = new Date(startMs + Math.round(span * 0.85)).toISOString();
	const t4 = new Date(finishMs).toISOString();
	return [
		{
			status: { namespace: "BUILD2", name: "QUEUED" },
			startTime: t0,
			endTime: t1,
		},
		{
			status: { namespace: "TRANSFORMS_WORKER", name: "INITIALIZING_MODULE" },
			startTime: t1,
			endTime: t2,
		},
		{
			status: { namespace: "TRANSFORMS_WORKER", name: "RUNNING" },
			startTime: t2,
			endTime: t3,
		},
		{
			status: {
				namespace: "TRANSFORMS_WORKER",
				name: "COMMITTING_TRANSACTIONS",
			},
			startTime: t3,
			endTime: t4,
		},
	];
};

const buildGroupRidOf = (run: Run) => `${run.buildRid}:group`;

const jobReport = (run: Run) => ({
	runRid: `${run.jobRid}:run:0`,
	stages: stagesOf(run),
	rid: run.jobRid,
	jobRid: run.jobRid,
	buildRid: run.buildRid,
	jobStatus: run.status,
	status: run.status,
	jobDetails:
		run.jobDetails ??
		run.cancelReason ??
		run.error ??
		`Build ${run.buildRid} completed with status ${run.status} for dataset ${run.datasetRid} on branch ${run.branch}.`,
	branch: run.branch,
	userId: me.id,
	outputDatasetRids: [run.datasetRid],
	inputDatasetRids: inputDatasetRidsOf(run.datasetRid),
	datasetRid: run.datasetRid,
	jobSpecRid: `${run.jobRid}.spec`,
	jobType: "SNAPSHOT",
	graphRid: run.graphRid,
	dependsOn: run.dependsOn ?? [],
	attempts: run.attempts ?? (isRunning(run.status) ? 0 : 1),
	skipped: run.skipped ?? false,
	cancelReason: run.cancelReason,
	submittedTime: run.startedAt,
	startTime: run.startedAt,
	finishedTime: run.finishedAt,
	finishTime: run.finishedAt,
	resolvedOutputSpecs: [
		{
			outputType: "dataset",
			datasetLocator: {
				datasetRid: run.datasetRid,
				branchId: run.branch,
				datasetProperties: {},
			},
		},
	],
});

const buildReport = (run: Run) => ({
	rid: run.buildRid,
	buildRid: run.buildRid,
	buildGroupRid: buildGroupRidOf(run),
	buildStatus: run.status,
	status: run.status,
	branch: run.branch,
	userId: me.id,
	jobRids: [run.jobRid],
	jobs: [jobReport(run)],
	datasetRids: [run.datasetRid],
	submittedTime: run.startedAt,
	startTime: run.startedAt,
	finishedTime: run.finishedAt,
	finishTime: run.finishedAt,
});

const buildGroupReport = (run: Run) => ({
	rid: buildGroupRidOf(run),
	buildGroupRid: buildGroupRidOf(run),
	buildRids: [run.buildRid],
	branchFallbacks: { branches: [run.branch] },
	userId: me.id,
	submittedTime: run.startedAt,
});

const decoratedJobReport = (run: Run) => ({
	...jobReport(run),
	jobReport: jobReport(run),
	jobSpec: jobSpecOf(run).jobSpec,
});

const decoratedBuildReport = (run: Run) => ({
	...buildReport(run),
	buildReport: buildReport(run),
	jobReports: { [run.jobRid]: jobReport(run) },
});

const buildSummary = (run: Run) => ({
	buildRid: run.buildRid,
	buildId: run.buildRid,
	buildStatus: run.status,
	branch: run.branch,
	userId: me.id,
	startTime: run.startedAt,
	finishTime: run.finishedAt,
	jobs: [
		{
			jobRid: run.jobRid,
			jobStatus: run.status,
			outputDatasetRids: [run.datasetRid],
		},
	],
});

const findBuild = (rid: string) => allRuns().find((r) => r.buildRid === rid);
const findJob = (rid: string) => allRuns().find((r) => r.jobRid === rid);
const findBuildGroup = (rid: string) =>
	allRuns().find(
		(r) =>
			buildGroupRidOf(r) === rid || r.buildRid === rid.replace(/:group$/, ""),
	);

const isRunning = (status: Run["status"]) =>
	status === "RUNNING" || status === "WAITING";

const activeGraphs = new Map<string, { canceled: boolean }>();

const cancelGraph = (graphRid: string, reason: string) => {
	const state = activeGraphs.get(graphRid);
	if (state) state.canceled = true;
	for (const run of buildRuns as Run[]) {
		if (run.graphRid !== graphRid || !isRunning(run.status)) continue;
		run.status = "CANCELED";
		run.cancelReason = reason;
		run.finishedAt = now();
	}
};

const cancelBuildRun = async (rid: string) => {
	const existing = buildRuns.find(
		(r) =>
			r.buildRid === rid || r.jobRid === rid || (r as Run).graphRid === rid,
	) as Run | undefined;
	if (existing) {
		if (existing.graphRid) cancelGraph(existing.graphRid, "build canceled");
		existing.status = "CANCELED";
		existing.finishedAt = now();
		await saveBuildRuns();
		return existing;
	}
	const seed = allRuns().find((r) => r.buildRid === rid || r.jobRid === rid);
	if (!seed) return undefined;
	const canceled: Run = {
		...seed,
		status: "CANCELED",
		finishedAt: now(),
	};
	buildRuns.push(canceled);
	await saveBuildRuns();
	return canceled;
};

const stepLogsOf = (run: Run, step: string) => {
	const lines = [
		`[step ${step}] job ${run.jobRid} (build ${run.buildRid})`,
		`dataset: ${run.datasetRid} (${run.branch})`,
		`started: ${run.startedAt}`,
		`status: ${run.status}`,
	];
	if (run.transactionRid) lines.push(`transaction: ${run.transactionRid}`);
	if (run.error) lines.push(`error: ${run.error}`);
	if (run.finishedAt) lines.push(`finished: ${run.finishedAt}`);
	return `${lines.join("\n")}\n`;
};

const codeScanReportOf = (run: Run) =>
	JSON.stringify({
		jobRid: run.jobRid,
		buildRid: run.buildRid,
		datasetRid: run.datasetRid,
		branch: run.branch,
		status: run.status,
		findings: [],
		scannedAt: run.finishedAt || run.startedAt,
	});

const ridsOf = (body: unknown, field?: string): string[] => {
	if (Array.isArray(body)) return body.filter((x) => typeof x === "string");
	if (!body || typeof body !== "object") return [];
	if (field) {
		const value = (body as Record<string, unknown>)[field];
		return Array.isArray(value) ? value.filter((x) => typeof x === "string") : [];
	}
	return Object.values(body).flatMap((v) =>
		Array.isArray(v) ? v.filter((x) => typeof x === "string") : [],
	);
};

const byRids = <T>(
	rids: string[],
	find: (rid: string) => Run | undefined,
	shape: (run: Run) => T,
) =>
	Object.fromEntries(
		rids.flatMap((rid) => {
			const run = find(rid);
			return run ? [[rid, shape(run)]] : [];
		}),
	);

const branchesForDataset = async (datasetRid: string) => [
	...new Set([
		...allRuns()
			.filter((run) => run.datasetRid === datasetRid)
			.map((run) => run.branch),
		...(await storedJobSpecs(datasetRid)).map((stored) => stored.branch),
	]),
];

const jobSpecForDataset = async (datasetRid: string, branch?: string, fallbacks?: unknown) => {
	const names = Array.isArray(fallbacks) ? fallbacks.filter((name): name is string => typeof name === "string") : [];
	for (const name of [branch, ...names]) {
		const stored = await storedJobSpec(datasetRid, name);
		if (stored) return stored;
		const run = allRuns()
			.filter((item) => item.datasetRid === datasetRid && (!name || item.branch === name))
			.at(-1);
		if (run) return jobSpecOf(run);
	}
	return undefined;
};

const jobSpecsForDatasets = async (datasetRids: string[], branch?: string, fallbacks?: unknown) => {
	const found = await Promise.all(datasetRids.map(async (rid) => [rid, await jobSpecForDataset(rid, branch, fallbacks)] as const));
	return Object.fromEntries(found.filter(([, spec]) => spec));
};

const downstreamRunsOf = (datasetRid: string, branch: string, depth = 1) => {
	const out: Run[] = [];
	const seen = new Set<string>();
	let frontier = [datasetRid];
	for (let level = 0; frontier.length && level < Math.max(1, depth); level += 1) {
		const next: string[] = [];
		for (const rid of frontier) {
			const matches = allRuns().filter(
				(run) =>
					run.branch === branch &&
					inputDatasetRidsOf(run.datasetRid).includes(rid) &&
					!seen.has(run.jobRid),
			);
			for (const run of matches) {
				seen.add(run.jobRid);
				out.push(run);
				next.push(run.datasetRid);
			}
		}
		frontier = next;
	}
	return out;
};

const upstreamRunsOf = (datasetRid: string, branch: string, depth = 1) => {
	const out: Run[] = [];
	const seen = new Set<string>();
	let frontier = [datasetRid];
	for (let level = 0; frontier.length && level < Math.max(1, depth); level += 1) {
		const next = frontier.flatMap(inputDatasetRidsOf);
		for (const rid of next) {
			const run = allRuns()
				.filter((item) => item.datasetRid === rid && item.branch === branch)
				.at(-1);
			if (!run || seen.has(run.jobRid)) continue;
			seen.add(run.jobRid);
			out.push(run);
		}
		frontier = next;
	}
	return out;
};

const notFound = (rid: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { rid },
		},
		{ status: 404 },
	);

const empty = () => new Response(null, { status: 204 });

const selectedDatasets = (selections: unknown) => {
	if (!Array.isArray(selections)) return [];
	const rids = selections.flatMap((selection) => {
		if (selection?.type === "single") return selection.single?.datasetRid ? [selection.single.datasetRid] : [];
		if (selection?.type === "datasets")
			return (selection.datasets?.datasetRids ?? []) as string[];
		if (selection?.type !== "jobSpecs") return [];
		return ((selection.jobSpecs?.jobSpecRids ?? []) as string[]).flatMap(
			(rid) => {
				const run = allRuns().find(
					(item) =>
						rid === `${item.jobRid}:spec` || rid === `${item.jobRid}.spec`,
				);
				return run ? [run.datasetRid] : [];
			},
		);
	});
	return [...new Set(rids)];
};

export const startRun = async (datasetRid: string, branch: string) => {
	counter += 1;
	const ts = now();
	const name = resources.find((r) => r.rid === datasetRid)?.name ?? "dataset";
	const stamp = `${Date.now()}-${counter}`;
	let status: Run["status"] = "SUCCEEDED";
	let transactionRid: string | undefined;
	let error: string | undefined;
	try {
		const out =
			(await runPipelineBuild(datasetRid, branch)) ??
			(await buildCodeOutput(datasetRid, branch));
		if (!out && !byRid(datasetRid))
			throw new Error(`No pipeline targets dataset ${datasetRid}`);
		transactionRid = out?.transactionRid;
	} catch (caught) {
		status = "FAILED";
		error = caught instanceof Error ? caught.message : String(caught);
	}
	const run: Run = {
		buildRid: `ri.foundry.main.build.${name}-${stamp}`,
		jobRid: `ri.foundry.main.job.${name}-${stamp}`,
		datasetRid,
		branch,
		status,
		startedAt: ts,
		finishedAt: now(),
		transactionRid,
		error,
	};
	buildRuns.push(run);
	await addNotification(
		currentUser().id,
		status === "SUCCEEDED" ? "build2:build-succeeded" : "build2:build-failed",
		{ buildRid: run.buildRid },
	);
	await saveBuildRuns();
	return run;
};

const upstreamOf = (rid: string) => {
	const lineage = [...depths(lineageEdges(), [rid], "up").keys()].filter(
		(other) => other !== rid && isDataset(other),
	);
	return [...new Set([...inputDatasetsOf(rid), ...lineage])].filter(
		(other) => other !== rid,
	);
};

export const resolveBuildGraph = (
	targets: string[],
	includeUpstream = false,
) => {
	const nodes = new Set(targets);
	if (includeUpstream) {
		const queue = [...nodes];
		for (let rid = queue.shift(); rid; rid = queue.shift()) {
			for (const up of upstreamOf(rid)) {
				if (nodes.has(up)) continue;
				nodes.add(up);
				queue.push(up);
			}
		}
	}
	const deps = new Map<string, string[]>(
		[...nodes].map((rid) => [
			rid,
			upstreamOf(rid).filter((other) => nodes.has(other)),
		]),
	);
	const pending = new Map([...deps].map(([rid, d]) => [rid, d.length]));
	const order: string[] = [];
	const ready = [...nodes].filter((rid) => pending.get(rid) === 0);
	for (let rid = ready.shift(); rid; rid = ready.shift()) {
		order.push(rid);
		for (const [candidate, d] of deps) {
			if (!d.includes(rid)) continue;
			const left = (pending.get(candidate) ?? 0) - 1;
			pending.set(candidate, left);
			if (left === 0) ready.push(candidate);
		}
	}
	const cyclic = [...nodes].filter((rid) => !order.includes(rid));
	return { order, cyclic, deps };
};

export type BuildGraphExec = (
	datasetRid: string,
	branch: string,
) => Promise<{ transactionRid?: string } | undefined>;

export type BuildGraphOptions = {
	branch?: string;
	force?: boolean;
	concurrency?: number;
	retries?: number | Record<string, number>;
	includeUpstream?: boolean;
	exec?: BuildGraphExec;
};

const defaultExec: BuildGraphExec = async (datasetRid, branch) => {
	const out = (await runPipelineBuild(datasetRid, branch)) ?? (await buildCodeOutput(datasetRid, branch));
	if (!out && !byRid(datasetRid))
		throw new Error(`No pipeline targets dataset ${datasetRid}`);
	return out;
};

const lastCommitted = (datasetRid: string, branch: string) =>
	txnsOf(datasetRid)
		.filter((t) => t.status === "COMMITTED" && t.branchId === branch)
		.at(-1)?.rid ?? "";

const inputSignature = (datasetRid: string, branch: string) =>
	Object.fromEntries(
		inputDatasetsOf(datasetRid).map((rid) => [
			rid,
			lastCommitted(rid, inputBranchOf(rid, branch)),
		]),
	);

const sameSignature = (a: Record<string, string>, b: Record<string, string>) => {
	const keys = Object.keys(a);
	return (
		keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key])
	);
};

const nameOf = (rid: string) => byRid(rid)?.name ?? rid;

export const runBuildGraph = async (
	targets: string[],
	options: BuildGraphOptions = {},
) => {
	const branch = options.branch ?? "master";
	const exec = options.exec ?? defaultExec;
	const cap = Math.max(1, Math.floor(options.concurrency ?? 4));
	const { order, cyclic, deps } = resolveBuildGraph(
		targets,
		options.includeUpstream,
	);
	counter += 1;
	const stamp = `${Date.now()}-${counter}`;
	const graphRid = `ri.foundry.main.build.graph-${stamp}`;
	const submitted = now();
	const runs = new Map<string, Run>();
	for (const [index, rid] of [...order, ...cyclic].entries()) {
		const retries =
			typeof options.retries === "number"
				? options.retries
				: (options.retries?.[rid] ?? 0);
		const run: Run = {
			buildRid: `ri.foundry.main.build.${nameOf(rid)}-${stamp}-${index}`,
			jobRid: `ri.foundry.main.job.${nameOf(rid)}-${stamp}-${index}`,
			datasetRid: rid,
			branch,
			status: cyclic.includes(rid) ? "FAILED" : "WAITING",
			startedAt: submitted,
			finishedAt: submitted,
			graphRid,
			dependsOn: deps.get(rid) ?? [],
			maxRetries: Math.max(0, Math.floor(retries)),
			attempts: 0,
		};
		if (cyclic.includes(rid)) run.error = "dependency cycle between datasets";
		runs.set(rid, run);
		buildRuns.push(run);
	}
	const state = { canceled: false };
	activeGraphs.set(graphRid, state);
	await saveBuildRuns();

	const terminate = (run: Run, status: Run["status"], detail?: string) => {
		run.finishedAt = now();
		if (run.status === "CANCELED") return;
		run.status = status;
		if (status === "CANCELED") run.cancelReason = detail;
		if (status === "FAILED") run.error = detail;
	};

	const launch = async (run: Run) => {
		run.startedAt = now();
		const signature = inputSignature(run.datasetRid, branch);
		run.inputTxns = signature;
		const previous = (buildRuns as Run[])
			.filter(
				(r) =>
					r !== run &&
					r.datasetRid === run.datasetRid &&
					r.branch === branch &&
					r.status === "SUCCEEDED" &&
					r.inputTxns,
			)
			.at(-1);
		const upToDate =
			!options.force &&
			previous?.inputTxns &&
			sameSignature(previous.inputTxns, signature) &&
			(!previous.transactionRid ||
				lastCommitted(run.datasetRid, branch) === previous.transactionRid);
		if (upToDate && previous) {
			propagateDatasetMarkings(run.datasetRid, upstreamOf(run.datasetRid));
			run.skipped = true;
			run.transactionRid = previous.transactionRid;
			run.jobDetails =
				"Skipped: inputs unchanged since the last successful build.";
			terminate(run, "SUCCEEDED");
			return;
		}
		const limit = (run.maxRetries ?? 0) + 1;
		let failure = "";
		for (let attempt = 1; attempt <= limit; attempt++) {
			if (state.canceled || run.status === "CANCELED") break;
			run.attempts = attempt;
			try {
				const out = await exec(run.datasetRid, branch);
				if (state.canceled || run.status === "CANCELED") break;
				run.transactionRid = out?.transactionRid;
				run.error = undefined;
				terminate(run, "SUCCEEDED");
				return;
			} catch (caught) {
				failure = caught instanceof Error ? caught.message : String(caught);
			}
		}
		if (state.canceled) terminate(run, "CANCELED", "build canceled");
		else terminate(run, "FAILED", failure);
	};

	await new Promise<void>((resolve) => {
		let active = 0;
		const settle = () => {
			const pending = [...runs.values()].filter((r) => r.status === "WAITING");
			for (let changed = true; changed; ) {
				changed = false;
				for (const run of pending) {
					if (run.status !== "WAITING") continue;
					const blocker = (run.dependsOn ?? [])
						.map((rid) => runs.get(rid))
						.find(
							(dep) => dep?.status === "FAILED" || dep?.status === "CANCELED",
						);
					const reason = state.canceled
						? "build canceled"
						: blocker
							? `upstream job for ${nameOf(blocker.datasetRid)} ${blocker.status === "FAILED" ? "failed" : "was canceled"}`
							: undefined;
					if (!reason) continue;
					terminate(run, "CANCELED", reason);
					changed = true;
				}
			}
			let launched = false;
			for (const run of pending) {
				if (active >= cap) break;
				if (run.status !== "WAITING") continue;
				const ready = (run.dependsOn ?? []).every(
					(rid) => runs.get(rid)?.status === "SUCCEEDED",
				);
				if (!ready) continue;
				run.status = "RUNNING";
				active++;
				launched = true;
				launch(run)
					.catch((caught) =>
						terminate(
							run,
							"FAILED",
							caught instanceof Error ? caught.message : String(caught),
						),
					)
					.finally(async () => {
						active--;
						await saveBuildRuns();
						settle();
					});
			}
			if (active > 0 || launched) return;
			for (const run of pending)
				if (run.status === "WAITING")
					terminate(run, "CANCELED", "dependencies could not be resolved");
			resolve();
		};
		settle();
	});

	activeGraphs.delete(graphRid);
	for (const run of runs.values()) {
		if (run.skipped || run.status === "CANCELED") continue;
		await addNotification(
			currentUser().id,
			run.status === "SUCCEEDED"
				? "build2:build-succeeded"
				: "build2:build-failed",
			{ buildRid: run.buildRid },
		);
	}
	await saveBuildRuns();
	return { graphRid, runs: [...runs.values()] };
};

const decode = (s: string) => decodeURIComponent(s);

const svc: Service = {
	name: "build2",
	prefix: "/build2/api",
	handle: async (context) => {
		const { path, method, url, body } = context;
		const rest = path.slice("/build2/api".length);
		const parts = rest.split("/").filter(Boolean);
		const [area, a, b, c] = parts.map(decode);

		if (method === "POST" && rest === "/query") {
			const input = ((await body()) ?? {}) as { datasetRids?: string[]; datasetRid?: string; buildRids?: string[]; branch?: string; status?: string; pageSize?: number; pageOffset?: number };
			const policies = (await kvGet<Record<string, DatasetBuildPolicy>>("build2", "policies")) ?? {};
			const visible = await visibilityFor();
			const requested = Array.isArray(input.datasetRids) ? input.datasetRids : input.datasetRid ? [input.datasetRid] : [];
			const matching = allRuns().filter((run) => visible(run.datasetRid) && (!requested.length || requested.includes(run.datasetRid)) && (!Array.isArray(input.buildRids) || input.buildRids.includes(run.buildRid)) && (!input.branch || input.branch === run.branch) && (!input.status || input.status === run.status)).sort((left, right) => right.startedAt.localeCompare(left.startedAt) || left.buildRid.localeCompare(right.buildRid));
			const offset = Math.max(0, Number(input.pageOffset) || 0);
			const size = Math.max(1, Math.min(1000, Number(input.pageSize) || 100));
			const selected = matching.slice(offset, offset + size);
			const builds = selected.map(buildReport);
			return json({ builds, jobs: selected.map((run) => ({ jobRid: run.jobRid, buildRid: run.buildRid, datasetRid: run.datasetRid, status: run.status })), policies: Object.fromEntries(requested.filter((rid) => typeof rid === "string" && isDataset(rid) && visible(rid)).map((rid) => [rid, policies[rid] ?? defaultPolicy()])), edges: lineageEdges().filter((edge) => visible(edge.from) && visible(edge.to) && (requested.includes(edge.from) || requested.includes(edge.to))), nextPageToken: offset + size < matching.length ? String(offset + size) : null });
		}

		if (area === "builds") {
			if (method === "GET" && a === "graph") {
				const repositoryRid = url.searchParams.get("repositoryRid");
				const ref = url.searchParams.get("ref");
				const startBuildRid = url.searchParams.get("startBuildRid");
				const pageSize = Number(url.searchParams.get("pageSize") ?? 0);
				const visible = await visibilityFor();
				let list = allRuns().filter(
					(r) =>
						visible(r.datasetRid) &&
						(!repositoryRid || r.datasetRid === repositoryRid) &&
						(!ref || r.branch === ref),
				);
				if (startBuildRid) {
					const idx = list.findIndex((r) => r.buildRid === startBuildRid);
					if (idx >= 0) list = list.slice(idx);
				}
				const paged =
					pageSize > 0 && list.length > pageSize
						? list.slice(0, pageSize)
						: list;
				const nextPageToken =
					pageSize > 0 && list.length > pageSize
						? (list[pageSize]?.buildRid ?? null)
						: null;
				const builds = paged.map(buildReport);
				const jobs = paged.map((r) => ({
					rid: r.jobRid,
					jobRid: r.jobRid,
					buildRid: r.buildRid,
					type: "SNAPSHOT",
					createdAt: r.startedAt,
					parameters: {
						repositoryTarget: {
							repositoryRid: r.datasetRid,
							refName: r.branch,
						},
						filePaths: [],
					},
				}));
				const buildStatus = Object.fromEntries(
					paged.map((r) => [r.buildRid, r.status]),
				);
				const jobStatus = Object.fromEntries(
					paged.map((r) => [r.jobRid, r.status]),
				);
				return json({
					builds,
					values: builds,
					jobs,
					buildStatus,
					jobStatus,
					nextPageToken,
				});
			}
			if (method === "POST" && a === "batch" && b === "status-report") {
				const rids = ridsOf(await body(), "buildRids");
				return json(
					byRids(rids, findBuild, (r) => ({
						buildRid: r.buildRid,
						buildStatus: r.status,
						status: r.status,
					})),
				);
			}
			if (method === "POST" && a === "batch" && b === "builds-for-jobs") {
				const rids = ridsOf(await body(), "jobRids");
				return json(byRids(rids, findJob, (r) => r.buildRid));
			}
			if (method === "POST" && !a) {
				const req = (await body()) as { datasetRid?: string; branch?: string };
				const datasetRid = req?.datasetRid ?? allRuns()[0]?.datasetRid;
				if (datasetRid) await requireWrite(datasetRid);
				if (!datasetRid)
					return json(
						{
							errorCode: "INVALID_ARGUMENT",
							errorName: "Default:InvalidArgument",
							errorInstanceId: crypto.randomUUID(),
							parameters: {},
						},
						{ status: 400 },
					);
				return json(
					buildSummary(await startRun(datasetRid, req?.branch ?? "master")),
				);
			}
			if (method === "GET" && b === "full-summary") {
				const run = findBuild(a);
				return run ? json(buildSummary(run)) : notFound(a);
			}
			if (method === "POST" && b === "abort") {
				const target = findBuild(a);
				if (target) await requireWrite(target.datasetRid);
				const run = await cancelBuildRun(a);
				return run ? empty() : notFound(a);
			}
			if (method === "GET" && c === "logs") {
				if (!/^\d+$/.test(b ?? "")) return json({ errorCode: "INVALID_ARGUMENT", errorName: "BuildService:InvalidStepNumber", parameters: { stepNumber: b } }, 400);
				const run = findJob(a) ?? findBuild(a);
				if (!run) return notFound(a);
				return new Response(stepLogsOf(run, b), {
					headers: { "content-type": "application/octet-stream" },
				});
			}
			if (method === "GET" && b === "code-scan-report") {
				const run = findJob(a) ?? findBuild(a);
				if (!run) return notFound(a);
				return new Response(codeScanReportOf(run), {
					headers: { "content-type": "application/octet-stream" },
				});
			}
			return undefined;
		}

		if (area === "info") {
			if (method === "GET" && (a === "builds2" || a === "builds") && b) {
				const run = findBuild(b);
				return run ? json(buildReport(run)) : notFound(b);
			}
			if (method === "GET" && a === "jobs3" && b && c === "runs")
				return json(findJob(b) ? [jobReport(findJob(b) as Run)] : []);
			if (
				method === "GET" &&
				(a === "jobs3" || a === "jobs") &&
				b &&
				c === "can-view-report"
			) {
				const run = findJob(b);
				return json(run ? (await authorize(run.datasetRid)).allowed : false);
			}
			if (method === "GET" && (a === "jobs3" || a === "jobs2" || a === "jobs") && b) {
				const run = findJob(b);
				return run ? json(jobReport(run)) : notFound(b);
			}
			if (method === "GET" && a === "build-groups" && b) {
				const run = findBuildGroup(b);
				return run ? json(buildGroupReport(run)) : notFound(b);
			}
			if (method === "GET" && a === "events" && b === "offset")
				return json(allRuns().length);
			if (method === "POST" && a === "builds" && b === "running") {
				const req = (await body()) as {
					datasetRids?: string[];
					branch?: string;
					buildRids?: string[];
				};
				const datasets = Array.isArray(req?.datasetRids) ? req.datasetRids : [];
				const builds = Array.isArray(req?.buildRids) ? req.buildRids : [];
				const running = allRuns()
					.filter(
						(r) =>
							isRunning(r.status) &&
							(!datasets.length || datasets.includes(r.datasetRid)) &&
							(!builds.length || builds.includes(r.buildRid)) &&
							(!req?.branch || r.branch === req.branch),
					)
					.map(buildReport);
				return json(running);
			}
			if (method === "POST" && a === "builds" && b === "decorated") {
				const req = await body();
				if (
					req &&
					typeof req === "object" &&
					!Array.isArray(req) &&
					typeof (req as { buildRid?: unknown }).buildRid === "string"
				) {
					const rid = (req as { buildRid: string }).buildRid;
					const run = findBuild(rid);
					return run ? json(decoratedBuildReport(run)) : notFound(rid);
				}
				return json(byRids(ridsOf(req, "buildRids"), findBuild, decoratedBuildReport));
			}
			if (method === "POST" && a === "jobs" && b === "decorated") {
				const req = await body();
				if (
					req &&
					typeof req === "object" &&
					!Array.isArray(req) &&
					typeof (req as { jobRid?: unknown }).jobRid === "string"
				) {
					const rid = (req as { jobRid: string }).jobRid;
					const run = findJob(rid);
					return run ? json(decoratedJobReport(run)) : notFound(rid);
				}
				return json(byRids(ridsOf(req, "jobRids"), findJob, decoratedJobReport));
			}
			if (method === "POST" && a === "builds")
				return json(byRids(ridsOf(await body(), "buildRids"), findBuild, buildReport));
			if (method === "POST" && a === "jobs3" && b === "runs")
				return json(
					byRids(ridsOf(await body(), "jobRids"), findJob, (r) => [jobReport(r)]),
				);
			if (method === "POST" && (a === "jobs4" || a === "jobs3" || a === "jobs2" || a === "jobs"))
				return json(byRids(ridsOf(await body(), "jobRids"), findJob, jobReport));
			if (method === "POST" && a === "groups")
				return json(
					byRids(
						ridsOf(await body(), "buildGroupRids"),
						findBuildGroup,
						buildGroupReport,
					),
				);
			if (method === "POST" && a === "queues") {
				const req = (await body()) as {
					datasetRids?: string[];
					branch?: string;
				};
				const datasetRids = ridsOf(req, "datasetRids");
				const branch = typeof req?.branch === "string" ? req.branch : undefined;
				const runs = allRuns();
				return json(
					Object.fromEntries(
						datasetRids.map((datasetRid) => {
							const matching = runs.filter(
								(r) =>
									r.datasetRid === datasetRid &&
									(!branch || r.branch === branch),
							);
							const active = matching.filter((r) => isRunning(r.status));
							const queued = active.length ? active : matching.slice(-1);
							return [
								datasetRid,
								{
									datasetRid,
									branch: branch ?? queued[0]?.branch ?? "master",
									jobRids: queued.map((r) => r.jobRid),
									maximumResources: { vCpus: 8, vGpus: 0 },
									usedResources: { vCpus: active.length * 2, vGpus: 0 },
								},
							];
						}),
					),
				);
			}
			if (method === "POST" && a === "events") {
				const req = (await body()) as {
					buildRids?: string[];
					jobRids?: string[];
					datasetRids?: string[];
				};
				const queryOffset = url.searchParams.get("lastSeenOffset");
				const bodyOffset = (req as { lastSeenOffset?: number } | undefined)
					?.lastSeenOffset;
				const offset = Math.max(0, Number(queryOffset ?? bodyOffset ?? 0) || 0);
				const buildFilter = Array.isArray(req?.buildRids) ? req.buildRids : [];
				const jobFilter = Array.isArray(req?.jobRids) ? req.jobRids : [];
				const dsFilter = Array.isArray(req?.datasetRids) ? req.datasetRids : [];
				const runs = allRuns();
				const events = runs
					.map((r, idx) => ({ run: r, offset: idx + 1 }))
					.filter(
						({ run, offset: idx }) =>
							idx > offset &&
							(!buildFilter.length || buildFilter.includes(run.buildRid)) &&
							(!jobFilter.length || jobFilter.includes(run.jobRid)) &&
							(!dsFilter.length || dsFilter.includes(run.datasetRid)),
					)
					.map(({ run, offset: idx }) => ({
						offset: idx,
						timestamp: run.finishedAt || run.startedAt,
						buildRid: run.buildRid,
						jobRid: run.jobRid,
						datasetRid: run.datasetRid,
						branch: run.branch,
						status: run.status,
						type: "buildStatusChanged",
						buildStatusChanged: {
							buildRid: run.buildRid,
							jobRid: run.jobRid,
							buildStatus: run.status,
							jobStatus: run.status,
						},
					}));
				return json({ events, lastSeenOffset: runs.length });
			}
			return undefined;
		}

		if (area === "manager") {
			if (a?.startsWith("can-")) {
				if (method === "GET") {
					if (!b) return json(true);
					if (a === "can-cancel-jobs-in-build") {
						const run = findBuild(b);
						return json(Boolean(run && run.status !== "CANCELED"));
					}
					if (a === "can-rerun-build") return json(Boolean(findBuild(b)));
					if (a === "can-rerun-job-with-debug")
						return json(Boolean(findJob(b)));
					return json(Boolean(findBuild(b) ?? findJob(b)));
				}
				if (method === "POST") {
					const field = a === "can-cancel-jobs-in-builds" || a === "can-rerun-builds" ? "buildRids" : "jobRids";
					const rids = ridsOf(await body(), field);
					if (a === "can-cancel-jobs-in-builds") {
						return json(
							Object.fromEntries(
								rids.map((rid) => {
									const run = findBuild(rid);
									return [rid, Boolean(run && run.status !== "CANCELED")];
								}),
							),
						);
					}
					return json(
						Object.fromEntries(
							rids.map((rid) => [rid, Boolean(findBuild(rid) ?? findJob(rid))]),
						),
					);
				}
			}
			if (
				method === "POST" &&
				(a === "runDatasetBuild" || a === "runBuild") &&
				b === "branches" &&
				c
			) {
				const req = (await body()) as { datasetRid?: string; datasetRids?: string[]; rid?: string; jobSpecRids?: string[]; dryRun?: boolean };
				const targets = req?.datasetRid || req?.rid
					? [req.datasetRid ?? req.rid ?? ""]
					: req?.datasetRids ?? selectedDatasets([{ type: "jobSpecs", jobSpecs: { jobSpecRids: req?.jobSpecRids ?? [] } }]);
				if (!targets.length) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
				for (const rid of targets) await requireWrite(rid);
				if (req.dryRun) return json({ datasetRids: resolveBuildGraph(targets).order });
				const runs = [];
				for (const rid of targets) runs.push(await startRun(rid, c));
				return json({ buildRid: runs[0]?.buildRid, builds: runs.map(buildReport) });
			}
			if (
				method === "POST" &&
				(a === "submitBuild" ||
					a === "submit-build-on-behalf" ||
					a === "submit-scheduled-build" ||
					a === "rerun-build" ||
					a === "resolveBuild" ||
					a === "resolveBuild2" ||
					a === "resolve-build2-on-behalf")
			) {
				const req = (await body()) as {
					datasetRid?: string;
					datasetRids?: string[];
					branch?: string;
					buildId?: string;
					buildRid?: string;
					jobSpecSelections?: unknown;
					force?: boolean;
					concurrency?: number;
					retries?: number | Record<string, number>;
					includeUpstream?: boolean;
				};
				const prev =
					(req?.buildId ? findBuild(req.buildId) : undefined) ??
					(req?.buildRid ? findBuild(req.buildRid) : undefined);
				const branch = req?.branch ?? prev?.branch ?? "master";
				const selected = Array.isArray(req?.datasetRids) && req.datasetRids.length
					? req.datasetRids
					: req?.datasetRid
						? [req.datasetRid]
						: selectedDatasets(req?.jobSpecSelections);
				const targets = selected.length ? selected : prev ? [prev.datasetRid] : [];
				if (!selected.length && !prev) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
				if (a.startsWith("resolve")) {
					const graph = resolveBuildGraph(targets, req.includeUpstream);
					return json({
						datasetRids: graph.order,
						cyclicDatasetRids: graph.cyclic,
						dependencies: Object.fromEntries(graph.deps),
						jobSpecs: await jobSpecsForDatasets(graph.order, branch),
						branch,
					});
				}
				const graph = resolveBuildGraph(targets, req.includeUpstream);
				await requireWrite(...graph.deps.keys());
				const { runs } = await runBuildGraph(targets, {
					branch,
					force: req?.force,
					concurrency: req?.concurrency,
					retries: req?.retries,
					includeUpstream: req?.includeUpstream,
				});
				return json({
					buildRid: runs[0]?.buildRid ?? "",
					builds: runs.map(buildReport),
				});
			}
			if (method === "POST" && a === "put-jobspec-and-build") {
				const req = await body();
				const spec = req?.jobSpec;
				const outputs = spec?.outputSpecs;
				const datasetRid = req?.datasetRid ?? outputs?.[0]?.datasetLocator?.datasetRid;
				if (!spec || typeof spec !== "object" || !datasetRid) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
				await requireWrite(datasetRid);
				const branch = req.branch ?? outputs?.[0]?.datasetLocator?.branchId ?? "master";
				const run = await startRun(datasetRid, branch);
				submittedJobSpecs[`${run.jobRid}:spec`] = { ...spec, rid: `${run.jobRid}:spec` };
				await saveSubmittedJobSpecs();
				return json({ buildRid: run.buildRid, jobRid: run.jobRid, jobSpecRid: `${run.jobRid}:spec` });
			}
			if (method === "POST" && a === "rerun-job-with-debug") {
				const req = await body();
				const previous = findJob(req?.jobRid);
				if (!previous) return notFound(req?.jobRid ?? "");
				await requireWrite(previous.datasetRid);
				const run = await startRun(previous.datasetRid, previous.branch);
				run.jobDetails = JSON.stringify({ rerunOf: previous.jobRid, debugParameters: req.debugParameters ?? {} });
				await saveBuildRuns();
				return json({ buildRid: run.buildRid });
			}
			if (method === "POST" && a === "get-policies") {
				const rids = ridsOf(await body(), "datasetRids");
				const policies = await kvGet<typeof buildPolicies>("build2", "policies");
				return json(Object.fromEntries(rids.map((rid) => [rid, policyOf(rid, policies)])));
			}
			if (method === "POST" && a === "set-policies") {
				const raw = await body();
				await requireWriteOn(raw);
				const entries = Array.isArray(raw)
					? raw
					: Array.isArray(
								(raw as { requests?: unknown[] } | undefined)?.requests,
							)
						? ((raw as { requests: unknown[] }).requests ?? [])
						: raw && typeof raw === "object"
							? [raw]
							: [];
				for (const item of entries) {
					if (!item || typeof item !== "object") continue;
					const entry = item as {
						datasetRid?: string;
						branch?: string;
						buildPolicy?: BuildPolicy;
					};
					if (!entry.datasetRid || !entry.buildPolicy) continue;
					const current = policyOf(entry.datasetRid);
					if (entry.branch) {
						current.branchBuildPolicies[entry.branch] = entry.buildPolicy;
					} else {
						current.defaultBuildPolicy = entry.buildPolicy;
					}
					buildPolicies[entry.datasetRid] = current;
				}
				await saveBuildPolicies();
				return empty();
			}
			if (method === "POST" && a === "remove-policies") {
				await requireWriteOn(await body());
				const raw = await body();
				const entries = Array.isArray(raw)
					? raw
					: Array.isArray(
								(raw as { requests?: unknown[] } | undefined)?.requests,
							)
						? ((raw as { requests: unknown[] }).requests ?? [])
						: raw && typeof raw === "object"
							? [raw]
							: [];
				for (const item of entries) {
					if (typeof item === "string") {
						delete buildPolicies[item];
						continue;
					}
					if (!item || typeof item !== "object") continue;
					const entry = item as { datasetRid?: string; branch?: string };
					if (!entry.datasetRid) continue;
					if (entry.branch && buildPolicies[entry.datasetRid]) {
						delete buildPolicies[entry.datasetRid].branchBuildPolicies[
							entry.branch
						];
					} else {
						delete buildPolicies[entry.datasetRid];
					}
				}
				await saveBuildPolicies();
				return empty();
			}
			if (method === "GET" && a === "policies" && b) {
				const policies = await kvGet<typeof buildPolicies>("build2", "policies");
				return json(policyOf(b, policies));
			}
			if (method === "DELETE" && (a === "builds" || a === "jobs") && b) {
				const target = a === "builds" ? findBuild(b) : findJob(b);
				if (!target) return notFound(b);
				await requireWrite(target.datasetRid);
				await cancelBuildRun(b);
				return empty();
			}
			return undefined;
		}

		if (area === "jobspecs") {
			const mergeNodes = method === "POST" && a === "branches" &&
				(c === "downstream-jobspecs-nodes" || c === "upstream-jobspec-nodes");
			const mergeLookups = method === "POST" &&
				(a === "get-jobspecs" || a === "get-historical-jobspecs");
			const handled = method === "GET" && a === "datasets" ? undefined :
				await handleJobSpecs(context, () => mergeLookups || method === "GET" ? [] :
					allRuns().flatMap((run) => {
						const spec = { ...jobSpecOf(run).jobSpec, branch: run.branch };
						return a?.startsWith("can-") ? [spec, { ...spec, rid: `${run.jobRid}.spec` }] : [spec];
					}),
				);
			if (handled && !mergeNodes && !mergeLookups && !(method === "GET" && handled.status === 404))
				return handled;
			if (
				method === "POST" &&
				a === "branches" &&
				(c === "downstream-jobspecs" || c === "upstream-jobspecs")
			) {
				const req = (await body()) as {
					datasetRids?: string[];
					datasetRidsToIgnore?: string[];
					depth?: number;
				};
				const seeds = Array.isArray(req?.datasetRids) ? req.datasetRids : [];
				const ignored = new Set(
					Array.isArray(req?.datasetRidsToIgnore) ? req.datasetRidsToIgnore : [],
				);
				const depth = Number.isFinite(req?.depth) ? Number(req.depth) : 1;
				const runs = seeds.flatMap((rid) =>
					c === "downstream-jobspecs"
						? downstreamRunsOf(rid, b ?? "master", depth)
						: upstreamRunsOf(rid, b ?? "master", depth),
				);
				const seen = new Set<string>();
				return json(
					runs.flatMap((run) => {
						if (ignored.has(run.datasetRid) || seen.has(run.jobRid)) return [];
						seen.add(run.jobRid);
						return [{ ...jobSpecOf(run), branch: run.branch }];
					}),
				);
			}
			if (
				method === "POST" &&
				a === "branches" &&
				(c === "downstream-jobspecs-nodes" || c === "upstream-jobspec-nodes")
			) {
				const req = (await body()) as { datasetRids?: string[]; datasetRidsToIgnore?: string[]; depth?: number };
				const seeds = Array.isArray(req?.datasetRids) ? req.datasetRids : [];
				const ignored = new Set(Array.isArray(req?.datasetRidsToIgnore) ? req.datasetRidsToIgnore : []);
				const depth = Number.isFinite(req?.depth) ? Number(req.depth) : 1;
				const runs = seeds.flatMap((rid) =>
					c === "downstream-jobspecs-nodes"
						? downstreamRunsOf(rid, b ?? "master", depth)
						: upstreamRunsOf(rid, b ?? "master", depth),
				);
				const nodes = new Map<string, { rid: string; jobSpecRid: string; datasetRid?: string; branch: string }>();
				for (const run of runs) {
					if (ignored.has(run.datasetRid)) continue;
					const rid = `${run.jobRid}:spec`;
					nodes.set(rid, { rid, jobSpecRid: rid, datasetRid: run.datasetRid, branch: run.branch });
				}
				for (const node of handled ? await handled.json() : [])
					nodes.set(node.rid, node);
				return json([...nodes.values()]);
			}
			if (method === "GET" && a === "datasets") {
				const run = allRuns()
					.filter((item) => item.datasetRid === b)
					.at(-1);
				const stored = await storedJobSpecs(b ?? "");
				const current = run && !stored.some((item) => item.branch === run.branch) ? [jobSpecOf(run)] : [];
				return stored.length || current.length ? json([...stored, ...current]) : empty();
			}
			if (method === "POST" && a === "get-jobspec-for-dataset") {
				const req = (await body()) as { datasetRid?: string; branch?: string; branchFallbacks?: { branches?: string[] } };
				const found = req?.datasetRid ? await jobSpecForDataset(req.datasetRid, req.branch, req.branchFallbacks?.branches) : undefined;
				return found ? json(found) : empty();
			}
			if (method === "POST" && a === "get-jobspecs-for-datasets") {
				const req = (await body()) as {
					datasetRids?: string[];
					branch?: string;
					branchFallbacks?: { branches?: string[] };
				};
				return json(await jobSpecsForDatasets(req?.datasetRids ?? [], req?.branch, req?.branchFallbacks?.branches));
			}
			if (method === "POST" && a === "get-jobspecs-for-datasets-and-branches") {
				const req = await body();
				const entries = Array.isArray(req) ? req : [];
				return json(
					await Promise.all(entries.map(async (entry) => {
						const item = entry as { datasetRid?: string; branch?: string; branchFallbacks?: { branches?: string[] } } | null;
						if (!item?.datasetRid) return null;
						return (await jobSpecForDataset(item.datasetRid, item.branch, item.branchFallbacks?.branches)) ?? null;
					})),
				);
			}
			if (method === "POST" && a === "get-jobspecs") {
				const rids = ridsOf(await body(), "jobSpecRids");
				const stored = handled ? await handled.json() : {};
				return json({
					...Object.fromEntries(
						rids.flatMap((rid) => {
							const run = allRuns().find(
								(item) =>
									rid === `${item.jobRid}:spec` ||
									rid === `${item.jobRid}.spec`,
							);
							return run ? [[rid, { ...jobSpecOf(run).jobSpec, ...jobSpecOf(run), branch: run.branch }]] : [];
						}),
					),
					...stored,
				});
			}
			if (method === "POST" && a === "get-historical-jobspecs") {
				const input = await body();
				const rids = ridsOf(input, "jobSpecRids");
				const stored = handled ? await handled.json() : {};
				return json(
					Object.fromEntries(
						[...rids.flatMap((rid) => {
							const run = allRuns().find(
								(item) =>
									rid === `${item.jobRid}:spec` ||
									rid === `${item.jobRid}.spec`,
							);
							if (!run) return [];
							return [
								[
									rid,
									{
										rid,
										workerType: "SNAPSHOT",
										computationParameters: {},
										inputSpecs: [],
										outputSpecs: [
											{
												datasetLocator: {
													datasetRid: run.datasetRid,
													branchId: run.branch,
												},
											},
										],
									},
								],
							];
						}), ...Object.entries(stored)],
					),
				);
			}
			if (method === "GET" && a === "get-historical-jobspec") {
				const run = allRuns().find(
					(item) => b === `${item.jobRid}:spec` || b === `${item.jobRid}.spec`,
				);
				if (!run) return notFound(b ?? "");
				const spec = jobSpecOf(run).jobSpec;
				if (!(await authorize(run.datasetRid)).allowed || !(await readable(spec))) return notFound(b ?? "");
				return json({ ...spec, rid: b });
			}
			if (method === "GET" && a === "events" && b === "offset")
				return json(allRuns().length);
			if (method === "GET" && a) {
				const run = allRuns().find(
					(item) =>
						a === `${item.jobRid}:spec` ||
						a === `${item.jobRid}.spec` ||
						a === item.jobRid,
				);
				if (!run) return handled ?? notFound(a);
				const spec = jobSpecOf(run).jobSpec;
				if (!(await authorize(run.datasetRid)).allowed || !(await readable(spec))) return notFound(a);
				return json(spec);
			}
			if (method === "POST" && a === "events") {
				const offset = Math.max(
					0,
					Number(url.searchParams.get("lastSeenOffset") ?? 0) || 0,
				);
				const events = allRuns()
					.map((run, idx) => ({ run, offset: idx + 1 }))
					.filter(({ offset: idx }) => idx > offset)
					.map(({ run, offset: idx }) => ({
						offset: idx,
						timestamp: run.finishedAt || run.startedAt,
						jobSpecRid: `${run.jobRid}:spec`,
						datasetRid: run.datasetRid,
						branch: run.branch,
						type: "jobSpecUpdated",
					}));
				return json({ events, lastSeenOffset: allRuns().length });
			}
			if (method === "POST" && a === "get-branches") {
				const req = (await body()) as { datasetRid?: string; datasetRids?: string[] };
				if (Array.isArray(req?.datasetRids))
					return json(
						Object.fromEntries(
							await Promise.all(req.datasetRids.map(async (rid) => [rid, await branchesForDataset(rid)] as const)),
						),
					);
				return json(req?.datasetRid ? await branchesForDataset(req.datasetRid) : []);
			}
			if (method === "POST" && a?.startsWith("can-")) {
				const rids = ridsOf(await body(), "jobSpecRids");
				return json(
					Object.fromEntries(
						rids.map((rid) => [
							rid,
							Boolean(
								allRuns().find(
									(run) =>
										rid === `${run.jobRid}:spec` ||
										rid === `${run.jobRid}.spec`,
								),
							),
						]),
					),
				);
			}
			if (method === "POST" && a === "has-job-spec-with-sever") {
				const req = (await body()) as { datasetRid?: string; branch?: string };
				return json(Boolean(req?.datasetRid && (await jobSpecForDataset(req.datasetRid, req.branch))));
			}
			if (method === "POST" && a?.startsWith("get-")) return json({});
			if (method === "POST" && b?.includes("jobspec")) return json([]);

			return undefined;
		}

		return undefined;
	},
};

export default svc;
