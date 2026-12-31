import { assertAccess, READ, readabilityFor, requireWrite } from "../lib/access";
import { conjureErrorResponse, invalidArgument, permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { branchOf, branchVersionRid, createBranch as createOntologyBranch, customInterfaceTypes, customSharedPropertyTypes, modifyOntology, withBranchView, branchConflicts, updateBranch as updateOntologyBranch, versionRid } from "../lib/ontology-changes";
import { kvGet, kvWriter } from "../db";
import { findModelByRid, loadProviders } from "../lib/llm-providers";
import { isModelRid, type LogicFunctionContent, logicFunctionResources, referencedRids, replaceRids } from "../lib/logic-resources";
import {
	branches,
	byRid,
	me,
	now,
	resources,
	schemaOf,
	scheduleFlush,
	txnsOf,
} from "../lib/store";
import { json, type Service } from "../router";
import { mergeContent } from "./_eddie-merge";
import { expressionOutputType, matchingMetadataColumns } from "./_instantiated-transforms";
import instantiatedTransformExpansion from "./instantiated-transform-expansion";
import { naturalLanguage } from "./_natural-language-converter";
import { naturalLanguageGeneration } from "./_natural-language-generation";
import { logicModelDefinitions, logicTransforms } from "./_logic-contracts";
import { computePipelineDiff, type DiffSide } from "./_pipeline-diff";
import { checkPipeline, type PipelineCheckRequest } from "./_pipeline-validation";
import { computeLogicDiff } from "./_logic-diff";
import { executeLogic, type LogicFunction } from "./_logic-execution";
import { getGlobalBranch } from "./branches";
import { publishedFunction, publishedLogicSource, publishLogicFunction } from "./function-registry";

type Sandbox = {
	id: string;
	name: string;
	globalBranchRid: string | null;
	archived: boolean;
	createdAt: string;
	createdBy: string;
	backingBranch?: string;
	head?: string;
	acknowledgements?: unknown[];
	ontologyBranchRid?: string;
	fallbackBranches?: string[];
	heartbeats?: Array<{ time: string; value: unknown }>;
	sessionHeartbeats?: Array<{ sessionId: string; time: string; value: unknown }>;
	fromSandbox?: { id: string; version: string };
};
type Version = {
	id: string;
	parentId: string | null;
	sandboxId?: string;
	message: string;
	attribution: {
		userId: string;
		timestamp: string;
		time: string;
		user: string;
	};
};
type Logic = {
	rid: string;
	name: string;
	parentFolder: string | null;
	createdAt: string;
	createdBy: string;
	sandboxes: Sandbox[];
	versions: Version[];
	proposals?: Proposal[];
	settings?: Record<string, unknown>;
};
type Pipeline = {
	rid: string;
	name: string;
	parentFolder: string | null;
	createdAt: string;
	createdBy: string;
	sandboxes: Sandbox[];
	versions: Version[];
	publishedSandboxes?: string[];
	proposals?: Proposal[];
	approvalPolicy?: Record<string, unknown>;
	approvalPolicyRidAndVersion?: { policyRid: string; version: number };
	settings?: { version: string; settings: Record<string, unknown> };
	outputDatasets?: Record<string, string>;
	evaluationJobspecs?: Record<string, Record<string, unknown>>;
	deployments?: Deployment[];
	schedules?: Array<{ id: string; sandboxId: string; configuration: unknown; createdAt: string }>;
	computeProfileSelection?: unknown;
	serviceOwner?: string;
};
type Deployment = {
	id: string;
	sandboxId: string;
	versionId: string;
	deployedAt: string;
	deployedBy: string;
	status?: string;
	builds: { targetId: string; datasetRid: string; buildRid?: string; status: string }[];
};
const noApprovalPolicy = { type: "none", none: {} };
type ProposalStatus =
	| { type: "open"; open: Record<string, never> }
	| { type: "merged"; merged: { versionId: string; time: string } }
	| { type: "closed"; closed: { time: string } };
type Proposal = {
	id: string;
	proposalRid: string;
	version: string;
	details: {
		name: string;
		description: string;
		sourceSandbox: string;
		targetSandbox: string;
	} & Record<string, unknown>;
	status: ProposalStatus;
	attribution: { user: string; time: string };
	events?: Array<Record<string, unknown>>;
	review?: Record<string, unknown>;
	reviews?: Array<Record<string, unknown>>;
};

type LogicState = {
	logics: Record<string, Logic>;
	snapshots: Record<string, Record<string, unknown>>;
	workStates: Record<string, { stateVersion: string; logicWorkState: unknown }>;
};

const persistedLogics = (await kvGet<LogicState>("eddie", "logic-state")) ?? {
	logics: {},
	snapshots: {},
	workStates: {},
};

type PipelineState = {
	pipelines: Record<string, Pipeline>;
	snapshots: Record<string, Record<string, unknown>>;
	enrollmentSettings?: Record<string, unknown>;
};

const persistedPipelines: PipelineState = (await kvGet<PipelineState>(
	"eddie",
	"pipeline-state",
)) ?? { pipelines: {}, snapshots: {} };

const logics = new Map<string, Logic>(Object.entries(persistedLogics.logics));
const pipelines = new Map<string, Pipeline>(
	Object.entries(persistedPipelines.pipelines),
);
type EnrollmentSettings = {
	currentVersion: string;
	newSettings: {
		pipelineSettings: Record<string, unknown> & { protectionsForPublishedSandboxes: { allowDirectPush: boolean } };
		userSettings?: Record<string, unknown>;
	};
	newFeatureFlags: { featureFlags: unknown[] };
};
const defaultEnrollmentSettings: EnrollmentSettings = {
	currentVersion: "0",
	newSettings: { pipelineSettings: { protectionsForPublishedSandboxes: { allowDirectPush: true } } },
	newFeatureFlags: { featureFlags: [] },
};
const enrollmentSettings = new Map<string, EnrollmentSettings>(
	Object.entries(persistedPipelines.enrollmentSettings ?? {}).map(([rid, value]) => {
		const saved = value as Partial<EnrollmentSettings> & Partial<EnrollmentSettings["newSettings"]["pipelineSettings"]>;
		if (saved?.newSettings) return [rid, saved as EnrollmentSettings];
		return [rid, {
			...defaultEnrollmentSettings,
			newSettings: {
				pipelineSettings: {
					protectionsForPublishedSandboxes: saved?.protectionsForPublishedSandboxes
						?? defaultEnrollmentSettings.newSettings.pipelineSettings.protectionsForPublishedSandboxes,
				},
			},
		}];
	}),
);

type PipelineWorkState = {
	workState: Record<string, unknown>;
	stateVersion: string;
	savedAt: string;
};

const pipelineWorkStates = new Map<string, PipelineWorkState>(
	Object.entries(
		(await kvGet<Record<string, PipelineWorkState>>(
			"eddie",
			"pipeline-work-states",
		)) ?? {},
	),
);

const savePipelineWorkStates = kvWriter("eddie", "pipeline-work-states", () =>
	Object.fromEntries(pipelineWorkStates),
);
const pipelineSnapshots = new Map<string, Record<string, unknown>>(
	Object.entries(persistedPipelines.snapshots),
);

const savePipelineState = kvWriter("eddie", "pipeline-state", () => ({
	pipelines: Object.fromEntries(pipelines),
	snapshots: Object.fromEntries(pipelineSnapshots),
	enrollmentSettings: Object.fromEntries(enrollmentSettings),
}));

const logicTransformInformation = async () => {
	await loadProviders();
	return {
		allExpressionDefinitions: [],
		allLlmToolSpecDefinitions: [],
		allLogicalTypeDefinitions: [],
		allModelDefinitions: logicModelDefinitions(),
		allTransformDefinitions: logicTransforms,
	};
};

const userSettingsByUser = new Map<string, Record<string, unknown>>();

const userSettingsFor = (userId: string) => {
	let settings = userSettingsByUser.get(userId);
	if (!settings) {
		settings = { edgeType: { type: "curved", curved: {} } };
		userSettingsByUser.set(userId, settings);
	}
	return settings;
};

const snapshots = new Map<string, Record<string, unknown>>(
	Object.entries(persistedLogics.snapshots),
);
const workStates = new Map<
	string,
	{ stateVersion: string; logicWorkState: unknown }
>(Object.entries(persistedLogics.workStates));
const reviewedChanges = new Map<string, unknown>(
	Object.entries((await kvGet<Record<string, unknown>>("eddie", "reviewed-changes")) ?? {}),
);
const saveReviewedChanges = kvWriter("eddie", "reviewed-changes", () =>
	Object.fromEntries(reviewedChanges),
);

const saveLogicState = kvWriter("eddie", "logic-state", () => ({
	logics: Object.fromEntries(logics),
	snapshots: Object.fromEntries(snapshots),
	workStates: Object.fromEntries(workStates),
}));

const uuid = () => crypto.randomUUID();

const attribution = () => ({
	userId: me.id,
	timestamp: now(),
	time: now(),
	user: me.id,
});

const make = (
	rid: string,
	name: string,
	parentFolder: string | null,
	preferredSandboxId?: string,
) => {
	const version: Version = {
		id: uuid(),
		parentId: null,
		message: "Root",
		attribution: attribution(),
	};
	const sandbox: Sandbox = {
		id: preferredSandboxId ?? uuid(),
		name: "master",
		globalBranchRid: null,
		archived: false,
		createdAt: now(),
		createdBy: me.id,
		head: version.id,
	};
	version.sandboxId = sandbox.id;
	return {
		rid,
		name,
		parentFolder,
		createdAt: now(),
		createdBy: me.id,
		sandboxes: [sandbox],
		versions: [version],
		publishedSandboxes: [sandbox.id],
		serviceOwner: me.id,
	};
};

const logicFor = (rid: string) => {
	const found = logics.get(rid);
	if (found) return found;
	const created = make(
		rid,
		byRid(rid)?.name ?? "Untitled logic",
		byRid(rid)?.parent ?? null,
	);
	logics.set(rid, created);
	saveLogicState();
	return created;
};

const pipelineFor = (rid: string) => {
	const found = pipelines.get(rid);
	if (found) return found;
	const created = make(
		rid,
		byRid(rid)?.name ?? "Untitled pipeline",
		byRid(rid)?.parent ?? null,
	);
	pipelines.set(rid, created);
	savePipelineState();
	return created;
};

const existingPipeline = (rid: string) =>
	pipelines.get(rid) ??
	(byRid(rid)?.type === "eddie-pipeline" ? pipelineFor(rid) : undefined);

const latest = (e: Logic | Pipeline) => e.versions[e.versions.length - 1];

const sandboxOf = (p: Logic | Pipeline, id?: string) =>
	p.sandboxes.find((sandbox) => sandbox.id === id) ?? p.sandboxes[0];

const headOf = (p: Logic | Pipeline, sandbox: Sandbox = p.sandboxes[0]) =>
	p.versions.find((version) => version.id === sandbox.head) ?? latest(p);

export const pipelineSandboxSnapshots = (rid: string) => {
	const pipeline = pipelines.get(rid);
	return pipeline?.sandboxes.map((sandbox) => ({
		sandboxId: sandbox.id,
		snapshot: pipelineSnapshots.get(headOf(pipeline, sandbox).id),
	})) ?? [];
};

const publishedOf = (p: Pipeline) =>
	p.publishedSandboxes ?? [p.sandboxes[0].id];

const chainOf = (p: Pipeline, sandbox: Sandbox) => {
	const chain: Version[] = [];
	for (
		let version: Version | undefined = headOf(p, sandbox);
		version && chain.length <= p.versions.length;
		version = p.versions.find((other) => other.id === version?.parentId)
	)
		chain.push(version);
	return chain;
};

const ancestryOf = (p: Logic | Pipeline, id?: string) => {
	const ids: string[] = [];
	for (
		let version = p.versions.find((x) => x.id === id);
		version && ids.length <= p.versions.length;
		version = p.versions.find((x) => x.id === version?.parentId)
	)
		ids.push(version.id);
	return ids;
};

const commonAncestorOf = (p: Logic | Pipeline, left?: string, right?: string) => {
	const other = new Set(ancestryOf(p, right));
	return ancestryOf(p, left).find((id) => other.has(id));
};

const mergeVersions = (
	p: Logic | Pipeline,
	contentOf: (version: Version) => Record<string, unknown>,
	ours: Version,
	theirs: Version,
) => {
	const ancestor = p.versions.find(
		(x) => x.id === commonAncestorOf(p, ours.id, theirs.id),
	);
	return mergeContent(
		ancestor ? contentOf(ancestor) : {},
		contentOf(ours),
		contentOf(theirs),
	);
};

const rebaseError = (
	status: 400 | 404 | 409,
	errorName: string,
	parameters: Record<string, unknown> = {},
) =>
	json(
		{
			errorCode:
				status === 409
					? "CONFLICT"
					: status === 404
						? "NOT_FOUND"
						: "INVALID_ARGUMENT",
			errorName,
			errorInstanceId: crypto.randomUUID(),
			parameters,
		},
		{ status },
	);

const slug = (name: string) =>
	name
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "") || "branch";

const sandboxDetails = (p: Pipeline, sandbox: Sandbox) => ({
	id: sandbox.id,
	name: sandbox.name,
	version: headOf(p, sandbox).id,
	globalBranchRid: sandbox.globalBranchRid,
	backingBranch: backingBranchOf(p, sandbox),
	archived: sandbox.archived,
	isArchived: sandbox.archived,
	isPublished: publishedOf(p).includes(sandbox.id),
	createdAt: sandbox.createdAt,
	createdBy: sandbox.createdBy,
	fallbackBranches: sandbox.fallbackBranches ?? [],
	attribution: {
		user: sandbox.createdBy,
		time: sandbox.createdAt,
	},
});

const migrateEntity = (p: Logic | Pipeline) => {
	for (const sandbox of p.sandboxes)
		sandbox.head ??=
			(sandbox === p.sandboxes[0]
				? p.versions.findLast(
						(version) => !version.sandboxId || version.sandboxId === sandbox.id,
					)
				: p.versions.findLast((version) => version.sandboxId === sandbox.id)
			)?.id ?? latest(p).id;
	for (const proposal of p.proposals ?? [])
		proposal.proposalRid ??= `ri.eddie.main.proposal.${proposal.id}`;
};
const migratePipeline = (p: Pipeline) => {
	migrateEntity(p);
	p.publishedSandboxes ??= [p.sandboxes[0].id];
};
for (const logic of logics.values()) migrateEntity(logic);
for (const pipeline of pipelines.values()) migratePipeline(pipeline);

const maxVersionsToRebase = 100;

const heartbeatTypeOf = (value: unknown) =>
	typeof value === "string" ? value : (value as { heartbeatType?: string } | null)?.heartbeatType;

const backingBranchOf = (p: Pipeline, sandbox: Sandbox) =>
	sandbox.id === p.sandboxes[0].id ? "master" : (sandbox.backingBranch ?? slug(sandbox.name));

const outputRidsOf = (pipeline: Pipeline, versionId: string) => {
	const outputs = new Set(Object.values(pipeline.outputDatasets ?? {}));
	const targets = (pipelineSnapshots.get(versionId)?.snapshot as { targets?: Record<string, any>[] } | undefined)?.targets;
	for (const target of Array.isArray(targets) ? targets : []) {
		const rid = target?.datasetRid ?? targetDataset(target)?.rid;
		if (typeof rid === "string") outputs.add(rid);
	}
	return outputs;
};

const graphSandboxFor = (p: Pipeline, branch: string) =>
	(branch !== "master" &&
		p.sandboxes.find(
			(sandbox, index) =>
				index > 0 &&
				!sandbox.archived &&
				publishedOf(p).includes(sandbox.id) &&
				backingBranchOf(p, sandbox) === branch,
		)) ||
	p.sandboxes[0];

export const pipelineGraphs = (branch = "master") =>
	[...pipelines.values()].flatMap((pipeline) => {
		const sandbox = graphSandboxFor(pipeline, branch);
		const versionId = headOf(pipeline, sandbox).id;
		const snapshot = pipelineSnapshots.get(versionId)?.snapshot;
		return snapshot && typeof snapshot === "object"
			? [{ rid: pipeline.rid, versionId, branch: backingBranchOf(pipeline, sandbox), snapshot: snapshot as Record<string, unknown> }]
			: [];
	});

const buildPublished = async (p: Pipeline, sandbox: Sandbox) => {
	const targets = (
		pipelineSnapshots.get(headOf(p, sandbox).id)?.snapshot as
			| { targets?: unknown }
			| undefined
	)?.targets;
	if (!Array.isArray(targets)) return;
	const branch = backingBranchOf(p, sandbox);
	const { startRun } = await import("./build2");
	const datasets = new Set<string>();
	for (const target of targets) {
		const item = target as { datasetRid?: unknown; input?: unknown };
		if (typeof item?.datasetRid === "string" && typeof item.input === "string")
			datasets.add(item.datasetRid);
	}
	for (const datasetRid of datasets) {
		if (!branches.some((b) => b.datasetRid === datasetRid && b.id === branch)) {
			if (!byRid(datasetRid)) continue;
			branches.push({
				id: branch,
				rid: `ri.foundry.main.branch.${uuid()}`,
				datasetRid,
				parentBranchId: "master",
				createdAt: now(),
			});
			scheduleFlush();
		}
		await startRun(datasetRid, branch);
	}
};

const targetDataset = (target: Record<string, any>) =>
	target?.target?.type === "dataset" || target?.target?.dataset
		? (target.target.dataset as Record<string, any>)
		: undefined;

type DeployTarget = Record<string, any> & { id?: string };
type DeploySnapshot = {
	transforms?: unknown[];
	targets?: DeployTarget[];
	targetSettings?: { jobGroupings?: { id: string; name?: string; targets?: string[] }[] };
};
type BuildSelection = {
	type?: string;
	jobGroupings?: { jobGroupings?: string[]; ungroupedTargets?: string[] };
};

const deploySnapshotOf = (versionId: string) =>
	(pipelineSnapshots.get(versionId) as { snapshot?: DeploySnapshot } | undefined)?.snapshot;

const selectedTargetIds = (snapshot: DeploySnapshot | undefined, selection?: BuildSelection | null) => {
	const ids = (snapshot?.targets ?? []).flatMap(({ id }) => (typeof id === "string" ? [id] : []));
	if (!selection || selection.type === "all") return new Set(ids);
	if (selection.type === "none") return new Set<string>();
	if (selection.type !== "jobGroupings") return undefined;
	const groups = new Map((snapshot?.targetSettings?.jobGroupings ?? []).map((group) => [group.id, group.targets ?? []]));
	const { jobGroupings = [], ungroupedTargets = [] } = selection.jobGroupings ?? {};
	if (jobGroupings.some((id) => !groups.has(id)) || ungroupedTargets.some((id) => !ids.includes(id))) return undefined;
	return new Set([...jobGroupings.flatMap((id) => groups.get(id) ?? []), ...ungroupedTargets]);
};

const targetStatusesOf = (p: Pipeline, sandbox: Sandbox, versionId: string) => {
	const history = (p.deployments ?? []).filter((item) => item.sandboxId === sandbox.id);
	const snapshot = deploySnapshotOf(versionId);
	const logicOf = (content: DeploySnapshot | undefined, id: string) => ({
		transforms: content?.transforms ?? [],
		target: content?.targets?.find((target) => target.id === id),
	});
	const logicStatus = (deployedVersionId: string, id: string) =>
		deployedVersionId === versionId || Bun.deepEquals(logicOf(deploySnapshotOf(deployedVersionId), id), logicOf(snapshot, id))
			? { type: "upToDate", upToDate: {} }
			: { type: "outOfDate", outOfDate: {} };
	return Object.fromEntries(
		(snapshot?.targets ?? []).flatMap((target) => {
			const { id } = target;
			if (typeof id !== "string" || !targetDataset(target)) return [];
			const buildOf = (item: Deployment) => item.builds.find((build) => build.targetId === id);
			const deployed = history.find(buildOf);
			if (!deployed) return [[id, { type: "dataset", dataset: { type: "notDeployed", notDeployed: {} } }]];
			const built = history.find((item) => buildOf(item)?.status === "SUCCEEDED");
			const outputDatasetStatus = {
				datasetRid: buildOf(deployed)?.datasetRid,
				jobSpecLogicStatus: logicStatus(deployed.versionId, id),
				buildStatus: {
					type: "batch",
					batch: {
						currentBuild: null,
						lastSuccessfulBuild: built
							? { buildRid: buildOf(built)?.buildRid, logicStatus: logicStatus(built.versionId, id) }
							: null,
					},
				},
			};
			return [[id, { type: "dataset", dataset: { type: "deployed", deployed: { outputDatasetStatus } } }]];
		}),
	);
};

const deployOutputs = async (p: Pipeline, sandbox: Sandbox, versionId: string, selected?: Set<string>) => {
	const content = pipelineSnapshots.get(versionId) as
		| { snapshot?: { targets?: Record<string, any>[] } }
		| undefined;
	const targets = Array.isArray(content?.snapshot?.targets)
		? content.snapshot.targets
		: [];
	const branch = backingBranchOf(p, sandbox);
	p.outputDatasets ??= {};
	const outputs: { targetId: string; datasetRid: string }[] = [];
	for (const target of targets) {
		const dataset = targetDataset(target);
		if (!dataset || !target.source || typeof target.id !== "string") continue;
		let rid = dataset.rid ?? p.outputDatasets[target.id];
		if (!rid) {
			const name =
				String(dataset.relativePathToCreateAt ?? "").split("/").pop() ||
				`${p.name} output`;
			rid = `ri.foundry.main.dataset.${uuid()}`;
			const timestamp = now();
			resources.push({
				rid,
				name,
				type: "dataset",
				parent: p.parentFolder ?? "ri.compass.main.folder.datasets",
				createdBy: me.id,
				createdAt: timestamp,
				updatedAt: timestamp,
			});
			branches.push({
				id: "master",
				rid: `ri.foundry.main.branch.${uuid()}`,
				datasetRid: rid,
				parentBranchId: null,
				createdAt: timestamp,
			});
		}
		p.outputDatasets[target.id] = rid;
		dataset.rid = rid;
		if (branch !== "master" && !branches.some((b) => b.datasetRid === rid && b.id === branch))
			branches.push({
				id: branch,
				rid: `ri.foundry.main.branch.${uuid()}`,
				datasetRid: rid,
				parentBranchId: "master",
				createdAt: now(),
			});
		outputs.push({ targetId: target.id, datasetRid: rid });
	}
	for (const other of pipelineSnapshots.values()) {
		const snapshot = (other as { snapshot?: { targets?: unknown } }).snapshot;
		if (!Array.isArray(snapshot?.targets)) continue;
		for (const target of snapshot.targets as Record<string, any>[]) {
			const dataset = targetDataset(target);
			const rid = p.outputDatasets[target?.id];
			if (dataset && rid && !dataset.rid) dataset.rid = rid;
		}
	}
	scheduleFlush();
	const { startRun } = await import("./build2");
	const builds: Deployment["builds"] = [];
	for (const output of outputs) {
		if (selected && !selected.has(output.targetId)) {
			builds.push({ ...output, status: "NOT_BUILT" });
			continue;
		}
		const run = await startRun(output.datasetRid, branch).catch((cause) => ({
			buildRid: undefined,
			status: "FAILED",
			error: String(cause),
		}));
		builds.push({ ...output, buildRid: run?.buildRid, status: run?.status ?? "FAILED" });
	}
	const deployment: Deployment = {
		id: uuid(),
		sandboxId: sandbox.id,
		versionId,
		deployedAt: now(),
		deployedBy: me.id,
		status: builds.some((build) => build.status === "FAILED") ? "failed" : "succeeded",
		builds,
	};
	p.deployments = [deployment, ...(p.deployments ?? [])].slice(0, 50);
	await savePipelineState();
	return deployment;
};

export const pipelineDeployments = (rid: string) => pipelines.get(rid)?.deployments ?? [];

const setPublished = async (p: Pipeline, ids: string[]) => {
	const before = new Set(publishedOf(p));
	p.publishedSandboxes = ids.filter((id) => p.sandboxes.some((x) => x.id === id));
	savePipelineState();
	for (const id of p.publishedSandboxes) {
		const sandbox = p.sandboxes.find((x) => x.id === id);
		if (sandbox && !before.has(id) && !sandbox.archived)
			await buildPublished(p, sandbox);
	}
};

const enrichPipelineSnapshot = (snapshot: Record<string, unknown>) => ({
	...snapshot,
	targets: Array.isArray(snapshot.targets)
		? snapshot.targets.map((target, index) => {
				if (!target || typeof target !== "object") return target;
				const item = target as Record<string, unknown>;
				const inner =
					item.target && typeof item.target === "object"
						? (item.target as Record<string, unknown>)
						: item;
				const datasetRid = String(
					inner.datasetRid ??
						item.datasetRid ??
						(inner.dataset as { rid?: string } | undefined)?.rid ??
						item.rid ??
						"",
				);
				const datasetNode = {
					__typename: "CatalogDataset",
					rid: datasetRid,
					_id: `builder-dataset:${datasetRid}`,
				};
				const targetNode = {
					__typename: "EddiePipelineTarget_Dataset",
					_id: `builder-target:${datasetRid || index}`,
					...inner,
					datasetRid,
					dataset: datasetNode,
				};
				return {
					__typename: "EddiePipelineTarget_Dataset",
					_id: `builder-target:${datasetRid || index}`,
					...item,
					datasetRid,
					dataset: datasetNode,
					target: targetNode,
				};
			})
		: [],
});

export const createPipelineWithSnapshot = (
	name: string,
	parentFolder: string | null,
	snapshot: Record<string, unknown>,
) => {
	const pipelineRid = String(snapshot.pipelineRid ?? `ri.eddie.main.pipeline.${uuid()}`);
	const pipeline = make(
		pipelineRid,
		name,
		parentFolder,
		typeof snapshot.sandboxId === "string" ? snapshot.sandboxId : "master",
	);
	const version = headOf(pipeline);
	pipelineSnapshots.set(version.id, {
		...pipelineContent(version),
		snapshot: enrichPipelineSnapshot(snapshot),
		version: { ...version, backend: "Spark" },
	});
	pipelines.set(pipeline.rid, pipeline);
	savePipelineState();
	return {
		pipelineRid: pipeline.rid,
		sandboxId: pipeline.sandboxes[0].id,
		versionId: version.id,
	};
};

const logicMeta = (l: Logic) => ({
	rid: l.rid,
	name: l.name,
	parentFolder: l.parentFolder,
	createdAt: l.createdAt,
	createdBy: l.createdBy,
	latestVersion: latest(l).id,
	mainSandbox: l.sandboxes[0].id,
});

const pipelineMeta = (p: Pipeline) => ({
	attribution: { user: p.createdBy, time: p.createdAt },
	backend: "Spark",
	publishedSandboxes: publishedOf(p),
	rid: p.rid,
	name: byRid(p.rid)?.name ?? p.name,
	parentFolder: byRid(p.rid)?.parent ?? p.parentFolder,
	createdAt: p.createdAt,
	createdBy: p.createdBy,
	serviceOwner: p.serviceOwner ?? null,
	computeProfileSelection: p.computeProfileSelection ?? null,
	latestVersion: headOf(p).id,
	sandboxes: p.sandboxes.map((sandbox) => sandboxDetails(p, sandbox)),
});

const logicSandbox = (logic: Logic, sandbox: Sandbox) => ({
	...sandbox,
	backingBranch: sandbox.id === logic.sandboxes[0].id ? "master" : sandbox.name,
	version: headOf(logic, sandbox).id,
	attribution: { user: sandbox.createdBy, time: sandbox.createdAt },
});

const logicContent = (v: Version) => ({
	version: v,
	logic: { functions: [] },
	tests: { testsPerFunction: {} },
	display: { displayPerFunction: {} },
	configuration: {},
	resourcesByFunction: {},
	...snapshots.get(v.id),
});

const logicFunctionsIn = (v: Version) => logicContent(v).logic.functions as LogicFunctionContent[];

const logicFunctionBehind = (functionRid: string) => {
	const source = publishedLogicSource(functionRid);
	const version = source && logics.get(source.logicRid)?.versions.find((item) => item.id === source.versionId);
	const content = version && logicFunctionsIn(version).find((fn) => fn.definition?.id === source.logicFunctionId);
	return content && { logicRid: source.logicRid, content };
};

export const logicUpgradeSnapshot = (rid: string, branchRid?: string) => {
	const logic = logics.get(rid);
	if (!logic) return null;
	const sandbox = branchRid ? logic.sandboxes.find((s) => s.globalBranchRid === branchRid || s.id === branchRid) : logic.sandboxes[0];
	if (!sandbox) return null;
	const version = headOf(logic, sandbox);
	return { sandboxId: sandbox.id, versionId: version.id, content: structuredClone(logicContent(version)) };
};

export const applyLogicUpgrade = async (rid: string, sandboxId: string, expectedVersion: string, content: Record<string, unknown>) => {
	const logic = logics.get(rid);
	const sandbox = logic?.sandboxes.find((s) => s.id === sandboxId);
	if (!logic || !sandbox || headOf(logic, sandbox).id !== expectedVersion) return null;
	const version: Version = { id: uuid(), parentId: expectedVersion, sandboxId, message: "Upgrade resources", attribution: attribution() };
	snapshots.set(version.id, { ...content, version });
	logic.versions.push(version);
	sandbox.head = version.id;
	await saveLogicState();
	return version.id;
};

export const findLogicFunction = (
	logicRid: string,
	logicFunctionId: string,
	versionId?: string,
	strict = false,
): LogicFunction | undefined => {
	const logic = logics.get(logicRid);
	if (strict && (!logic || (versionId && !logic.versions.some((version) => version.id === versionId)))) return undefined;
	const version = versionId
		? (logic?.versions.find((x) => x.id === versionId) ?? {
				id: versionId,
				parentId: null,
				message: "",
				attribution: attribution(),
			})
		: logic && latest(logic);
	if (!version) return undefined;
	const functions = (
		logicContent(version).logic as { functions?: LogicFunction[] }
	)?.functions;
	if (!Array.isArray(functions)) return undefined;
	return (
		functions.find((fn) => fn.definition?.id === logicFunctionId) ??
		(strict ? undefined : functions[0])
	);
};

const pipelineContent = (v: Version) => ({
	version: { ...v, backend: "Spark" },
	snapshot: {
		transforms: [],
		targets: [],
		groups: [],
		groupedExpressions: [],
		outputs: [],
		arguments: {},
		skippedTransforms: [],
		persistedTransforms: [],
		targetSettings: { jobGroupings: [] },
	},
	display: {
		transforms: [],
		targets: [],
		groups: [],
		datasets: [],
		sources: [],
		clusters: [],
		colorPalettes: [],
		colorDisplayNodes: [],
		displayFolders: [],
		mediaSets: [],
		charts: [],
		textNodes: [],
	},
	unitTests: [],
	evalSuites: [],
});

export const bootstrapTimeSeriesPipeline = async (input: {
	syncRid: string;
	datasetRid: string;
	seriesIdColumn: string;
	valueColumn: string;
	timeColumn: string;
	newObjectTypeName: string;
	newObjectTypeId: string;
	ontologyRid: string;
}) => {
	const source = byRid(input.datasetRid);
	const pipeline = make(`ri.eddie.main.pipeline.${uuid()}`, input.newObjectTypeName, source?.parent ?? null);
	const version = pipeline.versions[0];
	const initial = pipelineContent(version);
	pipelineSnapshots.set(version.id, {
		...initial,
		snapshot: {
			...initial.snapshot,
			transforms: [{id: "time-series-backing", transformId: "project", arguments: {dataset: {type: "dataset", dataset: {rid: input.datasetRid}}, columns: {type: "list", list: {elements: [input.seriesIdColumn, input.valueColumn, input.timeColumn].map(columnName => ({type: "column", column: {columnName}}))}}}}],
			targets: [{id: "backing-object", source: {type: "transform", transform: {id: "time-series-backing"}}, target: {type: "dataset", dataset: {relativePathToCreateAt: input.newObjectTypeId}}, input: {type: "transformOutput", transformOutput: {id: "time-series-backing", parameterId: "output"}}}],
			timeSeriesBackingObject: input,
		},
	});
	pipelines.set(pipeline.rid, pipeline);
	resources.push({rid: pipeline.rid, name: pipeline.name, type: "eddie-pipeline", parent: pipeline.parentFolder, createdBy: me.id, createdAt: now(), updatedAt: now()});
	scheduleFlush();
	await savePipelineState();
	return {pipelineRid: pipeline.rid, sandboxId: pipeline.sandboxes[0].id, sandboxVersionId: version.id};
};

export const putEvaluationJobspec = async (rid: string, id: string, jobspec: Record<string, unknown>) => {
	const pipeline = pipelines.get(rid);
	if (!pipeline) return undefined;
	pipeline.evaluationJobspecs = {...pipeline.evaluationJobspecs, [id]: jobspec};
	await savePipelineState();
	return {pipelineRid: pipeline.rid, evaluationId: id};
};

export const builderPipeline = (
	rid: string,
	variables: Record<string, unknown> = {},
) => {
	const pipeline = pipelines.get(rid);
	if (!pipeline) return null;
	const gqlVersion = (version: Version) => ({
		__typename: "EddieSandboxVersion",
		_id: `builder-version:${version.id}`,
		versionId: version.id,
		backend: "Spark",
		message: version.message,
		previousVersion: version.parentId
			? {
					__typename: "EddieSandboxVersion",
					versionId: version.parentId,
					_id: `builder-version:${version.parentId}`,
				}
			: null,
		proposal: null,
		created: {
			__typename: "Attribution",
			time: version.attribution.timestamp,
			user: {
				__typename: "User",
				...me,
				fullName: me.displayName,
				firstName: me.displayName,
				_id: `builder-user:${me.id}`,
			},
		},
		snapshot: enrichPipelineSnapshot(
			((pipelineSnapshots.get(version.id) ?? pipelineContent(version))
				.snapshot ?? {}) as Record<string, unknown>,
		),
	});
	const sandboxes = pipeline.sandboxes.map((sandbox) => {
		const chain = chainOf(pipeline, sandbox).map(gqlVersion);
		const details = sandboxDetails(pipeline, sandbox);
		return {
			__typename: "EddieSandbox",
			_id: `builder-sandbox:${sandbox.id}`,
			sandboxId: sandbox.id,
			name: sandbox.name,
			backingBranchName: details.backingBranch,
			globalBranch: null,
			currentDeployment: null,
			computeExpressionIfAbsentStores: [],
			latestVersion: chain[0],
			version:
				chain.find((version) => version.versionId === variables.versionId) ??
				chain[0],
			eventTimeline: { values: chain, nextPageToken: null },
		};
	});
	return {
		__typename: "EddiePipeline",
		_id: `builder-pipeline:${rid}`,
		rid,
		name: pipeline.name,
		sandboxes,
		sandbox:
			sandboxes.find((sandbox) => sandbox.sandboxId === variables.sandboxId) ??
			sandboxes[0],
	};
};

const defaultComputeProfileId = "fossantir-default";

const availableBackendSettings = () => ({
	computeProfiles: [
		{
			id: defaultComputeProfileId,
			name: "Default",
			availableArguments: {},
			requiredProfiles: {},
			backendSpecificDisplayProperties: {},
		},
	],
	configuration: {},
	defaultComputeProfile: defaultComputeProfileId,
	sparkProfiles: [],
});

const pipelineSettings = (pipeline: Pipeline) =>
	pipeline.settings ?? {
		version: "0",
		settings: { protectionsForPublishedSandboxes: { allowDirectPush: true } },
	};

const proposalChecks = () => ({
	checks: [
		{
			type: "deployable",
			deployable: { status: { type: "success", success: {} } },
		},
		{
			type: "logicPublishable",
			logicPublishable: { status: { type: "success", success: {} } },
		},
	],
	contributors: [],
});

type CheckJson = Record<string, unknown>;
type SchemaField = { name: string; type: string; nullable: boolean };
type CheckNode = { id: string; transformId: string; arguments: CheckJson };
type Evaluation = { errors: unknown[]; fields?: SchemaField[] };
type ParameterKind =
	| "dataset"
	| "datasetList"
	| "column"
	| "columnList"
	| "columnPairList"
	| "aggregationList"
	| "sortList"
	| "windowList"
	| "derivationList"
	| "literalList"
	| "enum"
	| "literal";
type TransformSpec = {
	displayName: string;
	description: string;
	inputArity: number | "variadic";
	parameters: Record<
		string,
		{ kind: ParameterKind; optional?: boolean; values?: string[] }
	>;
};

const numericTypes = [
	"BYTE",
	"SHORT",
	"INTEGER",
	"LONG",
	"FLOAT",
	"DOUBLE",
	"DECIMAL",
];
const orderedTypes = [...numericTypes, "STRING", "DATE", "TIMESTAMP"];
const castTargets = [
	...numericTypes,
	"STRING",
	"BOOLEAN",
	"DATE",
	"TIMESTAMP",
	"BINARY",
];
const filterOperators = [
	"eq",
	"ne",
	"gt",
	"gte",
	"lt",
	"lte",
	"contains",
	"isNull",
	"notNull",
];
const aggregateFunctions = [
	"count",
	"countDistinct",
	"sum",
	"avg",
	"min",
	"max",
	"first",
	"last",
];
const joinTypes = ["inner", "left", "right", "full"];

export const datasetTransformSpecs: Record<string, TransformSpec> = {
	select: {
		displayName: "Select columns",
		description: "Keep only the listed columns, in the listed order.",
		inputArity: 1,
		parameters: {
			input: { kind: "dataset" },
			columns: { kind: "columnList" },
		},
	},
	project: {
		displayName: "Project",
		description: "Project the listed columns.",
		inputArity: 1,
		parameters: {
			dataset: { kind: "dataset" },
			columns: { kind: "columnList" },
		},
	},
	filter: {
		displayName: "Filter",
		description: "Keep the rows where a column satisfies a comparison.",
		inputArity: 1,
		parameters: {
			input: { kind: "dataset" },
			column: { kind: "column" },
			operator: { kind: "enum", values: filterOperators },
			value: { kind: "literal", optional: true },
		},
	},
	rename: {
		displayName: "Rename columns",
		description: "Rename columns without changing their order or types.",
		inputArity: 1,
		parameters: {
			input: { kind: "dataset" },
			renames: { kind: "columnPairList" },
		},
	},
	cast: {
		displayName: "Cast column",
		description: "Convert one column to another type.",
		inputArity: 1,
		parameters: {
			input: { kind: "dataset" },
			column: { kind: "column" },
			targetType: {
				kind: "enum",
				values: castTargets.map((type) => type.toLowerCase()),
			},
		},
	},
	join: {
		displayName: "Join",
		description: "Join two datasets on equal column values.",
		inputArity: 2,
		parameters: {
			left: { kind: "dataset" },
			right: { kind: "dataset" },
			joinType: { kind: "enum", optional: true, values: joinTypes },
			on: { kind: "columnPairList" },
		},
	},
	aggregate: {
		displayName: "Aggregate",
		description: "Group rows and compute aggregates per group.",
		inputArity: 1,
		parameters: {
			input: { kind: "dataset" },
			groupBy: { kind: "columnList", optional: true },
			aggregations: { kind: "aggregationList" },
		},
	},
	union: {
		displayName: "Union",
		description: "Stack the rows of several datasets that share column names.",
		inputArity: "variadic",
		parameters: { inputs: { kind: "datasetList" } },
	},
	sort: {
		displayName: "Sort",
		description: "Order rows by one or more columns.",
		inputArity: 1,
		parameters: {
			dataset: { kind: "dataset" },
			sorting: { kind: "sortList" },
		},
	},
	dedupe: {
		displayName: "Drop duplicates",
		description: "Keep one row per distinct value of the listed columns.",
		inputArity: 1,
		parameters: {
			input: { kind: "dataset" },
			columns: { kind: "columnList", optional: true },
		},
	},
	derive: {
		displayName: "Add columns",
		description: "Add or replace columns computed from an expression.",
		inputArity: 1,
		parameters: {
			input: { kind: "dataset" },
			columns: { kind: "derivationList" },
		},
	},
	window: {
		displayName: "Window",
		description: "Add columns computed over a partition of ordered rows.",
		inputArity: 1,
		parameters: {
			input: { kind: "dataset" },
			partitionBy: { kind: "columnList", optional: true },
			orderBy: { kind: "sortList", optional: true },
			windows: { kind: "windowList" },
		},
	},
	pivot: {
		displayName: "Pivot",
		description: "Turn the values of one column into aggregated columns.",
		inputArity: 1,
		parameters: {
			input: { kind: "dataset" },
			groupBy: { kind: "columnList", optional: true },
			pivotColumn: { kind: "column" },
			values: { kind: "literalList" },
			aggregations: { kind: "aggregationList" },
		},
	},
};

const primitiveParameter = (type: string, payload: CheckJson = {}) => ({
	type: "primitive",
	primitive: { type, [type]: payload },
});

const listParameter = (type: string) => ({
	type: "composite",
	composite: {
		type: "list",
		list: { subType: primitiveParameter(type).primitive },
	},
});

const parameterType = (kind: ParameterKind, values: string[] = []) => {
	if (kind === "dataset") return primitiveParameter("dataset");
	if (kind === "column") return primitiveParameter("column");
	if (kind === "enum") return primitiveParameter("enum", { values });
	if (kind === "literal") return primitiveParameter("literal");
	if (kind === "datasetList") return listParameter("dataset");
	if (kind === "columnList") return listParameter("column");
	if (kind === "columnPairList") return listParameter("columnPair");
	if (kind === "sortList") return listParameter("sort");
	if (kind === "windowList") return listParameter("window");
	if (kind === "derivationList") return listParameter("expression");
	if (kind === "literalList") return listParameter("literal");
	return listParameter("aggregation");
};

export const datasetTransformDefinitions = Object.entries(
	datasetTransformSpecs,
).map(([id, spec]) => ({
	version: { major: 1 },
	displayNameAliases: [],
	capabilities: [],
	source: { type: "builtIn", builtIn: {} },
	typeVariables: [],
	id,
	displayName: spec.displayName,
	description: spec.description,
	categories: ["OTHER"],
	inputArity: spec.inputArity,
	argumentOrder: Object.keys(spec.parameters),
	arguments: Object.fromEntries(
		Object.entries(spec.parameters).map(([name, parameter]) => [
			name,
			{
				displayName: name,
				description: "",
				isOptional: parameter.optional ?? false,
				parameterMetadata: [],
				type: parameterType(parameter.kind, parameter.values),
			},
		]),
	),
	outputs: {
		output: {
			displayName: "Output",
			type: { type: "dataset", dataset: {} },
		},
	},
}));

const checkError = (type: string, payload: CheckJson = {}) => ({
	type,
	[type]: payload,
});
const genericError = (message: string) => checkError("generic", { message });

const baseType = (type: string) => {
	const name = type.toUpperCase().split(/[<(]/)[0].trim();
	if (name === "INT") return "INTEGER";
	if (name === "BIGINT") return "LONG";
	if (name === "TINYINT") return "BYTE";
	if (name === "SMALLINT") return "SHORT";
	if (name === "REAL") return "FLOAT";
	if (name === "BOOL") return "BOOLEAN";
	if (name === "DATETIME") return "TIMESTAMP";
	if (name === "VARCHAR" || name === "TEXT") return "STRING";
	return name;
};

const physicalType = (type: string): CheckJson => {
	const key = baseType(type).toLowerCase();
	if (key === "decimal")
		return { type: key, decimal: { precision: 38, scale: 18 } };
	return { type: key, [key]: {} };
};

const typeList = (...types: string[]) => ({
	types: types.map((type) => ({ physicalType: physicalType(type) })),
});

const unwrapValue = (value: unknown): unknown => {
	if (!value || typeof value !== "object" || Array.isArray(value)) return value;
	const node = value as CheckJson;
	if (typeof node.type === "string" && node[node.type] !== undefined)
		return unwrapValue(node[node.type]);
	return value;
};

const listValues = (value: unknown): unknown[] => {
	const inner = unwrapValue(value);
	if (Array.isArray(inner)) return inner;
	const elements = (inner as CheckJson | null | undefined)?.elements;
	if (Array.isArray(elements)) return elements;
	return inner == null ? [] : [inner];
};

const scalarValue = (value: unknown): string | number | boolean | undefined => {
	const inner = unwrapValue(value);
	if (
		typeof inner === "string" ||
		typeof inner === "number" ||
		typeof inner === "boolean"
	)
		return inner;
	if (!inner || typeof inner !== "object") return undefined;
	for (const [key, child] of Object.entries(inner)) {
		if (key === "type") continue;
		const found = scalarValue(child);
		if (found !== undefined) return found;
	}
	return undefined;
};

const columnName = (value: unknown): string => {
	const inner = unwrapValue(value);
	if (typeof inner === "string") return inner;
	const node = inner as CheckJson | null | undefined;
	const name = node?.columnName ?? node?.name;
	return typeof name === "string" ? name : "";
};

const columnPair = (value: unknown): [string, string] => {
	const inner = unwrapValue(value);
	if (Array.isArray(inner)) return [columnName(inner[0]), columnName(inner[1])];
	const node = (inner ?? {}) as CheckJson;
	return [
		columnName(node.left ?? node.leftColumn ?? node.from),
		columnName(node.right ?? node.rightColumn ?? node.to),
	];
};

const outputReferences = (
	value: unknown,
	found: CheckJson[] = [],
): CheckJson[] => {
	if (Array.isArray(value)) {
		for (const item of value) outputReferences(item, found);
		return found;
	}
	if (!value || typeof value !== "object") return found;
	const node = value as CheckJson;
	if (node.type === "transformOutput" && node.transformOutput)
		found.push(node.transformOutput as CheckJson);
	for (const child of Object.values(node)) outputReferences(child, found);
	return found;
};

const castable = (source: string, target: string) => {
	if (source === target || target === "STRING" || source === "STRING")
		return true;
	if (numericTypes.includes(source))
		return (
			numericTypes.includes(target) ||
			target === "BOOLEAN" ||
			target === "TIMESTAMP"
		);
	if (source === "BOOLEAN") return numericTypes.includes(target);
	if (source === "DATE") return target === "TIMESTAMP";
	if (source === "TIMESTAMP") return target === "DATE" || target === "LONG";
	return false;
};

const joinable = (left: string, right: string) =>
	left === right ||
	(numericTypes.includes(left) && numericTypes.includes(right));

const widerType = (left: string, right: string) =>
	numericTypes.indexOf(right) > numericTypes.indexOf(left) ? right : left;

const aggregateType = (fn: string, type: string) => {
	if (fn === "count" || fn === "countDistinct") return "LONG";
	if (fn === "avg") return type === "DECIMAL" ? "DECIMAL" : "DOUBLE";
	if (fn !== "sum") return type;
	if (type === "DECIMAL") return "DECIMAL";
	return type === "FLOAT" || type === "DOUBLE" ? "DOUBLE" : "LONG";
};

const duplicateNames = (names: string[]) => {
	const seen = new Set<string>();
	const duplicates = new Set<string>();
	for (const name of names) {
		if (seen.has(name)) duplicates.add(name);
		seen.add(name);
	}
	return [...duplicates];
};

const uniqueRightName = (name: string, taken: Set<string>) => {
	if (!taken.has(name)) return name;
	if (!taken.has(`${name}_right`)) return `${name}_right`;
	let index = 2;
	while (taken.has(`${name}_right_${index}`)) index += 1;
	return `${name}_right_${index}`;
};

type InputResult = { fields?: SchemaField[]; errors: unknown[] };
type CheckContext = { input: (value: unknown) => InputResult };

const wrongType = (actual: string, ...expected: string[]) =>
	checkError("wrongDataType", {
		expectedType: typeList(...expected),
		actualType: typeList(actual),
	});

const aggregationFields = (
	value: unknown,
	fields: SchemaField[],
	errors: unknown[],
) => {
	const aggregations = listValues(value);
	if (aggregations.length === 0)
		errors.push(genericError("An aggregate needs at least one aggregation"));
	const output: SchemaField[] = [];
	for (const item of aggregations) {
		const entry = (unwrapValue(item) ?? {}) as CheckJson;
		const fn = String(
			scalarValue(entry.function ?? entry.aggregation ?? entry.fn) ?? "",
		);
		if (!aggregateFunctions.includes(fn)) {
			errors.push(genericError(`Unsupported aggregation "${fn}"`));
			continue;
		}
		const name = columnName(entry.column ?? entry.columnName);
		const field = fields.find((candidate) => candidate.name === name);
		if (fn !== "count" && !field) {
			errors.push(checkError("missingColumn", { name }));
			continue;
		}
		const type = field ? baseType(field.type) : "LONG";
		if ((fn === "sum" || fn === "avg") && !numericTypes.includes(type)) {
			errors.push(wrongType(type, ...numericTypes));
			continue;
		}
		const alias = scalarValue(entry.alias ?? entry.name ?? entry.outputName);
		const fallback = fn === "count" ? "count" : `${fn}_${name}`;
		output.push({
			name: alias === undefined ? fallback : String(alias),
			type: aggregateType(fn, type),
			nullable: fn !== "count" && fn !== "countDistinct",
		});
	}
	return output;
};

const sortColumns = (value: unknown) =>
	listValues(value).flatMap((item) => {
		const inner = unwrapValue(item);
		if (typeof inner === "string") return [inner];
		const node = (inner ?? {}) as CheckJson;
		if (Array.isArray(node.columns)) return node.columns.map(columnName);
		return [columnName(node.column ?? node)];
	});

const missingColumns = (names: string[], fields: SchemaField[]) =>
	names
		.filter((name) => !fields.some((field) => field.name === name))
		.map((name) =>
			name
				? checkError("missingColumn", { name })
				: genericError("A column reference has no name"),
		);

const arithmeticOps = ["add", "subtract", "multiply", "divide", "mod"];
const comparisonOps = ["eq", "ne", "gt", "gte", "lt", "lte"];
const stringOps = ["upper", "lower", "trim", "length"];

const literalType = (value: unknown) => {
	if (typeof value === "boolean") return "BOOLEAN";
	if (typeof value === "number")
		return Number.isInteger(value) ? "LONG" : "DOUBLE";
	if (value === null || value === undefined) return "NULL";
	return "STRING";
};

const expressionType = (
	value: unknown,
	fields: SchemaField[],
	errors: unknown[],
): SchemaField | undefined => {
	const raw = (
		value && typeof value === "object" ? value : { column: value }
	) as CheckJson;
	if ("literal" in raw) {
		const literal = unwrapValue(raw.literal);
		return {
			name: "",
			type: literalType(literal),
			nullable: literal === null || literal === undefined,
		};
	}
	if (!("op" in raw)) {
		const name = columnName("column" in raw ? raw.column : raw);
		const field = fields.find((candidate) => candidate.name === name);
		if (!field) errors.push(checkError("missingColumn", { name }));
		return field;
	}
	const op = String(raw.op);
	const args = (Array.isArray(raw.args) ? raw.args : []).map((arg) =>
		expressionType(arg, fields, errors),
	);
	if (args.some((arg) => arg === undefined)) return undefined;
	const typed = args as SchemaField[];
	const nullable = typed.some((arg) => arg.nullable);
	const types = typed.map((arg) => baseType(arg.type));
	const known = types.filter((type) => type !== "NULL");
	const fail = (error: unknown) => {
		errors.push(error);
		return undefined;
	};
	if (arithmeticOps.includes(op)) {
		const bad = known.find((type) => !numericTypes.includes(type));
		if (bad) return fail(wrongType(bad, ...numericTypes));
		return {
			name: "",
			type: op === "divide" ? "DOUBLE" : known.reduce(widerType, "INTEGER"),
			nullable: nullable || op === "divide",
		};
	}
	if (comparisonOps.includes(op)) {
		const [left, right] = known;
		if (left && right && !joinable(left, right))
			return fail(wrongType(right, left));
		return { name: "", type: "BOOLEAN", nullable };
	}
	if (op === "and" || op === "or" || op === "not") {
		const bad = known.find((type) => type !== "BOOLEAN");
		if (bad) return fail(wrongType(bad, "BOOLEAN"));
		return { name: "", type: "BOOLEAN", nullable };
	}
	if (op === "isNull" || op === "notNull")
		return { name: "", type: "BOOLEAN", nullable: false };
	if (op === "concat") return { name: "", type: "STRING", nullable };
	if (stringOps.includes(op)) {
		const bad = known.find((type) => type !== "STRING");
		if (bad) return fail(wrongType(bad, "STRING"));
		return {
			name: "",
			type: op === "length" ? "INTEGER" : "STRING",
			nullable,
		};
	}
	if (op === "cast") {
		const target = baseType(String(scalarValue(raw.targetType) ?? ""));
		if (!castTargets.includes(target) || !types[0])
			return fail(genericError(`Cannot cast to "${target}"`));
		if (types[0] !== "NULL" && !castable(types[0], target))
			return fail(
				checkError("invalidCast", {
					source: physicalType(types[0]),
					target: physicalType(target),
				}),
			);
		return { name: "", type: target, nullable: true };
	}
	if (op === "coalesce" || op === "if") {
		if (op === "if" && types[0] !== "BOOLEAN")
			return fail(wrongType(types[0] ?? "NULL", "BOOLEAN"));
		const branches = op === "if" ? typed.slice(1) : typed;
		if (branches.length === 0)
			return fail(genericError(`"${op}" needs arguments`));
		const branchTypes = branches
			.map((arg) => baseType(arg.type))
			.filter((type) => type !== "NULL");
		const first = branchTypes[0] ?? "STRING";
		const clash = branchTypes.find((type) => !joinable(first, type));
		if (clash) return fail(wrongType(clash, first));
		const anyNullable =
			branches.some((arg) => arg.nullable) ||
			branchTypes.length < branches.length;
		return {
			name: "",
			type: branchTypes.reduce(widerType, first),
			nullable:
				op === "coalesce"
					? branches.every((arg) => arg.nullable)
					: anyNullable,
		};
	}
	return fail(genericError(`Unsupported expression "${op}"`));
};

const withColumns = (fields: SchemaField[], added: SchemaField[]) => {
	const output = fields.map((field) => ({ ...field }));
	for (const field of added) {
		const index = output.findIndex((existing) => existing.name === field.name);
		if (index === -1) output.push(field);
		else output[index] = field;
	}
	return output;
};

const checkSort = (node: CheckNode, ctx: CheckContext): Evaluation => {
	const input = ctx.input(node.arguments.dataset);
	if (!input.fields) return { errors: input.errors };
	const names = sortColumns(node.arguments.sorting);
	const errors = missingColumns(names, input.fields);
	if (names.length === 0)
		errors.push(genericError("Sort by at least one column"));
	return errors.length ? { errors } : { errors, fields: input.fields };
};

const checkDedupe = (node: CheckNode, ctx: CheckContext): Evaluation => {
	const input = ctx.input(node.arguments.input);
	if (!input.fields) return { errors: input.errors };
	const errors = missingColumns(
		listValues(node.arguments.columns).map(columnName),
		input.fields,
	);
	return errors.length ? { errors } : { errors, fields: input.fields };
};

const checkDerive = (node: CheckNode, ctx: CheckContext): Evaluation => {
	const input = ctx.input(node.arguments.input);
	if (!input.fields) return { errors: input.errors };
	const errors: unknown[] = [];
	const added: SchemaField[] = [];
	const entries = listValues(node.arguments.columns);
	if (entries.length === 0)
		errors.push(genericError("Add at least one column"));
	for (const item of entries) {
		const entry = (unwrapValue(item) ?? {}) as CheckJson;
		const alias = scalarValue(entry.alias ?? entry.name ?? entry.outputName);
		if (alias === undefined || alias === "") {
			errors.push(genericError("A computed column has no name"));
			continue;
		}
		const typed = expressionType(entry.expression, input.fields, errors);
		if (typed) added.push({ ...typed, name: String(alias) });
	}
	for (const name of duplicateNames(added.map((field) => field.name)))
		errors.push(checkError("duplicateColumn", { name }));
	return errors.length
		? { errors }
		: { errors, fields: withColumns(input.fields, added) };
};

const rankingFunctions = [
	"rowNumber",
	"rank",
	"denseRank",
	"percentRank",
	"ntile",
];
const offsetFunctions = ["lag", "lead"];

const rankingType = (fn: string) => {
	if (fn === "percentRank") return "DOUBLE";
	if (fn === "ntile") return "INTEGER";
	return "LONG";
};

const checkWindow = (node: CheckNode, ctx: CheckContext): Evaluation => {
	const input = ctx.input(node.arguments.input);
	if (!input.fields) return { errors: input.errors };
	const fields = input.fields;
	const orderBy = sortColumns(node.arguments.orderBy);
	const errors = missingColumns(
		[...listValues(node.arguments.partitionBy).map(columnName), ...orderBy],
		fields,
	);
	const added: SchemaField[] = [];
	const entries = listValues(node.arguments.windows);
	if (entries.length === 0)
		errors.push(genericError("A window needs at least one function"));
	for (const item of entries) {
		const entry = (unwrapValue(item) ?? {}) as CheckJson;
		const fn = String(
			scalarValue(entry.function ?? entry.aggregation ?? entry.fn) ?? "",
		);
		const ordered =
			rankingFunctions.includes(fn) || offsetFunctions.includes(fn);
		if (!ordered && !aggregateFunctions.includes(fn)) {
			errors.push(genericError(`Unsupported window function "${fn}"`));
			continue;
		}
		if (ordered && orderBy.length === 0) {
			errors.push(genericError(`"${fn}" needs an order by column`));
			continue;
		}
		const alias = scalarValue(entry.alias ?? entry.name ?? entry.outputName);
		if (rankingFunctions.includes(fn)) {
			added.push({
				name: alias === undefined ? fn : String(alias),
				type: rankingType(fn),
				nullable: false,
			});
			continue;
		}
		const name = columnName(entry.column ?? entry.columnName);
		const field = fields.find((candidate) => candidate.name === name);
		if (!field && fn !== "count") {
			errors.push(checkError("missingColumn", { name }));
			continue;
		}
		const type = field ? baseType(field.type) : "LONG";
		if ((fn === "sum" || fn === "avg") && !numericTypes.includes(type)) {
			errors.push(wrongType(type, ...numericTypes));
			continue;
		}
		added.push({
			name: alias === undefined ? `${fn}_${name || "rows"}` : String(alias),
			type: offsetFunctions.includes(fn) ? type : aggregateType(fn, type),
			nullable: fn !== "count" && fn !== "countDistinct",
		});
	}
	for (const name of duplicateNames(added.map((field) => field.name)))
		errors.push(checkError("duplicateColumn", { name }));
	return errors.length
		? { errors }
		: { errors, fields: withColumns(fields, added) };
};

const checkPivot = (node: CheckNode, ctx: CheckContext): Evaluation => {
	const input = ctx.input(node.arguments.input);
	if (!input.fields) return { errors: input.errors };
	const fields = input.fields;
	const groupBy = listValues(node.arguments.groupBy).map(columnName);
	const pivotColumn = columnName(node.arguments.pivotColumn);
	const errors = missingColumns([...groupBy, pivotColumn], fields);
	const values = listValues(node.arguments.values).map(scalarValue);
	if (values.length === 0)
		errors.push(genericError("A pivot needs at least one value"));
	const aggregated = aggregationFields(
		node.arguments.aggregations,
		fields,
		errors,
	);
	const output: SchemaField[] = groupBy.flatMap((name) =>
		fields.filter((field) => field.name === name),
	);
	for (const value of values)
		for (const field of aggregated)
			output.push({
				name:
					aggregated.length === 1 ? String(value) : `${value}_${field.name}`,
				type: field.type,
				nullable: true,
			});
	for (const name of duplicateNames(output.map((field) => field.name)))
		errors.push(checkError("duplicateColumn", { name }));
	return errors.length ? { errors } : { errors, fields: output };
};

const checkSelect = (node: CheckNode, ctx: CheckContext): Evaluation => {
	const input = ctx.input(node.arguments.input);
	if (!input.fields) return { errors: input.errors };
	const fields = input.fields;
	const names = listValues(node.arguments.columns).map(columnName);
	const errors: unknown[] = [];
	if (names.length === 0)
		errors.push(genericError("Select at least one column"));
	for (const name of names) {
		if (!name) errors.push(genericError("A selected column has no name"));
		else if (!fields.some((field) => field.name === name))
			errors.push(checkError("missingColumn", { name }));
	}
	for (const name of duplicateNames(names))
		errors.push(checkError("duplicateColumn", { name }));
	if (errors.length) return { errors };
	return {
		errors,
		fields: names.map(
			(name) => fields.find((field) => field.name === name) as SchemaField,
		),
	};
};

const checkFilter = (node: CheckNode, ctx: CheckContext): Evaluation => {
	const input = ctx.input(node.arguments.input);
	if (!input.fields) return { errors: input.errors };
	const name = columnName(node.arguments.column);
	const field = input.fields.find((candidate) => candidate.name === name);
	if (!field) return { errors: [checkError("missingColumn", { name })] };
	const operator = String(scalarValue(node.arguments.operator) ?? "");
	if (!filterOperators.includes(operator))
		return {
			errors: [genericError(`Unsupported filter operator "${operator}"`)],
		};
	const type = baseType(field.type);
	const errors: unknown[] = [];
	const wrongType = (expected: string[]) =>
		checkError("wrongDataType", {
			expectedType: typeList(...expected),
			actualType: typeList(type),
		});
	if (
		["gt", "gte", "lt", "lte"].includes(operator) &&
		!orderedTypes.includes(type)
	)
		errors.push(wrongType(orderedTypes));
	if (operator === "contains" && type !== "STRING")
		errors.push(wrongType(["STRING"]));
	if (operator !== "isNull" && operator !== "notNull") {
		const value = scalarValue(node.arguments.value);
		if (value === undefined)
			errors.push(genericError(`Operator "${operator}" needs a value`));
		else if (
			numericTypes.includes(type) &&
			operator !== "contains" &&
			(typeof value === "boolean" ||
				String(value).trim() === "" ||
				Number.isNaN(Number(value)))
		)
			errors.push(genericError(`Value "${value}" is not a number`));
		else if (
			type === "BOOLEAN" &&
			operator !== "contains" &&
			!["true", "false"].includes(String(value).toLowerCase())
		)
			errors.push(genericError(`Value "${value}" is not a boolean`));
	}
	return errors.length ? { errors } : { errors, fields: input.fields };
};

const checkRename = (node: CheckNode, ctx: CheckContext): Evaluation => {
	const input = ctx.input(node.arguments.input);
	if (!input.fields) return { errors: input.errors };
	const renames = new Map<string, string>();
	const errors: unknown[] = [];
	for (const pair of listValues(node.arguments.renames)) {
		const [from, to] = columnPair(pair);
		if (!from || !to)
			errors.push(genericError("A rename needs a source and a new name"));
		else if (!input.fields.some((field) => field.name === from))
			errors.push(checkError("missingColumn", { name: from }));
		else renames.set(from, to);
	}
	if (errors.length) return { errors };
	const fields = input.fields.map((field) => ({
		...field,
		name: renames.get(field.name) ?? field.name,
	}));
	for (const name of duplicateNames(fields.map((field) => field.name)))
		errors.push(checkError("duplicateColumn", { name }));
	return errors.length ? { errors } : { errors, fields };
};

const checkCast = (node: CheckNode, ctx: CheckContext): Evaluation => {
	const input = ctx.input(node.arguments.input);
	if (!input.fields) return { errors: input.errors };
	const name = columnName(node.arguments.column);
	const field = input.fields.find((candidate) => candidate.name === name);
	if (!field) return { errors: [checkError("missingColumn", { name })] };
	const target = baseType(String(scalarValue(node.arguments.targetType) ?? ""));
	if (!castTargets.includes(target))
		return {
			errors: [
				genericError(`Unsupported cast target "${target.toLowerCase()}"`),
			],
		};
	const source = baseType(field.type);
	if (!castable(source, target))
		return {
			errors: [
				checkError("invalidCast", {
					source: typeList(source),
					target: physicalType(target),
				}),
			],
		};
	return {
		errors: [],
		fields: input.fields.map((candidate) =>
			candidate.name === name
				? { name, type: target, nullable: true }
				: candidate,
		),
	};
};

const checkJoin = (node: CheckNode, ctx: CheckContext): Evaluation => {
	const left = ctx.input(node.arguments.left);
	const right = ctx.input(node.arguments.right);
	const errors = [...left.errors, ...right.errors];
	if (!left.fields || !right.fields) return { errors };
	const joinType = String(scalarValue(node.arguments.joinType) ?? "inner");
	if (!joinTypes.includes(joinType))
		errors.push(genericError(`Unsupported join type "${joinType}"`));
	const keys = listValues(node.arguments.on).map(columnPair);
	if (keys.length === 0)
		errors.push(genericError("A join needs at least one key pair"));
	for (const [leftName, rightName] of keys) {
		const leftField = left.fields.find((field) => field.name === leftName);
		const rightField = right.fields.find((field) => field.name === rightName);
		if (!leftField)
			errors.push(checkError("missingColumn", { name: leftName }));
		if (!rightField)
			errors.push(checkError("missingColumn", { name: rightName }));
		if (!leftField || !rightField) continue;
		const leftType = baseType(leftField.type);
		const rightType = baseType(rightField.type);
		if (!joinable(leftType, rightType))
			errors.push(
				checkError("incompatibleColumnTypes", {
					leftColumn: rightName,
					rightColumn: leftName,
					leftType: typeList(rightType),
					rightType: typeList(leftType),
				}),
			);
	}
	if (errors.length) return { errors };
	const leftNullable = joinType === "right" || joinType === "full";
	const rightNullable = joinType === "left" || joinType === "full";
	const taken = new Set(left.fields.map((field) => field.name));
	const fields = left.fields.map((field) => ({
		...field,
		nullable: field.nullable || leftNullable,
	}));
	for (const field of right.fields) {
		const name = uniqueRightName(field.name, taken);
		taken.add(name);
		fields.push({ ...field, name, nullable: field.nullable || rightNullable });
	}
	return { errors, fields };
};

const checkAggregate = (node: CheckNode, ctx: CheckContext): Evaluation => {
	const input = ctx.input(node.arguments.input);
	if (!input.fields) return { errors: input.errors };
	const errors: unknown[] = [];
	const output: SchemaField[] = [];
	for (const name of listValues(node.arguments.groupBy).map(columnName)) {
		const field = input.fields.find((candidate) => candidate.name === name);
		if (field) output.push(field);
		else errors.push(checkError("missingColumn", { name }));
	}
	output.push(
		...aggregationFields(node.arguments.aggregations, input.fields, errors),
	);
	for (const name of duplicateNames(output.map((field) => field.name)))
		errors.push(checkError("duplicateColumn", { name }));
	return errors.length ? { errors } : { errors, fields: output };
};

const checkUnion = (node: CheckNode, ctx: CheckContext): Evaluation => {
	const inputs = listValues(node.arguments.inputs).map((value) =>
		ctx.input(value),
	);
	const errors = inputs.flatMap((input) => input.errors);
	if (inputs.length < 2)
		errors.push(genericError("A union needs at least two inputs"));
	const resolved = inputs.flatMap((input) =>
		input.fields ? [input.fields] : [],
	);
	if (errors.length || resolved.length !== inputs.length) return { errors };
	const [first, ...rest] = resolved;
	const fields = first.map((field) => ({ ...field }));
	for (const other of rest) {
		for (const field of fields) {
			const match = other.find((candidate) => candidate.name === field.name);
			if (!match) {
				errors.push(checkError("missingColumn", { name: field.name }));
				continue;
			}
			const expected = baseType(field.type);
			const actual = baseType(match.type);
			if (!joinable(expected, actual)) {
				errors.push(
					checkError("incompatibleColumnTypes", {
						leftColumn: match.name,
						rightColumn: field.name,
						leftType: typeList(actual),
						rightType: typeList(expected),
					}),
				);
				continue;
			}
			field.type = widerType(expected, actual);
			field.nullable = field.nullable || match.nullable;
		}
		for (const extra of other)
			if (!first.some((candidate) => candidate.name === extra.name))
				errors.push(checkError("missingColumn", { name: extra.name }));
	}
	return errors.length ? { errors } : { errors, fields };
};

const datasetChecks: Record<
	string,
	(node: CheckNode, ctx: CheckContext) => Evaluation
> = {
	select: checkSelect,
	project: (node, ctx) => checkSelect({...node, arguments: {input: node.arguments.dataset ?? node.arguments.input, columns: node.arguments.columns}}, ctx),
	filter: checkFilter,
	rename: checkRename,
	cast: checkCast,
	join: checkJoin,
	aggregate: checkAggregate,
	union: checkUnion,
	sort: checkSort,
	dedupe: checkDedupe,
	derive: checkDerive,
	window: checkWindow,
	pivot: checkPivot,
};

const normalizeExecutorTransform = (raw: CheckJson): CheckJson => {
	if (typeof raw.transformId === "string" || typeof raw.type !== "string")
		return raw;
	const { id, type, ...rest } = raw;
	if (type === "filter")
		return {
			id,
			transformId: type,
			arguments: {
				input: rest.input,
				column: rest.column,
				operator: rest.op,
				value: rest.value,
			},
		};
	if (type === "rename")
		return {
			id,
			transformId: type,
			arguments: {
				input: rest.input,
				renames: Object.entries(
					(rest.renames ?? {}) as Record<string, string>,
				).map(([from, to]) => ({ from, to })),
			},
		};
	if (type === "join")
		return {
			id,
			transformId: type,
			arguments: {
				left: rest.left,
				right: rest.right,
				joinType: rest.joinType,
				on: ((rest.on ?? []) as [string, string][]).map(([left, right]) => ({
					left,
					right,
				})),
			},
		};
	return { id, transformId: type, arguments: rest };
};

const datasetFieldsOf = (rid: string, branchNames: string[]): InputResult => {
	if (byRid(rid)?.type !== "dataset")
		return { errors: [genericError(`Input dataset ${rid} does not exist`)] };
	const schema = branchNames
		.map((branch) => schemaOf(rid, branch))
		.find((candidate) => candidate !== undefined);
	if (!schema)
		return { errors: [genericError(`Input dataset ${rid} has no schema`)] };
	return {
		errors: [],
		fields: schema.fields.map((field) => ({
			name: field.name,
			type: baseType(field.type),
			nullable: field.nullable,
		})),
	};
};

type CheckRequest = PipelineCheckRequest & {
	branch?: string;
	fallbackBranches?: string[];
};

type TestableRequest = CheckRequest & {
	tests?: CheckJson[];
	testData?: CheckJson[];
};

const testFieldsOf = (source: CheckJson | undefined) => {
	const schema = (source?.schema ?? source) as CheckJson | undefined;
	const list = schema?.fieldSchemaList ?? schema?.fields ?? schema?.columns;
	if (!Array.isArray(list)) return undefined;
	return (list as CheckJson[]).map((field) => ({
		name: String(field.name ?? ""),
		type: baseType(
			String(scalarValue(field.type ?? field.physicalType) ?? "STRING"),
		),
		nullable: field.nullable !== false,
	}));
};

export const checkTestable = (req: TestableRequest) => {
	const tests = Array.isArray(req.tests) ? req.tests : [];
	const testData = Array.isArray(req.testData) ? req.testData : [];
	const sourceById = new Map(
		testData.map((source, index) => [
			String(source.id ?? source.rid ?? source.dataSourceId ?? index),
			source,
		]),
	);
	return {
		compactedTypes: {},
		result: tests.map((test, index) => {
			const testId = String(test.id ?? test.testId ?? test.rid ?? index);
			const overrides: Record<string, SchemaField[]> = {};
			const inputs = (test.inputs ?? test.inputMappings ?? {}) as Record<
				string,
				unknown
			>;
			for (const [rid, sourceRef] of Object.entries(inputs)) {
				const source =
					sourceById.get(String(scalarValue(sourceRef))) ??
					(sourceRef as CheckJson);
				const fields = testFieldsOf(source);
				if (fields) overrides[rid] = fields;
			}
			for (const source of testData) {
				const rid = source.datasetRid ?? source.inputRid;
				const owner = source.testId;
				const fields = testFieldsOf(source);
				if (typeof rid === "string" && fields && (owner ?? testId) === testId)
					overrides[rid] ??= fields;
			}
			const checked = checkBuildable({ ...req, schemaOverrides: overrides });
			const result = checked.result as CheckJson;
			if (result.type === "success")
				return {
					testId,
					result: {
						type: "success",
						success: {
							transforms: (result.success as CheckJson).transforms,
						},
					},
				};
			const error = result.error as CheckJson;
			return {
				testId,
				result: {
					type: "error",
					error: {
						transforms: error.transforms,
						outputs: error.targets,
						argumentErrors: [],
					},
				},
			};
		}),
	};
};

export const checkBuildable = (
	req: CheckRequest & { schemaOverrides?: Record<string, SchemaField[]> },
) => {
	const rawTransforms = (req.pipeline?.transforms ?? []) as CheckJson[];
	const targets = (req.pipeline?.targets ?? []) as CheckJson[];
	const branchNames = [
		req.branch ?? "master",
		...(req.fallbackBranches ?? []),
		"master",
	];
	const fieldsOf = (rid: string): InputResult => {
		const override = req.schemaOverrides?.[rid];
		if (override) return { errors: [], fields: override };
		return datasetFieldsOf(rid, branchNames);
	};
	const nodes: CheckNode[] = rawTransforms
		.filter((raw) => typeof raw?.id === "string")
		.map((raw) => normalizeExecutorTransform(raw))
		.map((raw) => ({
			id: raw.id as string,
			transformId: String(raw.transformId ?? ""),
			arguments: (raw.arguments ?? {}) as CheckJson,
		}));
	const byNodeId = new Map(nodes.map((node) => [node.id, node]));
	const isDatasetNode = (node?: CheckNode) =>
		node !== undefined && node.transformId in datasetTransformSpecs;

	const inputRef = (value: unknown) => {
		const reference = outputReferences(value)[0];
		if (typeof reference?.id === "string")
			return {
				node: reference.id,
				parameterId: reference.parameterId as string | undefined,
			};
		const text = scalarValue(value);
		if (typeof text !== "string") return undefined;
		return byNodeId.has(text) ? { node: text } : { dataset: text };
	};

	const inputValues = (node: CheckNode) =>
		Object.entries(datasetTransformSpecs[node.transformId]?.parameters ?? {}).flatMap(
			([name, parameter]) => {
				if (parameter.kind === "dataset") return [node.arguments[name]];
				if (parameter.kind === "datasetList")
					return listValues(node.arguments[name]);
				return [];
			},
		);

	const edges = (node: CheckNode) => {
		const ids = new Set<string>();
		for (const reference of outputReferences(node.arguments))
			if (typeof reference.id === "string") ids.add(reference.id);
		for (const value of inputValues(node)) {
			const ref = inputRef(value);
			if (ref?.node) ids.add(ref.node);
		}
		return [...ids].filter((id) => byNodeId.has(id));
	};

	const cyclic = new Set<string>();
	const color = new Map<string, "gray" | "black">();
	const stack: string[] = [];
	const walk = (id: string) => {
		color.set(id, "gray");
		stack.push(id);
		for (const next of edges(byNodeId.get(id) as CheckNode)) {
			if (color.get(next) === "gray") {
				for (const member of stack.slice(stack.indexOf(next)))
					cyclic.add(member);
				continue;
			}
			if (!color.has(next)) walk(next);
		}
		stack.pop();
		color.set(id, "black");
	};
	for (const node of nodes) if (!color.has(node.id)) walk(node.id);

	const evaluations = new Map<string, Evaluation>();
	const evaluate = (id: string): Evaluation => {
		const cached = evaluations.get(id);
		if (cached) return cached;
		const node = byNodeId.get(id) as CheckNode;
		const spec = datasetTransformSpecs[node.transformId];
		const remember = (result: Evaluation) => {
			evaluations.set(id, result);
			return result;
		};
		if (cyclic.has(id))
			return remember({ errors: [checkError("transformCycle")] });
		const missingArguments = Object.entries(spec.parameters)
			.filter(
				([name, parameter]) =>
					!parameter.optional && node.arguments[name] == null,
			)
			.map(([name]) => genericError(`Required argument "${name}" is missing`));
		if (missingArguments.length) return remember({ errors: missingArguments });
		const ctx: CheckContext = {
			input: (value) => {
				const ref = inputRef(value);
				if (!ref)
					return { errors: [genericError("An input is not connected")] };
				if (ref.dataset) return fieldsOf(ref.dataset);
				const target = byNodeId.get(ref.node as string);
				if (!target)
					return {
						errors: [
							checkError("transformOutputDoesNotExist", {
								transformOutput: {
									id: ref.node,
									parameterId: ref.parameterId ?? "output",
								},
							}),
						],
					};
				if (!isDatasetNode(target))
					return {
						errors: [
							genericError(`Transform ${target.id} does not output a dataset`),
						],
					};
				if (ref.parameterId && ref.parameterId !== "output")
					return {
						errors: [
							checkError("transformOutputNotFound", {
								transformId: target.id,
								outputParameterId: ref.parameterId,
							}),
						],
					};
				const upstream = evaluate(target.id);
				if (upstream.fields) return { errors: [], fields: upstream.fields };
				return {
					errors: [genericError(`Input transform ${target.id} has errors`)],
				};
			},
		};
		const result = datasetChecks[node.transformId](node, ctx);
		const otherArguments = Object.fromEntries(
			Object.entries(node.arguments).filter(
				([name]) =>
					spec.parameters[name]?.kind !== "dataset" &&
					spec.parameters[name]?.kind !== "datasetList",
			),
		);
		for (const reference of outputReferences(otherArguments))
			if (typeof reference.id !== "string" || !byNodeId.has(reference.id))
				result.errors.push(
					checkError("transformOutputDoesNotExist", {
						transformOutput: reference,
					}),
				);
		return remember(
			result.errors.length ? { errors: result.errors } : result,
		);
	};

	const stubbed = rawTransforms.map((raw) => {
		const node = byNodeId.get(raw?.id as string);
		if (!isDatasetNode(node)) return raw;
		return {
			id: node?.id,
			transformId: "literalIdentity",
			arguments: { literal: { type: "stub" } },
		};
	});
	const logic = checkPipeline({
		pipeline: { ...req.pipeline, transforms: stubbed as never, targets: [] },
	}).result as {
		type: string;
		error?: { transforms: Record<string, CheckJson> };
		success?: { transforms: Record<string, unknown> };
	};
	const fromLogic: Record<string, CheckJson> =
		logic.type === "error"
			? (logic.error?.transforms ?? {})
			: Object.fromEntries(
					Object.entries(logic.success?.transforms ?? {}).map(
						([id, entry]) => [id, { type: "success", success: entry }],
					),
				);

	const transformEntries: Record<string, CheckJson> = {};
	const outputSchemas: Record<string, SchemaField[]> = {};
	for (const node of nodes) {
		if (cyclic.has(node.id)) {
			transformEntries[node.id] = {
				type: "error",
				error: { errors: [checkError("transformCycle")], children: {} },
			};
			continue;
		}
		if (!isDatasetNode(node)) {
			if (fromLogic[node.id]) transformEntries[node.id] = fromLogic[node.id];
			continue;
		}
		const result = evaluate(node.id);
		if (!result.fields) {
			transformEntries[node.id] = {
				type: "error",
				error: { errors: result.errors, children: {} },
			};
			continue;
		}
		outputSchemas[node.id] = result.fields;
		transformEntries[node.id] = {
			type: "success",
			success: {
				contracts: {
					output: {
						structural: {
							type: "dataset",
							dataset: {
								columns: Object.fromEntries(
									result.fields.map((field) => [field.name, typeList(field.type)]),
								),
							},
						},
						supportedReadModes: [],
					},
				},
				warnings: [],
				children: {},
			},
		};
	}

	const datasetOf = (target: CheckJson) => {
		const nested = target.dataset as CheckJson | undefined;
		const rid = target.datasetRid ?? nested?.datasetRid ?? nested?.rid;
		return typeof rid === "string" ? rid : undefined;
	};
	const outputCounts = new Map<string, number>();
	for (const target of targets) {
		const rid = datasetOf(target);
		if (rid) outputCounts.set(rid, (outputCounts.get(rid) ?? 0) + 1);
	}
	const targetEntries: Record<string, CheckJson> = {};
	targets.forEach((target, index) => {
		const key = String(target.id ?? target.datasetRid ?? index);
		const errors: unknown[] = [];
		const rid = datasetOf(target);
		if (rid && (outputCounts.get(rid) ?? 0) > 1)
			errors.push(
				genericError(`Output dataset ${rid} is written by more than one target`),
			);
		const ref = target.input == null ? undefined : inputRef(target.input);
		const found = ref?.node ? byNodeId.get(ref.node) : undefined;
		let source: InputResult = { errors: [] };
		if (target.input != null && !ref)
			source = {
				errors: [genericError("The output is not connected to a transform")],
			};
		else if (ref?.dataset) source = fieldsOf(ref.dataset);
		else if (ref?.node && !found)
			source = {
				errors: [
					checkError("transformOutputDoesNotExist", {
						transformOutput: {
							id: ref.node,
							parameterId: ref.parameterId ?? "output",
						},
					}),
				],
			};
		else if (found && isDatasetNode(found)) {
			const evaluated = evaluate(found.id);
			source = evaluated.fields
				? { errors: [], fields: evaluated.fields }
				: { errors: [genericError(`Input transform ${found.id} has errors`)] };
		}
		errors.push(...source.errors);
		if (source.fields && Array.isArray(target.primaryKey))
			for (const name of target.primaryKey as string[])
				if (!source.fields.some((field) => field.name === name))
					errors.push(checkError("missingColumn", { name }));
		targetEntries[key] = errors.length
			? { type: "error", error: { errors, children: {} } }
			: { type: "success", success: { warnings: [] } };
	});

	const failed = [
		...Object.values(transformEntries),
		...Object.values(targetEntries),
	].some((entry) => entry.type === "error");
	if (!failed)
		return {
			compactedTypes: {},
			outputSchemas,
			result: {
				type: "success",
				success: {
					transforms: Object.fromEntries(
						Object.entries(transformEntries).map(([id, entry]) => [
							id,
							entry.success,
						]),
					),
					targets: Object.fromEntries(
						Object.entries(targetEntries).map(([id, entry]) => [
							id,
							entry.success,
						]),
					),
					warnings: [],
				},
			},
		};
	return {
		compactedTypes: {},
		outputSchemas,
		result: {
			type: "error",
			error: {
				transforms: transformEntries,
				targets: targetEntries,
				argumentErrors: [],
				samplingStrategyErrors: {},
				globalWarnings: [],
			},
		},
	};
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
	value !== null && typeof value === "object" && !Array.isArray(value);

const validSandboxMigrations = (change: unknown, properties: Set<string>) => {
	if (!isRecord(change) || change.type !== "newVersion" || !isRecord(change.newVersion)) return false;
	const { migrations } = change.newVersion;
	if (!Array.isArray(migrations) || !migrations.length) return false;
	return migrations.every((item: unknown) => {
		if (!isRecord(item)) return false;
		if (item.type === "dropAllPatches") return isRecord(item.dropAllPatches);
		if (item.type === "dropProperty") return isRecord(item.dropProperty) && typeof item.dropProperty.property === "string" && item.dropProperty.property.startsWith("ri.ontology.main.property.");
		if (item.type !== "cast" || !isRecord(item.cast)) return false;
		return typeof item.cast.property === "string" && properties.has(item.cast.property) && isRecord(item.cast.target) && typeof item.cast.target.type === "string";
	});
};

const svc = {
	name: "eddie",
	prefix: "/eddie/api",
	handle: async (ctx: Parameters<Service["handle"]>[0]) => {
		const { path, method, body, url } = ctx;
		const rest = path.slice("/eddie/api".length);
		const ontologyList = /^\/ontology\/(all-interfaces|all-shared-properties)\/([^/]+)$/.exec(rest);
		if (ontologyList && method === "POST") {
			if (decodeURIComponent(ontologyList[2]) !== "ri.ontology.main.ontology.fossantir") return json({ errorCode: "NOT_FOUND", errorName: "Ontology:OntologyNotFound" }, 404);
			const input = await body();
			const branch = branchOf(input.branchRid);
			if (input.branchRid && !branch) return json({ errorCode: "NOT_FOUND", errorName: "Ontology:BranchNotFound" }, 404);
			return withBranchView(branch, async () => {
				const interfaces = ontologyList[1] === "all-interfaces";
				const values = interfaces ? customInterfaceTypes() : customSharedPropertyTypes();
				const name = String(input.name ?? "").toLowerCase();
				const matching = values.filter((value) => `${value.apiName ?? ""} ${value.displayMetadata.displayName}`.toLowerCase().includes(name));
				return json({ [interfaces ? "interfaceTypes" : "sharedPropertyTypes"]: matching });
			});
		}
		const ontologyBranch = /^\/ontology\/(?:branch-rid\/([^/]+)\/([^/]+)|([^/]+)\/sandboxes\/([^/]+)\/(new-service-branch|rebase-service-branch|schema-migrations))$/.exec(rest);
		if (ontologyBranch) {
			const pipeline = pipelines.get(decodeURIComponent(ontologyBranch[1] ?? ontologyBranch[3]));
			const sandbox = pipeline?.sandboxes.find((s) => s.id === decodeURIComponent(ontologyBranch[2] ?? ontologyBranch[4]));
			if (!pipeline || !sandbox) return json({ errorCode: "NOT_FOUND", errorName: "Eddie:SandboxNotFound" }, 404);
			const branch = branchOf(sandbox.ontologyBranchRid);
			if (method === "GET" && ontologyBranch[1]) return json({ branchRid: branch?.rid ?? null });
			if (method === "POST" && ontologyBranch[5] === "new-service-branch") {
				const created = await createOntologyBranch({ displayName: `${pipeline.name}: ${sandbox.name}`, globalBranchRid: sandbox.globalBranchRid });
				sandbox.ontologyBranchRid = created.rid;
				await savePipelineState();
				return json({ branchDetails: { branchRid: created.rid, latestVersion: branchVersionRid(created) } });
			}
			if (method === "POST" && ontologyBranch[5] === "schema-migrations") {
				if (branch?.status !== "active") return conjureErrorResponse("NOT_FOUND", "Ontology:BranchNotFound");
				const input = await body();
				const changes = input?.objectTypeSchemaMigrations;
				if (!changes || typeof changes !== "object" || Array.isArray(changes) || typeof input.expectedLatestOntologyVersion !== "string") return invalidArgument();
				const latestVersion = branchVersionRid(branch);
				if (input.expectedLatestOntologyVersion !== latestVersion) return json({ type: "error", error: { type: "ontologyVersionMismatch", ontologyVersionMismatch: { latestVersion } } });
				const { allObjectTypes } = await import("./ontology-metadata");
				const objects = await withBranchView(branch, async () => allObjectTypes());
				for (const [rid, change] of Object.entries(changes)) {
					const object = objects.find((item) => item.rid === rid);
					if (!object || !validSandboxMigrations(change, new Set(Object.values(object.propertyTypes).map(({ rid }) => rid)))) return invalidArgument(undefined, { objectTypeRid: rid });
				}
				if (branchVersionRid(branch) !== latestVersion || branch.status !== "active") return json({ type: "error", error: { type: "ontologyVersionMismatch", ontologyVersionMismatch: { latestVersion: branchVersionRid(branch) } } });
				if (!Object.keys(changes).length) return invalidArgument();
				const { ontologyVersion } = await modifyOntology({ ontologyBranchRid: branch.rid, objectTypeSchemaMigrations: changes });
				return json({ type: "success", success: { ontologyVersion } });
			}
			if (method === "POST" && ontologyBranch[5] === "rebase-service-branch") {
				if (!branch) return json({ errorCode: "NOT_FOUND", errorName: "Ontology:BranchNotFound" }, 404);
				const conflicts = branchConflicts(branch.rid);
				if (conflicts.length) return json({ errorCode: "CONFLICT", errorName: "Ontology:RebaseConflict", parameters: { conflicts } }, 409);
				await updateOntologyBranch(branch.rid, { baseVersion: Number(versionRid().split("-").at(-1)) });
				return json({ branchDetails: { branchRid: branch.rid, latestVersion: branchVersionRid(branch) } });
			}
		}

		const reconcile = /^\/ontology\/([^/]+)\/sandboxes\/([^/]+)\/versions\/([^/]+)\/reconcile-ontology-targets$/.exec(rest);
		if (reconcile && method === "POST") {
			const pipeline = pipelines.get(decodeURIComponent(reconcile[1]));
			const sandbox = pipeline?.sandboxes.find((item) => item.id === decodeURIComponent(reconcile[2]));
			if (!pipeline || !sandbox) return json({ errorCode: "NOT_FOUND", errorName: "Eddie:SandboxNotFound" }, 404);
			const head = headOf(pipeline, sandbox);
			if (head.id !== decodeURIComponent(reconcile[3])) return json({ errorCode: "CONFLICT", errorName: "PipelineBuilder:SandboxEditConflict" }, 409);
			const branch = branchOf(sandbox.ontologyBranchRid);
			if (!branch) return json({ errorCode: "NOT_FOUND", errorName: "Ontology:BranchNotFound" }, 404);
			const { allObjectTypes } = await import("./ontology-metadata");
			const content = structuredClone(pipelineSnapshots.get(head.id) ?? pipelineContent(head));
			const snapshot = content.snapshot as { targets?: Record<string, any>[] };
			const objects = await withBranchView(branch, async () => allObjectTypes());
			for (const target of snapshot.targets ?? []) {
				if (target.target?.type !== "object" || !target.target.object?.rid) continue;
				const object = objects.find((item) => item.rid === target.target.object.rid);
				if (!object) return json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound", parameters: { objectTypeRid: target.target.object.rid } }, 404);
				const properties = Object.values(object.propertyTypes);
				const original = target.target.object.properties ?? [];
				target.target.object = {
					...target.target.object,
					apiName: object.apiName,
					displayName: object.displayMetadata.displayName,
					pluralDisplayName: object.displayMetadata.pluralDisplayName,
					primaryKeyPropertyId: properties.find((property) => property.rid === object.primaryKeys[0])?.id,
					properties: properties.map((property) => ({ ...original.find((item: Record<string, any>) => item.id === property.id), id: property.id, name: property.displayMetadata.displayName, type: property.type })),
				};
			}
			const version: Version = { id: uuid(), parentId: head.id, sandboxId: sandbox.id, message: "Reconcile ontology targets", attribution: attribution() };
			pipeline.versions.push(version);
			sandbox.head = version.id;
			pipelineSnapshots.set(version.id, { ...content, version: { ...version, backend: "Spark" } });
			await savePipelineState();
			return json({ newVersion: version.id, newOntologyVersion: branchVersionRid(branch) });
		}

		const seg = rest.split("/").filter(Boolean).map(decodeURIComponent);

		if (rest === "/input-resolution/resolve-v2" && method === "POST") {
			const req = (await body()) as {
				inputs?: { type: string; dataset?: { rid: string } }[];
				branch?: string;
				fallbackBranches?: string[];
			};
			const candidates = [
				req.branch ?? "master",
				...(req.fallbackBranches ?? []),
				"master",
			];
			return json({
				resolvedInputs: (req.inputs ?? []).map((input) => {
					const rid = input.dataset?.rid ?? "";
					if (input.type !== "dataset" || byRid(rid)?.type !== "dataset")
						return {
							unresolvedInput: input,
							resolvedInput: { type: "error", error: [{ type: "generic", generic: { message: `Input dataset ${rid} does not exist` } }] },
						};
					const transactions = txnsOf(rid).filter(
						(item) => item.status === "COMMITTED",
					);
					const branch = candidates.find((candidate) =>
						transactions.some((item) => item.branchId === candidate) && schemaOf(rid, candidate),
					);
					const transaction = transactions
						.filter((item) => item.branchId === branch)
						.sort((a, b) => (b.closedAt ?? b.startedAt).localeCompare(a.closedAt ?? a.startedAt))[0];
					return {
						unresolvedInput: input,
						resolvedInput:
							branch && transaction
								? {
										type: "dataset",
										dataset: {
											branch,
											endTransactionRid: transaction.rid,
											schemaId: rid,
										},
									}
								: { type: "error", error: [{ type: "datasetBranchNotFound", datasetBranchNotFound: { branch: req.branch ?? "master" } }] },
					};
				}),
			});
		}
		if (seg[0] === "deployment") {
			const missingPipeline = (pipelineRid: string) =>
				conjureErrorResponse("NOT_FOUND", "Compass:NotFound", { pipelineRid });
			if (method === "POST" && (rest === "/deployment/deployments" || rest === "/deployment/deployments/v2")) {
				const req = ((await body()) ?? {}) as { pipelineRid?: string; pipelineRids?: string[]; deploymentIds?: string[] };
				const wanted = new Set(req.pipelineRids ?? (req.pipelineRid ? [req.pipelineRid] : [...pipelines.keys()]));
				const deployments = [...wanted].flatMap((rid) =>
					(pipelines.get(rid)?.deployments ?? [])
						.filter((item) => !req.deploymentIds || req.deploymentIds.includes(item.id))
						.map((item) => ({ ...item, pipelineRid: rid, status: { type: item.status ?? "succeeded", [item.status ?? "succeeded"]: {} } })),
				);
				return json({ deployments });
			}
			if (method === "POST" && seg[2] === "pipelineRid" && seg[4] === "cancel") {
				const p = pipelines.get(seg[3]);
				const found = p?.deployments?.find((item) => item.id === seg[1]);
				if (!p || !found) return missingPipeline(seg[3] ?? "");
				found.status = "canceled";
				await savePipelineState();
				return json({ deploymentId: found.id, status: "canceled" });
			}
			const p = pipelines.get(seg[1]);
			const sandbox = p?.sandboxes.find((item) => item.id === seg[3]);
			if (seg[2] === "sandboxes" && (!p || !sandbox)) return missingPipeline(seg[1] ?? "");
			if (seg[2] === "sandboxes" && p && sandbox) {
				const head = headOf(p, sandbox);
				const snapshot = deploySnapshotOf(head.id);
				if (method === "POST" && (seg[4] === "check-deployable" || seg[4] === "check-proposed-deployable")) {
					const req = ((await body()) ?? {}) as { currentVersionId?: string; targetBuildSelection?: BuildSelection };
					const supportedStateOverrides = { supportedStateStrategyOverrides: [] };
					const errors = [
						...(sandbox.archived ? [{ type: "generic", generic: { message: `Sandbox ${sandbox.id} is archived` } }] : []),
						...(req.currentVersionId && req.currentVersionId !== head.id
							? [{ type: "generic", generic: { message: `Version ${req.currentVersionId} is not the latest version of sandbox ${sandbox.id}` } }]
							: []),
						...(selectedTargetIds(snapshot, req.targetBuildSelection) ? [] : [{ type: "invalidTargetBuildSelection", invalidTargetBuildSelection: {} }]),
					];
					if (errors.length) return json({ type: "notDeployable", notDeployable: { errors, supportedStateOverrides } });
					return json({
						type: "deployable",
						deployable: {
							supportedStateOverrides,
							targetBuildConstraints: {
								targetsRequiredToBuild: (snapshot?.targets ?? []).flatMap((target) =>
									typeof target.id === "string" && !targetDataset(target) ? [target.id] : [],
								),
							},
							sandboxDeployWarnings: [],
						},
					});
				}
				if (method === "POST" && (seg[4] === "deploy" || seg[4] === "deploy-v2")) {
					const req = ((await body()) ?? {}) as { currentVersionId?: string; acknowledgements?: unknown[]; targetBuildSelection?: BuildSelection };
					const versionId = req.currentVersionId ?? head.id;
					if (versionId !== head.id || sandbox.archived) return conjureErrorResponse("CONFLICT");
					const selected = selectedTargetIds(snapshot, req.targetBuildSelection);
					if (!selected) return invalidArgument();
					await requireWrite(
						...(snapshot?.targets ?? []).flatMap((target) => {
							const rid = targetDataset(target)?.rid;
							return typeof rid === "string" ? [rid] : [];
						}),
					);
					if (req.acknowledgements?.length) sandbox.acknowledgements = req.acknowledgements;
					const { status = "failed" } = await deployOutputs(p, sandbox, versionId, selected);
					const result = { type: status, [status]: {} };
					return json(seg[4] === "deploy" ? result : { versionId, result });
				}
				if (method === "POST" && seg[4] === "acknowledge") {
					const req = ((await body()) ?? {}) as { acknowledgements?: unknown[] };
					sandbox.acknowledgements = req.acknowledgements ?? [req];
					await savePipelineState();
					return json({ acknowledged: sandbox.acknowledgements.length });
				}
				if (method === "GET" && seg[4] === "changes" && seg[5] === "current") {
					const current = p.deployments?.find((item) => item.sandboxId === sandbox.id);
					return json({
						currentVersionId: head.id,
						deployedVersionId: current?.versionId ?? null,
						changed: current?.versionId !== head.id,
						diff: computePipelineDiff(
							(current ? pipelineSnapshots.get(current.versionId) : {}) as DiffSide,
							(pipelineSnapshots.get(head.id) ?? {}) as DiffSide,
						),
					});
				}
				if (method === "GET" && seg[4] === "current" && (!seg[5] || seg[5] === "v2")) {
					const current = p.deployments?.find((item) => item.sandboxId === sandbox.id);
					const statusType = current?.status ?? "succeeded";
					return json({
						deployment: current
							? { ...current, status: { type: statusType, [statusType]: {} } }
							: null,
					});
				}
				if (method === "POST" && seg[4] === "version" && seg[6] === "targets" && seg[7] === "status") {
					return json({ statuses: targetStatusesOf(p, sandbox, decodeURIComponent(seg[5])) });
				}
			}
			return undefined;
		}
		if (
			[
				"/diff-tests/compute",
				"/diff-tests/compute-for-versions",
				"/diff-tests/compute-for-snapshots",
				"/diff-tests/proposal/compute",
			].includes(rest)
		) {
			const req = ((await body()) ?? {}) as {
				pipelineRid?: string;
				leftVersionId?: string;
				rightVersionId?: string;
				left?: DiffSide;
				right?: DiffSide;
				leftSnapshots?: Record<string, unknown>;
				rightSnapshots?: Record<string, unknown>;
				proposalRid?: string;
				leftPipelineVersion?: string;
				rightPipelineVersion?: string;
			};
			const stored = (id?: string): DiffSide => {
				const content = id ? pipelineSnapshots.get(id) : undefined;
				return (content ?? {}) as DiffSide;
			};
			const payload =
				rest === "/diff-tests/compute"
					? computePipelineDiff(
							stored(req.leftVersionId),
							stored(req.rightVersionId),
						)
					: rest === "/diff-tests/proposal/compute"
						? computePipelineDiff(
								stored(req.leftPipelineVersion),
								stored(req.rightPipelineVersion),
							)
						: rest === "/diff-tests/compute-for-snapshots"
							? computePipelineDiff(
								 req.left ?? { snapshot: req.leftSnapshots ?? {} },
								 req.right ?? { snapshot: req.rightSnapshots ?? {} },
							)
							: computePipelineDiff(req.left ?? {}, req.right ?? {});
			return json(
				rest === "/diff-tests/proposal/compute"
					? {
							diff: payload,
							reviewedChanges: reviewedChanges.get(req.proposalRid ?? "") ?? {},
						}
					: payload,
			);
		}
		if (rest === "/diff-tests/proposal/set-reviewed-changes") {
			const req = (await body()) as {
				proposalRid?: string;
				reviewedChanges?: unknown;
			};
			if (!req?.proposalRid) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
			reviewedChanges.set(req.proposalRid, req.reviewedChanges ?? {});
			await saveReviewedChanges();
			return json({ reviewedChanges: reviewedChanges.get(req.proposalRid) });
		}
		if (
			method === "GET" &&
			seg[0] === "pipeline-export" &&
			seg[2] === "sandboxes" &&
			seg[3] === "export" &&
			seg[4] === "status" &&
			seg[5] === "latest"
		) {
			const status = await kvGet<Record<string, unknown>>(
				"eddie-pipeline-exports",
				seg[1],
			);
			return json(status ?? { type: "notExported", notExported: {} });
		}
		if (
			method === "POST" &&
			seg[0] === "pipeline-export" &&
			seg[2] === "sandboxes" &&
			seg[3] === "export"
		) {
			const req = ((await body()) ?? {}) as {
				sandboxId?: string;
				versionId?: string;
				exportConfig?: {
					type?: string;
					authoring?: {
						target?: {
							existingRepository?: { repositoryRid?: string; branch?: string };
						};
					};
				};
			};
			const failure = (type: string, detail: Record<string, unknown>) =>
				json({ type: "failure", failure: { type, [type]: detail } });
			const p = pipelines.get(seg[1]);
			const repository =
				req.exportConfig?.authoring?.target?.existingRepository;
			if (req.exportConfig?.type !== "authoring" || !repository?.repositoryRid)
				return failure("exportTypeNotSupported", {
					exportType: req.exportConfig?.type ?? "unknown",
					backend: { type: "spark", spark: {} },
				});
			const repo = byRid(repository.repositoryRid);
			if (!p || !repo)
				return failure("generic", {
					message: `Repository ${repository.repositoryRid} does not exist`,
				});
			const sandbox =
				p.sandboxes.find((item) => item.id === req.sandboxId) ?? p.sandboxes[0];
			const versionId = req.versionId ?? headOf(p, sandbox).id;
			const content = pipelineSnapshots.get(versionId) as
				| { snapshot?: unknown; display?: unknown }
				| undefined;
			const branch = repository.branch || "master";
			const { commitToBranch, filesAt } = await import("../lib/code-repo");
			const files = filesAt(repository.repositoryRid, branch);
			const fileName = `${p.name.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-|-$/g, "") || "pipeline"}.json`;
			files.set(
				`src/main/resources/pipelines/${fileName}`,
				`${JSON.stringify(
					{
						pipelineRid: p.rid,
						name: p.name,
						sandboxId: sandbox.id,
						versionId,
						snapshot: content?.snapshot ?? {},
					},
					null,
					2,
				)}\n`,
			);
			await commitToBranch(
				repository.repositoryRid,
				branch,
				`Export pipeline ${p.name}`,
				files,
			);
			const result = {
				type: "success",
				success: {
					type: "authoring",
					authoring: { repositoryRid: repository.repositoryRid, branch },
				},
			};
			await (await import("../db")).kvSet(
				"eddie-pipeline-exports",
				p.rid,
				result,
			);
			return json(result);
		}
		if (
			method === "PUT" &&
			seg[0] === "marketplace" &&
			/^check-publishable-to(-edge)?-marketplace$/.test(seg[1] ?? "")
		)
			return json({ type: "publishable", publishable: {} });
		if (rest === "/external-transforms/all") return json({ models: [] });
		if (
			seg[0] === "pipelines-v2" &&
			seg[1] === "markings" &&
			seg[3] === "markings-propagation"
		)
			return json({ markings: {}, inputsForTargets: {} });
		if (
			rest === "/instantiated-transforms/check" ||
			rest === "/instantiated-transforms/check-v2" ||
			rest === "/instantiated-transforms/check-buildable-compacted" ||
			rest === "/instantiated-transforms/check-buildable-v2" ||
			rest === "/instantiated-transforms/check-buildable-v3"
		)
			return json(checkBuildable((await body()) as CheckRequest));
		if (
			rest === "/instantiated-transforms/check-testable-compacted" ||
			rest === "/instantiated-transforms/check-testable"
		)
			return json(checkTestable((await body()) as TestableRequest));
		if (rest === "/instantiated-transforms/expand-transform" && method === "POST")
			return instantiatedTransformExpansion.handle(ctx);
		if (rest === "/instantiated-transforms/expression-output-type" && method === "POST")
			return json(expressionOutputType(await body()));
		if (rest === "/instantiated-transforms/expression-output-type-batch" && method === "POST") {
			const request = await body();
			return json({ results: Object.fromEntries(Object.entries(request.requests ?? {}).map(([id, item]) => [id, expressionOutputType(item)])) });
		}
		if (rest === "/instantiated-transforms/columns-matching-metadata-expression" && method === "POST")
			return json(matchingMetadataColumns(await body()));
		if (rest === "/external-transforms/installed-functions-for-snapshot")
			return json({ models: [] });
		if (seg[0] === "work-state" && (seg.length === 3 || (seg.length === 4 && seg[3] === "v2"))) {
			if (seg.length === 4 && method !== "GET") return undefined;
			const key = `${seg[1]}/${seg[2]}`;
			if (!seg[1].startsWith("ri."))
				return invalidArgument(undefined, { pipelineRid: seg[1] });
			if (method === "DELETE") {
				pipelineWorkStates.delete(key);
				await savePipelineWorkStates();
				return json(null);
			}
			if (method === "POST") {
				const req = (await body()) as { workState?: unknown; previousStateVersion?: string } | null;
				if (!req || !Object.hasOwn(req, "workState")) return invalidArgument();
				if (req.previousStateVersion && pipelineWorkStates.get(key)?.stateVersion !== req.previousStateVersion)
					return json({ errorName: "PipelineBuilder:WorkStateVersionConflict", parameters: {} }, 409);
				const saved = {
					workState: req.workState,
					stateVersion: uuid(),
					savedAt: now(),
				};
				pipelineWorkStates.set(key, saved);
				await savePipelineWorkStates();
				return json(saved);
			}
			if (method === "GET") return json(pipelineWorkStates.get(key) ?? null);
			return undefined;
		}
		if (seg[0] === "pipeline-backend-feature-flags") return json([]);
		if (rest === "/transformations/available-logical-types")
			return json({ logicalTypes: [] });
		if (rest === "/transformations/logical-types")
			return json({ definitions: [] });
		if (
			rest.startsWith("/external-transforms/") &&
			rest.endsWith("/is-udf-enabled-v2")
		)
			return json({
				enablementStatus: "ALL_UDFS_DISABLED",
				canUdfsRunInContainers: false,
			});
		if (
			seg[0] === "pipelines-v2" &&
			seg[1] === "markings" &&
			seg[3] === "settings"
		)
			return json({});
		if (rest === "/pipeline-builder-settings") {
			const settings = userSettingsFor(currentUser().id);
			if (method === "PUT") Object.assign(settings, await body());
			return json(settings);
		}
		if (seg[0] === "natural-language-converter" && seg.length === 2) {
			const input = (await body()) ?? {};
			const converted = await naturalLanguageGeneration(seg[1], method, input);
			if (converted !== undefined) return json(converted);
			const local = await naturalLanguage(seg[1], input);
			if (local !== undefined) return json(local);
		}
		if (rest === "/natural-language-converter/predict-next-transform")
			return json({ predictions: [] });
		if (rest === "/transformations/all" && method === "GET")
			return json({
				backendInformation: {
					Spark: {
						supportedReadModes: [],
						supportedTransforms: [],
						supportedExpressions: [],
						supportedWindows: [],
						supportedExpectations: [],
						supportedColumnMetadataExpressions: [],
						supportedTriggers: [],
						supportedModels: [],
						supportedLogicalTypesV2: [],
						supportedDatasetWriteModes: [],
						supportedObjectTargetWriteModes: [],
						mediaSetWriteModes: {},
						supportedTargets: [],
						supportedDatasetWriteFormats: [],
						supportedExports: [],
						supportsUnitTests: [],
						supportedSamplingStrategies: [],
						supportedPersistStrategies: [],
						supportsFallbackBranches: true,
						supportsExternalTransforms: false,
					},
				},
				allTransformDefinitions: [
					...logicTransforms,
					...datasetTransformDefinitions,
				],
				allExpressionDefinitions: [],
				allWindowDefinitions: [],
				allExpectationDefinitions: [],
				allColumnMetadataExpressionDefinitions: [],
				allTriggerDefinitions: [],
				allModelDefinitions: [],
				allLogicalTypeDefinitions: [],
				transformsNotAllowedInGroups: [],
				deprecations: [],
			});

		if (seg[0] === "logic-work-state" && seg[1] && seg[2]) {
			const key = `${seg[1]}:${seg[2]}`;
			if (method === "GET") return json(workStates.get(key) ?? null);
			if (method === "DELETE") {
				workStates.delete(key);
				await saveLogicState();
				return json(null);
			}
			if (method === "POST" || method === "PUT") {
				const request = await body();
				const state = {
					stateVersion: uuid(),
					logicWorkState: request.logicWorkState,
				};
				workStates.set(key, state);
				await saveLogicState();
				return json({ stateVersion: state.stateVersion });
			}
		}

		if (rest === "/logic/transformations/all" && method === "GET")
			return json(await logicTransformInformation());
		if (rest === "/logic/transformations/all/v2" && method === "POST")
			return json(await logicTransformInformation());
		if ((rest === "/logic/transformations/builtInModelInformation" && method === "GET") ||
			(rest === "/logic/transformations/builtInModelInformation/v2" && method === "POST")) {
			await loadProviders();
			return json({ models: logicModelDefinitions() });
		}
		if (rest === "/logic/transformations/external-transforms" && method === "POST") {
			const request = (await body()) as { externalTransformIdentifiers?: { transformId?: string; version?: string }[] };
			return json({
				loadedExternalTransforms: (request.externalTransformIdentifiers ?? []).map((identifier) => {
					const id = identifier.transformId ?? (identifier as { function?: { functionRid?: string }; action?: { actionTypeRid?: string } }).function?.functionRid ?? (identifier as { action?: { actionTypeRid?: string } }).action?.actionTypeRid;
					const fn = id ? publishedFunction(id) : undefined;
					const transform = logicTransforms.find((candidate) => candidate.id === id) ?? (fn ? { id: fn.rid, displayName: fn.displayName, version: { major: 1 }, arguments: {}, outputs: {}, source: { type: "external", external: {} } } : undefined);
					return {
						identifier: { transformId: id, ...identifier },
						result: transform
							? { type: "transformResult", transformResult: { transform } }
							: { type: "errorDetails", errorDetails: { errors: [genericError(`Transform ${id ?? "unknown"} is not registered`)] } },
					};
				}),
			});
		}
		if (rest === "/logic/checks/check" && method === "POST") {
			const request = (await body()) as { function: LogicFunction };
			try {
				const validated = checkPipeline({ pipeline: request.function.implementation });
				if (validated.result.type === "error") return json({ result: validated.result });
				const inputs = Object.fromEntries(
					Object.keys(request.function?.definition?.arguments ?? {}).map(
						(id) => [id, { type: "string", string: { value: "" } }],
					),
				);
				const result = await executeLogic(request.function, inputs);
				if (result.type === "notExecutable") {
					return json({
						result: {
							type: "error",
							error: result.notExecutable.checkError,
						},
					});
				}
				return json({
					result: {
						type: "success",
						success: {
							transforms: Object.fromEntries(
								(request.function.implementation.transforms ?? []).map(
									(transform) => [
										transform.id,
										{
											contracts: {
												output: {
													structural: {
														type: "literal",
														literal: {
															type: {
																types: [
																	{
																		physicalType: {
																			type: "string",
																			string: {},
																		},
																	},
																],
															},
														},
													},
												},
											},
											children: {},
											lambdaParameterResults: {},
											callableParameterResults: {},
											warnings: [],
										},
									],
								),
							),
							targets: {},
							globalWarnings: [],
						},
					},
				});
			} catch (error) {
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "Logic:InvalidFunction",
						parameters: {
							message:
								error instanceof Error ? error.message : "Invalid function",
						},
					},
					{ status: 400 },
				);
			}
		}

		if (rest === "/logic/checks/check-publishable" && method === "POST") {
			const request = (await body()) as { functions?: LogicFunction[] };
			return json({
				resultsByFunction: Object.fromEntries(
					(request.functions ?? []).flatMap((fn) => {
						if (!fn.definition?.id) return [];
						const implementation = fn.implementation ?? { transforms: [], outputs: { type: "none" } };
						const checked = checkPipeline({ pipeline: implementation }).result;
						const output = implementation.outputs?.single;
						const outputErrors = output && !implementation.transforms.some((transform) => transform.id === output.instantiatedTransformId)
							? [genericError("Output transform does not exist")]
							: [];
						return [[fn.definition.id, checked.type === "success" && outputErrors.length === 0
							? { type: "publishable", publishable: {} }
							: { type: "notPublishable", notPublishable: { checkResult: checked, ontologyBindingErrors: [], argumentErrors: [], outputErrors, configErrors: [] } }]];
					}),
				),
			});
		}

		if (method === "POST" && rest === "/logic/diff/compute-for-snapshots") {
			const request = (await body()) ?? {};
			return json({ diff: computeLogicDiff(request.leftSnapshots, request.rightSnapshots) });
		}
		if (method === "POST" && rest === "/logic/diff/compute") {
			const request = (await body()) ?? {};
			const logic = logics.get(request.logicRid);
			const left = logic?.versions.find((version) => version.id === request.leftVersionId);
			const right = logic?.versions.find((version) => version.id === request.rightVersionId);
			if ((request.leftVersionId && !left) || (request.rightVersionId && !right))
				return conjureErrorResponse("NOT_FOUND", "Logic:VersionNotFound");
			return json({ diff: computeLogicDiff(left && logicContent(left), right && logicContent(right)) });
		}

		if (seg[0] === "logic" && seg[1] === "proposal" && seg[2]) {
			for (const candidate of logics.values()) {
				const found = candidate.proposals?.find(
					(item) => item.proposalRid === seg[2] || item.id === seg[2],
				);
				if (found) return json({ ...found, logicRid: candidate.rid });
			}
			return conjureErrorResponse("NOT_FOUND");
		}
		if (seg[0] === "logic" && seg[1] === "proposals" && seg[2] === "getMany") {
			const req = (await body()) as { proposalIds?: string[] } | string[];
			const ids = Array.isArray(req) ? req : (req.proposalIds ?? []);
			return json({
				proposals: [...logics.values()].flatMap((logic) =>
					(logic.proposals ?? []).filter(
						(item) => ids.includes(item.id) || ids.includes(item.proposalRid),
					),
				),
			});
		}

		if (seg[0] === "logic") {
			if (seg[1] === "create" && method === "POST") {
				const req = (await body()) as { name?: string; parentFolder?: string };
				const logic = make(
					`ri.eddie.main.logic.${uuid()}`,
					req?.name ?? "Untitled logic",
					req?.parentFolder ?? null,
				);
				logics.set(logic.rid, logic);
				await saveLogicState();
				resources.push({
					rid: logic.rid,
					name: logic.name,
					type: "logic",
					parent: logic.parentFolder,
					createdAt: logic.createdAt,
					updatedAt: logic.createdAt,
					createdBy: logic.createdBy,
				});
				scheduleFlush();
				return json({
					logic: logicMeta(logic),
					initialSandbox: logicSandbox(logic, logic.sandboxes[0]),
					initialVersion: latest(logic),
				});
			}
			if (seg[1] === "get" && seg[2] === "by-rids") {
				const req = (await body()) as
					| { rids?: string[]; logicRids?: string[] }
					| string[];
				const rids = Array.isArray(req)
					? req
					: (req?.rids ?? req?.logicRids ?? []);
				return json({
					logics: Object.fromEntries(
						rids.flatMap((rid) => {
							const logic = logics.get(rid);
							return logic ? [[rid, logicMeta(logic)]] : [];
						}),
					),
				});
			}
			if (seg[1] === "publish" && seg[2] && method === "POST") {
				const logic = logicFor(seg[2]);
				const request = (await body()) as {
					currentVersionId?: string;
					versionToPublish?: string;
					apiNameMappings?: Record<string, string>;
				};
				const version = request?.currentVersionId
					? logic.versions.find((x) => x.id === request.currentVersionId)
					: headOf(logic, sandboxOf(logic, seg[3]));
				if (!version) return conjureErrorResponse("NOT_FOUND", "Logic:VersionNotFound");
				const fn = (
					logicContent(version).logic as {
						functions: {
							definition: {
								id: string;
								displayName?: string;
								ontologyBinding?: { apiName?: string };
								arguments?: Record<string, unknown>;
							};
						}[];
					}
				).functions[0];
				if (!fn)
					return json(
						{
							errorCode: "INVALID_ARGUMENT",
							errorName: "Logic:NoFunctionToPublish",
							parameters: {},
						},
						{ status: 400 },
					);
				const published = publishLogicFunction({
					logicRid: logic.rid,
					logicFunctionId: fn.definition.id,
					logicVersion: version.id,
					displayName: fn.definition.displayName ?? logic.name,
					apiName:
						request?.apiNameMappings?.[fn.definition.id] ??
						fn.definition.ontologyBinding?.apiName,
					versionToPublish: request?.versionToPublish,
					inputs: Object.values(
						(fn.definition.arguments ?? {}) as Record<
							string,
							{ apiName?: string; isOptional?: boolean }
						>,
					).map((argument) => ({
						name: argument.apiName ?? "",
						required: !argument.isOptional,
					})),
				});
				if ("error" in published)
					return json(
						{
							errorCode: "CONFLICT",
							errorName: "Logic:PublishRejected",
							parameters: { reason: published.error },
						},
						{ status: 409 },
					);
				return json({
					type: "success",
					success: { publishedFunctions: [published] },
				});
			}
			const logic = seg[1] ? logicFor(seg[1]) : undefined;
			if (!logic) return undefined;
			const ensureBranchSandbox = async (id?: string) => {
				if (!id?.startsWith("ri.global-branch.")) return;
				if (logic.sandboxes.some((sandbox) => sandbox.id === id)) return;
				const branch = await getGlobalBranch(id);
				if (!branch) return;
				logic.sandboxes.push({
					id,
					name: branch.name,
					globalBranchRid: id,
					archived: false,
					createdAt: now(),
					createdBy: me.id,
					head: headOf(logic).id,
				});
				await saveLogicState();
			};
			if (seg[2] === "sandboxes") await ensureBranchSandbox(seg[3]);
			if (seg[2] === "versions" && seg[3] === "lowest-common-ancestor") {
				const req = (await body()) as {
					versionIds?: string[];
					left?: string;
					right?: string;
				};
				const ancestry = (id?: string) => {
					const ids: string[] = [];
					for (
						let v = logic.versions.find((x) => x.id === id);
						v && ids.length <= logic.versions.length;
						v = logic.versions.find((x) => x.id === v?.parentId)
					)
						ids.push(v.id);
					return ids;
				};
				const [first, ...others] = (req.versionIds ?? [req.left, req.right]).map(ancestry);
				const common = first?.find((id) => others.every((ids) => ids.includes(id)));
				if (!common) return conjureErrorResponse("NOT_FOUND", "Logic:VersionNotFound");
				return json({ commonAncestor: common, versionId: common });
			}
			if (seg[2] === "versions" && seg[3] && seg[4] === "history") {
				const limit =
					Number(new URL(ctx.req.url).searchParams.get("limit")) || 20;
				const history: Version[] = [];
				let cursor = logic.versions.find((x) => x.id === seg[3]);
				while (cursor && history.length < limit) {
					history.push(cursor);
					const parentId: string | null = cursor.parentId;
					cursor = logic.versions.find((x) => x.id === parentId);
				}
				return json({ versions: history });
			}
			if (seg[2] === "versions" && seg[3] && !seg[4]) {
				const v = logic.versions.find((x) => x.id === seg[3]);
				if (!v) return conjureErrorResponse("NOT_FOUND", "Logic:VersionNotFound");
				return json(logicContent(v));
			}
			if (
				seg[2] === "version" &&
				seg[3] &&
				seg[4] === "logicFunction" &&
				seg[5] &&
				seg[6] === "getResources"
			) {
				const version = logic.versions.find((item) => item.id === seg[3]);
				if (!version) return conjureErrorResponse("NOT_FOUND", "Logic:VersionNotFound");
				const content = logicFunctionsIn(version).find((fn) => fn.definition?.id === seg[5]);
				return json(await logicFunctionResources(content ?? {}, url.searchParams.get("directDependenciesOnly") === "true", logicFunctionBehind));
			}
			if (
				seg[2] === "version" &&
				seg[3] &&
				seg[4] === "logicFunction" &&
				seg[5] &&
				method === "GET"
			) {
				const v = logic.versions.find((x) => x.id === seg[3]);
				if (!v) return conjureErrorResponse("NOT_FOUND");
				const found = (
					logicContent(v).logic.functions as {
						definition: { id: string };
					}[]
				).find((fn) => fn.definition.id === seg[5]);
				if (!found) return conjureErrorResponse("NOT_FOUND");
				return json({ logicFunction: found });
			}
			if (seg[2] === "settings") {
				if (method === "POST") {
					logic.settings = ((await body()) as { settings?: Record<string, unknown> })
						.settings ?? {};
					await saveLogicState();
				}
				return json({ settings: logic.settings ?? {} });
			}
			if (seg[2] === "sandboxes" && seg[3] === "get" && seg[4] === "all")
				return json({
					sandboxes: logic.sandboxes.map((sandbox) => logicSandbox(logic, sandbox)),
				});
			if (seg[2] === "sandboxes" && seg[4] === "latest") {
				const sandbox = sandboxOf(logic, seg[3]);
				const head = headOf(logic, sandbox);
				return json({
					...logicContent(head),
					sandbox: logicSandbox(logic, sandbox),
				});
			}
			if (
				seg[2] === "sandboxes" &&
				method === "POST" &&
				(seg[3] === "create" || seg[3] === "create-v2")
			) {
				const req = (await body()) as {
					name?: string;
					fromVersion?: string;
					fromSandbox?: string;
					branchingConfig?: {
						globalBranchRid?: string;
						existingGlobalBranch?: { globalBranchRid?: string };
					};
				};
				const source = req?.fromSandbox
					? logic.sandboxes.find((item) => item.id === req.fromSandbox)
					: logic.sandboxes[0];
				if (!source) return conjureErrorResponse("NOT_FOUND", "Logic:SandboxNotFound");
				const base = req?.fromVersion
					? logic.versions.find((item) => item.id === req.fromVersion)
					: headOf(logic, source);
				if (!base) return conjureErrorResponse("NOT_FOUND", "Logic:VersionNotFound");
				const sandbox: Sandbox = {
					id: uuid(),
					name: req?.name ?? "sandbox",
					globalBranchRid:
						req?.branchingConfig?.existingGlobalBranch?.globalBranchRid ??
						req?.branchingConfig?.globalBranchRid ??
						null,
					archived: false,
					createdAt: now(),
					createdBy: me.id,
					head: base.id,
					fromSandbox: { id: source.id, version: base.id },
				};
				logic.sandboxes.push(sandbox);
				await saveLogicState();
				return json({
					...logicContent(base),
					sandbox: logicSandbox(logic, sandbox),
				});
			}
			if (seg[2] === "sandboxes" && seg[4] === "push") {
				const sandbox = logic.sandboxes.find((item) => item.id === seg[3]);
				if (!sandbox) return conjureErrorResponse("NOT_FOUND", "Logic:SandboxNotFound");
				const request = await body();
				if (request.currentVersionId && request.currentVersionId !== headOf(logic, sandbox).id)
					return rebaseError(409, "LogicBuilder:LogicWorkStateVersionConflict", { sandboxId: sandbox.id });
				const version: Version = {
					id: uuid(),
					parentId: headOf(logic, sandbox).id,
					sandboxId: sandbox.id,
					message: request.message ?? "",
					attribution: attribution(),
				};
				snapshots.set(version.id, {
					logic: request.snapshot ?? logicContent(headOf(logic, sandbox)).logic,
					display: request.display ?? logicContent(headOf(logic, sandbox)).display,
					tests: request.tests ?? logicContent(headOf(logic, sandbox)).tests,
					configuration: request.config ?? {},
				});
				logic.versions.push(version);
				sandbox.head = version.id;
				await saveLogicState();
				return json({ newVersionId: version.id, details: version });
			}
			if (seg[2] === "sandboxes" && seg[4] === "rebase" && method === "POST") {
				const sandbox = logic.sandboxes.find((item) => item.id === seg[3]);
				if (!sandbox) return conjureErrorResponse("NOT_FOUND", "Logic:SandboxNotFound");
				const req = (await body()) as {
					currentVersionId?: string;
					versionIdToRebaseOn?: string;
					rebaseResult?: Record<string, unknown>;
					message?: string;
				};
				const target = req.versionIdToRebaseOn ?? headOf(logic).id;
				const base = logic.versions.find((version) => version.id === target);
				if (!base) return conjureErrorResponse("NOT_FOUND", "Logic:VersionNotFound");
				const head = headOf(logic, sandbox);
				if (req.currentVersionId && req.currentVersionId !== head.id)
					return rebaseError(409, "LogicBuilder:LogicWorkStateVersionConflict", { sandboxId: sandbox.id });
				const merged = req.rebaseResult ? undefined : mergeVersions(logic, logicContent, base, head);
				if (merged?.conflicts.length)
					return rebaseError(409, "Default:Conflict", { conflicts: merged.conflicts });
				const { config, ...resolved } = req.rebaseResult ?? {};
				const version: Version = {
					id: uuid(),
					parentId: target,
					sandboxId: sandbox.id,
					message: req.message ?? "Rebase",
					attribution: attribution(),
				};
				snapshots.set(version.id, {
					...(merged?.value ?? logicContent(head)),
					...resolved,
					...(config ? { configuration: config } : {}),
					version,
				});
				logic.versions.push(version);
				sandbox.head = version.id;
				await saveLogicState();
				return json({ newVersion: version });
			}
			if (seg[2] === "sandboxes" && seg[3] === "merge") {
				const req = (await body()) as {
					sourceSandbox?: string;
					sourceVersionId?: string;
					targetSandbox?: string;
					targetVersionId?: string;
					message?: string;
				};
				await ensureBranchSandbox(req.sourceSandbox);
				await ensureBranchSandbox(req.targetSandbox);
				const source = logic.sandboxes.find((item) => item.id === req.sourceSandbox);
				const target = logic.sandboxes.find((item) => item.id === req.targetSandbox);
				if (!source || !target) return conjureErrorResponse("NOT_FOUND", "Logic:SandboxNotFound");
				const sourceVersion = req.sourceVersionId
					? logic.versions.find((item) => item.id === req.sourceVersionId)
					: headOf(logic, source);
				if (!sourceVersion) return conjureErrorResponse("NOT_FOUND", "Logic:VersionNotFound");
				if (seg[4] === "checkConflicts")
					return json(
						ancestryOf(logic, sourceVersion.id).includes(headOf(logic, target).id)
							? { type: "noConflicts", noConflicts: {} }
							: { type: "conflicts", conflicts: {} },
					);
				if (req.targetVersionId && req.targetVersionId !== headOf(logic, target).id)
					return rebaseError(409, "LogicBuilder:LogicWorkStateVersionConflict", { sandboxId: target.id });
				const version: Version = {
					id: uuid(),
					parentId: headOf(logic, target).id,
					sandboxId: target.id,
					message: req.message ?? "Merge",
					attribution: attribution(),
				};
				snapshots.set(version.id, { ...logicContent(sourceVersion), version });
				logic.versions.push(version);
				target.head = version.id;
				await saveLogicState();
				return json({ mergedSandbox: target.id, newVersion: version, newVersionId: version.id });
			}
			if (seg[2] === "sandboxes" && seg[3] === "archive") {
				const req = (await body()) as { sandboxesToArchive?: string[] };
				for (const id of req.sandboxesToArchive ?? []) {
					const sandbox = logic.sandboxes.find((item) => item.id === id);
					if (sandbox && sandbox !== logic.sandboxes[0]) sandbox.archived = true;
				}
				await saveLogicState();
				return json({});
			}
			if (seg[2] === "sandboxes" && (seg[4] === "replaceResources" || seg[4] === "validateModelSwap")) {
				const sandbox = logic.sandboxes.find((item) => item.id === seg[3]);
				if (!sandbox) return conjureErrorResponse("NOT_FOUND", "Logic:SandboxNotFound");
				const request = ((await body()) ?? {}) as {
					currentVersionId?: string;
					logicFunctionId?: string;
					modelRid?: string;
					replacements?: Record<string, unknown>;
				};
				const head = headOf(logic, sandbox);
				const inScope = (fn: LogicFunctionContent) => !request.logicFunctionId || fn.definition?.id === request.logicFunctionId;
				const functions = logicFunctionsIn(head);
				if (request.logicFunctionId && !functions.some(inScope)) return conjureErrorResponse("NOT_FOUND", "Logic:FunctionNotFound");
				if (seg[4] === "validateModelSwap") {
					const { modelRid } = request;
					const usesModel = functions.filter(inScope).some((fn) => referencedRids(fn).some(isModelRid));
					const errors = [
						...(modelRid && !findModelByRid(modelRid) ? [{ type: "modelNotFound", modelNotFound: { modelRid } }] : []),
						...(modelRid && !usesModel ? [{ type: "noModelToReplace", noModelToReplace: {} }] : []),
					];
					return json({ result: errors.length ? { type: "invalid", invalid: {} } : { type: "valid", valid: {} }, errors });
				}
				const replacements = new Map(Object.entries(request.replacements ?? {}).map(([from, to]) => [from, String(to)]));
				const present = new Set(functions.filter(inScope).flatMap(referencedRids));
				const replaced = [...replacements].filter(([from, to]) => present.has(from) && from !== to).map(([, to]) => to);
				if (!replaced.length) return json({ resources: [] });
				await requireWrite(logic.rid);
				for (const rid of replaced) await assertAccess(rid, READ);
				if (replaced.some((rid) => isModelRid(rid) && !findModelByRid(rid))) return invalidArgument("Logic:ModelNotFound");
				if ((request.currentVersionId ?? head.id) !== headOf(logic, sandbox).id)
					return rebaseError(409, "LogicBuilder:LogicWorkStateVersionConflict", { sandboxId: sandbox.id });
				const version: Version = {
					id: uuid(),
					parentId: head.id,
					sandboxId: sandbox.id,
					message: "Replace resources",
					attribution: attribution(),
				};
				const content = logicContent(head);
				snapshots.set(version.id, {
					...content,
					logic: { ...content.logic, functions: functions.map((fn) => (inScope(fn) ? replaceRids(fn, replacements) : fn)) },
					version,
				});
				logic.versions.push(version);
				sandbox.head = version.id;
				await saveLogicState();
				return json({ resources: replaced, newVersionId: version.id });
			}
			if (seg[2] === "proposals") {
				const list = logic.proposals ?? [];
				const save = async () => {
					logic.proposals = list;
					await saveLogicState();
				};
				if (seg[3] === "by-created-at" && method === "POST") {
					const req = (await body()) as { pageToken?: string; statusKind?: string; sourceSandboxIds?: string[] };
					const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit")) || 20));
					const filtered = list.filter((item) =>
						(!req.statusKind || item.status.type.toLowerCase() === req.statusKind.toLowerCase()) &&
						(!req.sourceSandboxIds?.length || req.sourceSandboxIds.includes(item.details.sourceSandbox)),
					).sort((a, b) => b.attribution.time.localeCompare(a.attribution.time));
					const offset = Math.max(0, Number(req.pageToken) || 0);
					const next = offset + limit < filtered.length ? String(offset + limit) : null;
					return json({ proposals: filtered.slice(offset, offset + limit), pageToken: next, nextPageToken: next });
				}
				if (seg[3] === "get-proposal-for-global-branch" && method === "PUT") {
					const req = (await body()) as { globalBranchRid?: string };
					const sandbox = logic.sandboxes.find((item) => item.globalBranchRid === req.globalBranchRid);
					const match = sandbox && list.find((item) => item.status.type === "open" && item.details.sourceSandbox === sandbox.id);
					return json({ proposalRid: match?.proposalRid ?? null });
				}
				if (seg[3] === "create") {
					const req = (await body()) as { proposalDetails?: Proposal["details"] };
					const id = uuid();
					const proposal: Proposal = {
						id,
						proposalRid: `ri.eddie.main.logic-proposal.${id}`,
						version: uuid(),
						details: req.proposalDetails ?? {
							name: "Logic proposal",
							description: "",
							sourceSandbox: logic.sandboxes[0].id,
							targetSandbox: logic.sandboxes[0].id,
						},
						status: { type: "open", open: {} },
						attribution: { user: me.id, time: now() },
					};
					list.push(proposal);
					await save();
					return json({ proposal });
				}
				const proposal = list.find(
					(item) => item.id === seg[3] || item.proposalRid === seg[3],
				);
				if (!proposal) return conjureErrorResponse("NOT_FOUND");
				if (seg[4] === "events" && method === "PUT") {
					const req = (await body()) as { pageToken?: string };
					const offset = Math.max(0, Number(req.pageToken) || 0);
					const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit")) || 20));
					const events = proposal.events ?? [];
					return json({ events: events.slice(offset, offset + limit), nextPageToken: offset + limit < events.length ? String(offset + limit) : null });
				}
				if (seg[4] === "check-status") return json({ checks: proposalChecks() });
				if (seg[4] === "review" && method === "POST") {
					const req = (await body()) as Record<string, unknown>;
					if (req.oldVersion && req.oldVersion !== proposal.version) return conjureErrorResponse("CONFLICT");
					proposal.review = req;
					proposal.events ??= [];
					proposal.events.push({ type: "review", time: now(), user: me.id, review: req });
					proposal.version = uuid();
					await save();
					return json({ proposal });
				}
				if (seg[4] === "reset-to-prior-version" && method === "POST") {
					const req = (await body()) as { name?: string; description?: string };
					const source = logic.sandboxes.find((item) => item.id === proposal.details.sourceSandbox);
					if (!source) return conjureErrorResponse("NOT_FOUND");
					const head = headOf(logic, source);
					const prior = logic.versions.find((item) => item.id === head.parentId) ?? head;
					const sandbox: Sandbox = { ...source, id: uuid(), name: req.name ?? "Revert", head: prior.id, globalBranchRid: null, createdAt: now(), archived: false };
					logic.sandboxes.push(sandbox);
					const id = uuid();
					const reset: Proposal = {
						...proposal, id, proposalRid: `ri.eddie.main.logic-proposal.${id}`, version: uuid(),
						details: { ...proposal.details, sourceSandbox: sandbox.id, name: req.name ?? proposal.details.name, description: req.description ?? proposal.details.description },
						status: { type: "open", open: {} }, attribution: { user: me.id, time: now() },
						events: [{ type: "reset", time: now(), user: me.id, priorProposalRid: proposal.proposalRid }],
					};
					list.push(reset);
					await save();
					return json({ proposal: reset });
				}
				if (seg[4] === "close" && method === "POST") {
					const req = (await body()) as { oldVersion?: string };
					if (req.oldVersion && req.oldVersion !== proposal.version) return conjureErrorResponse("CONFLICT");
					proposal.status = { type: "closed", closed: { time: now() } };
					proposal.version = uuid();
					proposal.events ??= [];
					proposal.events.push({ type: "close", time: now(), user: me.id });
					await save();
					return json({ proposal });
				}
				if (!seg[4] && method === "POST") {
					const req = (await body()) as {
						update?: { newName?: string; newDescription?: string };
					};
					if (req.update?.newName !== undefined)
						proposal.details.name = req.update.newName;
					if (req.update?.newDescription !== undefined)
						proposal.details.description = req.update.newDescription;
					proposal.version = uuid();
					await save();
				}
				return json({ proposal });
			}
			return undefined;
		}

		if (
			seg[0] === "pipelines-v2" &&
			seg[1] === "proposal" &&
			seg[2] &&
			method === "GET"
		) {
			for (const candidate of pipelines.values()) {
				const found = candidate.proposals?.find(
					(item) => item.proposalRid === seg[2] || item.id === seg[2],
				);
				if (found) return json({ ...found, pipelineRid: candidate.rid });
			}
			return json(
				{
					errorCode: "NOT_FOUND",
					errorName: "Eddie:ProposalNotFound",
					parameters: {},
				},
				404,
			);
		}

		if (seg[1] === "approval-policy" && seg[0] && seg[0] !== "pipelines-v2") {
			const pipeline = pipelineFor(seg[0]);
			const policyRidAndVersion = () =>
				pipeline.approvalPolicyRidAndVersion ?? {
					policyRid: `ri.eddie.main.approval-policy.${seg[0]}`,
					version: 1,
				};
			if (seg[2] === "test-policy-migration" && method === "POST") {
				const req = (await body()) as {
					policy?: Record<string, unknown>;
					policyRidAndVersion?: { policyRid?: string; version?: number };
				};
				if (req.policy !== undefined && (!req.policy || typeof req.policy !== "object"))
					return invalidArgument("Invalid approval policy");
				const targetPolicy = req.policy ?? pipeline.approvalPolicy ?? noApprovalPolicy;
				const currentVersion = policyRidAndVersion();
				const stale = Boolean(
					req.policyRidAndVersion &&
						(req.policyRidAndVersion.policyRid !== currentVersion.policyRid ||
							req.policyRidAndVersion.version !== currentVersion.version),
				);
				const openProposals = (pipeline.proposals ?? []).filter(
					(proposal) => proposal.status.type === "open",
				);
				return json({
					type: stale ? "invalid" : "valid",
					valid: stale ? undefined : {},
					invalid: stale ? { reason: "STALE_POLICY_VERSION" } : undefined,
					policy: targetPolicy,
					policyRidAndVersion: currentVersion,
					requiresApproval: targetPolicy.type !== "none",
					affectedOpenProposals: openProposals.map((proposal) => proposal.id),
				});
			}
			if (seg[2]) return undefined;
			if (method === "POST") {
				const req = (await body()) as {
					policy?: Record<string, unknown>;
					policyRidAndVersion?: { policyRid?: string; version?: number };
				};
				if (req.policy !== undefined && (!req.policy || typeof req.policy !== "object"))
					return invalidArgument("Invalid approval policy");
				const currentVersion = policyRidAndVersion();
				if (
					req.policyRidAndVersion &&
					pipeline.approvalPolicyRidAndVersion &&
					(req.policyRidAndVersion.policyRid !== currentVersion.policyRid ||
						req.policyRidAndVersion.version !== currentVersion.version)
				)
					return conjureErrorResponse("CONFLICT", "Default:Conflict", {
						pipelineRid: pipeline.rid,
					});
				pipeline.approvalPolicy = req.policy ?? noApprovalPolicy;
				pipeline.approvalPolicyRidAndVersion = {
					policyRid: currentVersion.policyRid,
					version: (pipeline.approvalPolicyRidAndVersion?.version ?? 0) + 1,
				};
				await savePipelineState();
				return json({
					policy: pipeline.approvalPolicy,
					policyRidAndVersion: pipeline.approvalPolicyRidAndVersion,
					currentUserCanSetApprovalPolicy: true,
				});
			}
			return json({
				policy: pipeline.approvalPolicy ?? noApprovalPolicy,
				...(pipeline.approvalPolicyRidAndVersion
					? { policyRidAndVersion: pipeline.approvalPolicyRidAndVersion }
					: {}),
				currentUserCanSetApprovalPolicy: true,
			});
		}

		if (seg[0] !== "pipelines-v2") return undefined;

		if (
			method === "POST" &&
			(seg[1] === "create" || seg[1] === "create-with-initial-display")
		) {
			const payload = (await body()) as {
				name?: string;
				parentFolder?: string;
				createRequest?: { name?: string; parentFolder?: string };
				initialDisplay?: {
					message?: string;
					initialDisplay?: Record<string, unknown>;
					initialBackendSettings?: Record<string, unknown>;
				};
			};
			const req = payload.createRequest ?? payload;
			const pipeline = make(
				`ri.eddie.main.pipeline.${uuid()}`,
				req?.name ?? "Untitled pipeline",
				req?.parentFolder ?? null,
			);
			pipelines.set(pipeline.rid, pipeline);
			const initial = payload.initialDisplay;
			if (initial?.initialDisplay || initial?.initialBackendSettings) {
				const version = headOf(pipeline);
				if (initial.message) version.message = initial.message;
				const content = pipelineContent(version);
				pipelineSnapshots.set(version.id, {
					...content,
					display: { ...content.display, ...initial.initialDisplay },
					snapshot: {
						...content.snapshot,
						...(initial.initialBackendSettings
							? { backendSettings: initial.initialBackendSettings }
							: {}),
					},
				});
			}
			savePipelineState();
			resources.push({
				rid: pipeline.rid,
				name: pipeline.name,
				type: "eddie-pipeline",
				parent: pipeline.parentFolder,
				createdAt: pipeline.createdAt,
				createdBy: pipeline.createdBy,
				updatedAt: pipeline.createdAt,
			});
			scheduleFlush();
			return json({
				pipeline: pipelineMeta(pipeline),
				initialSandbox: sandboxDetails(pipeline, pipeline.sandboxes[0]),
				initialVersion: latest(pipeline),
			});
		}
		if (seg[1] === "get" && seg[2] === "by-created-at")
			return json({
				pipelines: [...pipelines.values()].map(pipelineMeta),
				nextPageToken: null,
			});
		if (seg[1] === "get" && seg[2] === "by-rids") {
			const req = (await body()) as
				| { rids?: string[]; pipelineRids?: string[] }
				| string[];
			const rids = Array.isArray(req)
				? req
				: (req?.rids ?? req?.pipelineRids ?? []);
			return json({
				pipelines: Object.fromEntries(
					rids.flatMap((rid) => {
						const pipeline = existingPipeline(rid);
						return pipeline ? [[rid, pipelineMeta(pipeline)]] : [];
					}),
				),
			});
		}
		if (seg[2] === "enrollment-settings" && method === "POST") {
			if (!currentUser().isAdmin) return permissionDenied("Default:PermissionDenied", { enrollmentRid: seg[1] });
			const req = await body() as Partial<EnrollmentSettings> | undefined;
			const current = enrollmentSettings.get(seg[1]) ?? defaultEnrollmentSettings;
			if (typeof req?.newSettings?.pipelineSettings?.protectionsForPublishedSandboxes?.allowDirectPush !== "boolean") return invalidArgument();
			if (req.currentVersion && req.currentVersion !== current.currentVersion)
				return rebaseError(409, "Default:Conflict", { enrollmentRid: seg[1] });
			const next = {
				currentVersion: uuid(),
				newSettings: req.newSettings,
				newFeatureFlags: { featureFlags: req.newFeatureFlags?.featureFlags ?? current.newFeatureFlags.featureFlags },
			};
			enrollmentSettings.set(seg[1], next);
			await savePipelineState();
			return json(next);
		}
		if (seg[1] === "get" && seg[3] === "enrollment-settings" && method === "GET")
			return json(enrollmentSettings.get(seg[2]) ?? defaultEnrollmentSettings);
		if (seg[1] === "get" && seg[3] === "enrollment-feature-flags" && method === "GET")
			return json((enrollmentSettings.get(seg[2]) ?? defaultEnrollmentSettings).newFeatureFlags);
		if (seg[1] === "versions" && seg[2] === "bulk" && method === "POST") {
			const req = await body() as { requests?: { pipelineRid: string; versionId: string }[] };
			const versions: Record<string, unknown> = {};
			for (const item of req.requests ?? []) {
				const pipeline = pipelines.get(item.pipelineRid);
				const version = pipeline?.versions.find((v) => v.id === item.versionId);
				if (version) versions[item.versionId] = pipelineSnapshots.get(version.id) ?? pipelineContent(version);
			}
			return json({ versions });
		}
		if (
			seg[1] === "get-sandboxes-with-snapshots" ||
			seg[1] === "lightweight-get-sandboxes-with-snapshots"
		) {
			const req = (await body()) as {
				requests?: { pipelineRid: string; sandboxId: string }[];
			};
			return json({
				sandboxes: (req.requests ?? []).flatMap((item) => {
					const pipeline = pipelines.get(item.pipelineRid);
					const sandbox = pipeline?.sandboxes.find(
						(value) => value.id === item.sandboxId,
					);
					if (!pipeline || !sandbox) return [];
					return [
						{
							pipelineRid: pipeline.rid,
							sandbox: sandboxDetails(pipeline, sandbox),
							...(pipelineSnapshots.get(headOf(pipeline, sandbox).id) ??
								pipelineContent(headOf(pipeline, sandbox))),
						},
					];
				}),
			});
		}
		if (seg[1] === "get-sandbox-with-snapshot-for-global-branch" && method === "PUT") {
			const req = await body() as { pipelineRid?: string; globalBranchRid?: string };
			const pipeline = pipelines.get(req.pipelineRid ?? "");
			if (!pipeline || !req.globalBranchRid) return conjureErrorResponse("NOT_FOUND");
			const sandbox = pipeline.sandboxes.find((s) => !s.archived && s.globalBranchRid === req.globalBranchRid);
			if (!sandbox) return json(null);
			const version = headOf(pipeline, sandbox);
			return json({ sandbox: sandboxDetails(pipeline, sandbox), ...(pipelineSnapshots.get(version.id) ?? pipelineContent(version)) });
		}
		if (seg[1] === "resolve-job-groupings" && method === "POST") {
			const req = await body() as { pipelineRid?: string; pipelineSnapshot?: DeploySnapshot; jobRids?: string[] };
			if (req.jobRids && !req.pipelineSnapshot && !req.pipelineRid) return json({ groupings: {} });
			const pipeline = pipelines.get(req.pipelineRid ?? "");
			const snapshot = req.pipelineSnapshot ?? (pipeline ? deploySnapshotOf(headOf(pipeline).id) : undefined);
			const userDefined = snapshot?.targetSettings?.jobGroupings ?? [];
			const grouped = new Set(userDefined.flatMap((group) => group.targets ?? []));
			const groups = new Map<string, string[]>();
			const targetIds = new Set((snapshot?.targets ?? []).map((target) => target.id));
			for (const target of snapshot?.targets ?? []) {
				if (typeof target.id !== "string" || grouped.has(target.id)) continue;
				const key = JSON.stringify(target.input ?? target.id);
				groups.set(key, [...(groups.get(key) ?? []), target.id]);
			}
			return json({
				jobGroupings: [
					...userDefined.map(({ id, name, targets }) => ({ type: "userDefined", userDefined: { jobGroupingId: id, name, pipelineTargetIds: (targets ?? []).filter((target) => targetIds.has(target)) } })),
					...[...groups.values()].map((pipelineTargetIds) => ({ type: "backendDefault", backendDefault: { pipelineTargetIds } })),
				],
			});
		}

		if (seg[1] === "proposals" && seg[2] === "getMany" && method === "POST") {
			const req = (await body()) as {
				proposalRids?: string[];
				proposalIds?: string[];
			};
			const ids = req.proposalRids ?? req.proposalIds ?? [];
			const proposals = [...pipelines.values()].flatMap((candidate) =>
				(candidate.proposals ?? [])
					.filter(
						(proposal) =>
							ids.includes(proposal.id) || ids.includes(proposal.proposalRid),
					)
					.map((proposal) => ({ ...proposal, pipelineRid: candidate.rid })),
			);
			return json({ proposals });
		}
		if (!seg[1]) return undefined;
		if (seg[2] === "delete-pipeline-permamently" && method === "DELETE") {
			const existing = pipelines.get(seg[1]);
			if (!existing) return conjureErrorResponse("NOT_FOUND", "Compass:NotFound", { pipelineRid: seg[1] });
			for (const version of existing.versions) pipelineSnapshots.delete(version.id);
			for (const sandbox of existing.sandboxes) pipelineWorkStates.delete(`${existing.rid}/${sandbox.id}`);
			pipelines.delete(existing.rid);
			const index = resources.findIndex((resource) => resource.rid === existing.rid);
			if (index >= 0) resources.splice(index, 1);
			scheduleFlush();
			await savePipelineWorkStates();
			await savePipelineState();
			return json({});
		}
		const pipeline = existingPipeline(seg[1]);
		if (!pipeline) return conjureErrorResponse("NOT_FOUND", "Compass:NotFound", { pipelineRid: seg[1] });
		if (!seg[2]) return json({ pipeline: pipelineMeta(pipeline) });
		if (seg[2] === "all-information") {
			const sandbox = sandboxOf(
				pipeline,
				new URL(ctx.req.url).searchParams.get("sandboxId") ?? undefined,
			);
			const version = headOf(pipeline, sandbox);
			const content = pipelineSnapshots.get(version.id) ?? pipelineContent(version);
			return json({
				pipeline: pipelineMeta(pipeline),
				sandbox: sandboxDetails(pipeline, sandbox),
				settings: pipelineSettings(pipeline),
				availableBackendSettings: availableBackendSettings(),
				availableInstalledTransforms: [],
				sandboxes: pipeline.sandboxes.map((sandbox) =>
					sandboxDetails(pipeline, sandbox),
				),
				version: content.version,
				snapshot: content.snapshot,
				display: content.display,
				unitTests: content.unitTests,
				evalSuites: content.evalSuites,
			});
		}
		if (seg[2] === "proposals") {
			const list = pipeline.proposals ?? [];
			const save = () => savePipelineState();
			const statusKinds: Record<string, string> = {
				OPEN: "open",
				MERGED: "merged",
				CLOSED: "closed",
			};
			if (seg[3] === "by-created-at") {
				const req = (await body()) as {
					statusKind?: string;
					sourceSandboxIds?: string[];
					pageToken?: string;
				};
				const limit =
					Number(new URL(ctx.req.url).searchParams.get("limit")) || 20;
				const sources = req.sourceSandboxIds ?? [];
				const matching = list
					.filter(
						(item) =>
							(!req.statusKind ||
								item.status.type === statusKinds[req.statusKind]) &&
							(!sources.length || sources.includes(item.details.sourceSandbox)),
					)
					.sort((a, b) => b.attribution.time.localeCompare(a.attribution.time));
				const offset = Number(req.pageToken) || 0;
				const page = matching.slice(offset, offset + limit);
				return json({
					proposals: page,
					pageToken:
						offset + limit < matching.length ? String(offset + limit) : null,
				});
			}
			if (seg[3] === "get-proposal-for-global-branch" && method === "PUT") {
				const req = (await body()) as { globalBranchRid?: string };
				const proposal = list.find((item) => {
					const source = pipeline.sandboxes.find(
						(sandbox) => sandbox.id === item.details.sourceSandbox,
					);
					return source?.globalBranchRid === req.globalBranchRid;
				});
				return json({ proposal: proposal ?? null });
			}
			if (seg[3] === "create" && method === "POST") {
				const req = (await body()) as {
					proposalDetails?: Proposal["details"];
				};
				const details = req.proposalDetails;
				const source = pipeline.sandboxes.find(
					(x) => x.id === details?.sourceSandbox,
				);
				const target = pipeline.sandboxes.find(
					(x) => x.id === details?.targetSandbox,
				);
				if (!details || !source || !target || source === target)
					return json(
						{
							errorCode: "INVALID_ARGUMENT",
							errorName: "Default:InvalidArgument",
							errorInstanceId: uuid(),
							parameters: {},
						},
						{ status: 400 },
					);
				const id = uuid();
				const proposal: Proposal = {
					id,
					proposalRid: `ri.eddie.main.proposal.${id}`,
					version: uuid(),
					details,
					status: { type: "open", open: {} },
					attribution: { user: me.id, time: now() },
				};
				pipeline.proposals = [...list, proposal];
				save();
				return json({ proposal });
			}
			if (seg[3] === "getMany") {
				const req = (await body()) as { proposalIds?: string[] } | string[];
				const ids = Array.isArray(req) ? req : (req.proposalIds ?? []);
				return json({
					proposals: list.filter((item) => ids.includes(item.id)),
				});
			}
			const proposal = list.find((item) => item.id === seg[3]);
			if (!proposal)
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "Default:NotFound",
						errorInstanceId: uuid(),
						parameters: {},
					},
					{ status: 404 },
				);
			if (!seg[4] && method === "GET") return json({ proposal });
			if (!seg[4] && method === "POST") {
				const req = (await body()) as {
					update?: {
						newName?: string;
						newDescription?: string;
					};
				};
				if (req.update?.newName !== undefined)
					proposal.details.name = req.update.newName;
				if (req.update?.newDescription !== undefined)
					proposal.details.description = req.update.newDescription;
				proposal.version = uuid();
				save();
				return json({ proposal });
			}
			if (seg[4] === "events" && method === "PUT") {
				const req = (await body()) as { pageToken?: string };
				const limit = Number(new URL(ctx.req.url).searchParams.get("limit")) || 50;
				const offset = Number(req.pageToken) || 0;
				const events = proposal.events ?? [];
				return json({
					events: events.slice(offset, offset + limit),
					nextPageToken:
						offset + limit < events.length ? String(offset + limit) : null,
				});
			}
			if (seg[4]?.startsWith("check-status")) {
				const source = sandboxOf(pipeline, proposal.details.sourceSandbox);
				const target = sandboxOf(pipeline, proposal.details.targetSandbox);
				const result = mergeVersions(
					pipeline,
					(version) => ({
						...(pipelineSnapshots.get(version.id) ?? pipelineContent(version)),
					}),
					headOf(pipeline, target),
					headOf(pipeline, source),
				);
				const success = result.conflicts.length === 0;
				return json({
					checks: {
						checks: [
							{
								type: "deployable",
								deployable: {
									status: success
										? { type: "success", success: {} }
										: { type: "failure", failure: {} },
									unfixableErrors: result.conflicts.map((path) => ({
										type: "mergeConflict",
										mergeConflict: { path },
									})),
									fixableErrors: [],
								},
							},
						],
						contributors: [proposal.attribution.user],
					},
				});
			}
			if (seg[4] === "close") {
				proposal.status = { type: "closed", closed: { time: now() } };
				proposal.version = uuid();
				proposal.events ??= [];
				proposal.events.push({ type: "closed", time: now() });
				save();
				return json({ proposal });
			}
			if (seg[4] === "reopen") {
				proposal.status = { type: "open", open: {} };
				proposal.version = uuid();
				proposal.events ??= [];
				proposal.events.push({ type: "reopened", time: now() });
				save();
				return json({ proposal });
			}
			if (seg[4]?.startsWith("review")) {
				const review = (await body()) as Record<string, unknown>;
				const savedReview = { ...review, user: me.id, time: now() };
				proposal.reviews ??= [];
				proposal.reviews.push(savedReview);
				proposal.events ??= [];
				proposal.events.push({ type: "reviewed", ...savedReview });
				proposal.version = uuid();
				save();
				return json({ proposal, review: savedReview });
			}
			if (seg[4] === "reset-to-prior-version") {
				const req = (await body()) as { priorVersion?: string; versionId?: string };
				const source = sandboxOf(pipeline, proposal.details.sourceSandbox);
				const versionId = req.priorVersion ?? req.versionId;
				if (versionId && pipeline.versions.some((version) => version.id === versionId))
					source.head = versionId;
				proposal.status = { type: "open", open: {} };
				proposal.version = uuid();
				proposal.events ??= [];
				proposal.events.push({
					type: "resetToPriorVersion",
					versionId: versionId ?? source.head,
					time: now(),
				});
				save();
				return json({ proposal, versionId: source.head });
			}
			if (seg[4]?.startsWith("merge")) {
				if (proposal.status.type !== "open")
					return rebaseError(409, "Default:Conflict", {
						proposalId: proposal.id,
					});
				const req = (await body().catch(() => ({}))) as {
					oldVersion?: string;
				};
				if (req?.oldVersion && req.oldVersion !== proposal.version)
					return rebaseError(409, "Default:Conflict", {
						proposalId: proposal.id,
					});
				const source = sandboxOf(pipeline, proposal.details.sourceSandbox);
				const target = sandboxOf(pipeline, proposal.details.targetSandbox);
				const sourceHead = headOf(pipeline, source);
				const targetHead = headOf(pipeline, target);
				const result = mergeVersions(
					pipeline,
					(version) => ({
						...(pipelineSnapshots.get(version.id) ?? pipelineContent(version)),
					}),
					targetHead,
					sourceHead,
				);
				if (result.conflicts.length)
					return rebaseError(409, "Default:Conflict", {
						conflicts: result.conflicts,
					});
				const merged: Version = {
					id: uuid(),
					parentId: targetHead.id,
					sandboxId: target.id,
					message: proposal.details.name,
					attribution: attribution(),
				};
				pipeline.versions.push(merged);
				pipelineSnapshots.set(merged.id, {
					...result.value,
					version: { ...merged, backend: "Spark" },
				});
				target.head = merged.id;
				proposal.status = {
					type: "merged",
					merged: { versionId: merged.id, time: now() },
				};
				proposal.version = uuid();
				proposal.events ??= [];
				proposal.events.push({
					type: "merged",
					versionId: merged.id,
					time: now(),
				});
				pipelineWorkStates.delete(`${pipeline.rid}/${target.id}`);
				await Promise.all([savePipelineWorkStates(), save()]);
				return json({ proposal, versionId: merged.id });
			}
			return json({ proposal });
		}
		if (seg[2] === "downstream") {
			const outputs = outputRidsOf(pipeline, headOf(pipeline).id);
			const readable = await readabilityFor();
			const { isTrashed } = await import("./compass");
			return json({
				downstreamPipelines: pipelineGraphs().flatMap(({ rid, snapshot }) => {
					if (rid === pipeline.rid || !readable(rid)) return [];
					const inputs = JSON.stringify([
						snapshot.transforms,
						(Array.isArray(snapshot.targets) ? snapshot.targets : []).map((target) => [target?.input, target?.source]),
					]);
					if (![...outputs].some((output) => inputs.includes(JSON.stringify(output)))) return [];
					const resource = byRid(rid);
					const settings = snapshot.targetSettings as { objectTargetSettings?: { ontologyRid?: string } } | undefined;
					return [{ pipelineRid: rid, ontologyRid: settings?.objectTargetSettings?.ontologyRid, isTrashedInCompass: Boolean(resource && isTrashed(resource)) }];
				}),
			});
		}
		if ((seg[2] === "can-create-schedule" || seg[2] === "schedule") && method === "PUT") {
			const sandbox = seg[3] ? pipeline.sandboxes.find((s) => s.id === seg[3]) : pipeline.sandboxes[0];
			if (!sandbox) return conjureErrorResponse("NOT_FOUND");
			const request = await body();
			const scheduler = (await import("./scheduler")).default;
			const check = seg[2] === "can-create-schedule";
			if (sandbox.archived) return check ? json(false) : invalidArgument();
			const result = await scheduler.handle({ ...ctx, path: `/scheduler/api/scheduler/${check ? "schedules/can-create-schedule" : "create-schedules"}`, method: "POST", body: async () => check ? request : { requests: [request] } });
			if (!result || result.status >= 400 || check) return result;
			const created = await result.json() as Record<string, unknown>;
			pipeline.schedules = [...(pipeline.schedules ?? []), ...Object.entries(created).map(([id, configuration]) => ({ id, sandboxId: sandbox.id, configuration, createdAt: now() }))];
			await savePipelineState();
			return json({ schedules: Object.values(created) });
		}
		if (seg[2] === "schedules" && method === "GET") {
			const scheduler = (await import("./scheduler")).default;
			const schedules = Object.fromEntries((pipeline.schedules ?? []).filter((s) => !seg[3] || s.sandboxId === seg[3]).map((s) => [s.id, s.configuration]));
			for (const sandbox of pipeline.sandboxes) {
				if (sandbox.archived || (seg[3] && sandbox.id !== seg[3])) continue;
				const datasetRids = [...outputRidsOf(pipeline, headOf(pipeline, sandbox).id)];
				const request = { datasetRids, branch: backingBranchOf(pipeline, sandbox) };
				const found = await scheduler.handle({ ...ctx, path: "/scheduler/api/scheduler/get-bulk-schedules-by-run-build-dataset", method: "POST", body: async () => request });
				const building = await found?.json() as Record<string, { rid: string }[]> | undefined;
				for (const schedule of Object.values(building ?? {}).flat()) schedules[schedule.rid] = schedule;
			}
			return json({ schedules });
		}
		if (seg[2] === "compute-profile-selection" && method === "POST") {
			const req = await body() as { sandbox?: string; preview?: boolean };
			const sandbox = pipeline.sandboxes.find((s) => s.id === req?.sandbox);
			if (!sandbox) return rebaseError(404, "Default:NotFound", { sandboxId: req?.sandbox ?? null });
			const snapshot = pipelineSnapshots.get(headOf(pipeline, sandbox).id)?.snapshot as { backendSettings?: { computeProfile?: { computeProfileId?: string } } } | undefined;
			const profile = snapshot?.backendSettings?.computeProfile?.computeProfileId;
			const imported = profile ? [profile] : [];
			if (!req.preview) {
				pipeline.computeProfileSelection = { sandbox: sandbox.id, imported };
				await savePipelineState();
			}
			return json({ imported });
		}
		if (seg[2] === "remove-pipeline-service-owner" && method === "PUT") {
			delete pipeline.serviceOwner;
			await savePipelineState();
			return json({});
		}
		if (seg[2] === "branch" && seg[4] === "remove" && method === "PUT") {
			const sandbox = pipeline.sandboxes.find((s) => s.globalBranchRid === seg[3]);
			if (!sandbox) return conjureErrorResponse("NOT_FOUND");
			sandbox.globalBranchRid = null;
			await savePipelineState();
			return json({});
		}
		if (seg[4] === "state" && seg[5] === "metadata" && method === "GET") {
			const branch = seg[2];
			const sandbox = pipeline.sandboxes.find((s) => s.id === branch || s.name === branch || s.globalBranchRid === branch)
				?? pipeline.sandboxes.find((s) => !s.archived && backingBranchOf(pipeline, s) === branch);
			if (!sandbox) return conjureErrorResponse("NOT_FOUND");
			return json({ pipelineRid: pipeline.rid, branch: seg[2], backendType: seg[3], version: headOf(pipeline, sandbox).id });
		}
		if (seg[2] === "settings") {
			if (method !== "POST")
				return json({ settings: pipelineSettings(pipeline).settings });
			const req = (await body()) as {
				currentVersion?: string;
				newSettings?: Record<string, unknown>;
			};
			const next = {
				version: crypto.randomUUID(),
				settings: req.newSettings ?? {},
			};
			pipeline.settings = next;
			savePipelineState();
			return json({ newVersion: next.version });
		}
		if (seg[2] === "versions") {
			if (seg[3] === "lowest-common-ancestor") {
				const req = (await body()) as {
					versionIds?: string[];
					left?: string;
					right?: string;
				};
				const ancestry = (id?: string) => {
					const ids: string[] = [];
					for (
						let v = pipeline.versions.find((x) => x.id === id);
						v && ids.length <= pipeline.versions.length;
						v = pipeline.versions.find((x) => x.id === v?.parentId)
					)
						ids.push(v.id);
					return ids;
				};
				const [first, ...others] = (
					req.versionIds ?? [req.left, req.right]
				).map(ancestry);
				const common = first?.find((id) =>
					others.every((ids) => ids.includes(id)),
				);
				const commonAncestor = common ?? headOf(pipeline).id;
				return json({ commonAncestor, versionId: commonAncestor });
			}
			const v = pipeline.versions.find((x) => x.id === seg[3]);
			if (!v) return conjureErrorResponse("NOT_FOUND");
			if (seg[4] === "history") {
				const history: Version[] = [];
				for (
					let version: Version | undefined = v;
					version && history.length <= pipeline.versions.length;
					version = pipeline.versions.find((x) => x.id === version?.parentId)
				)
					history.push(version);
				const limit = Number(ctx.url.searchParams.get("limit") ?? "");
				return json({ versions: limit > 0 ? history.slice(0, limit) : history });
			}
			return json({
				...(pipelineSnapshots.get(v.id) ?? pipelineContent(v)),
				details: { ...v, backend: "Spark" },
			});
		}
		if (seg[2] === "sandboxes") {
			const sandbox = seg[3] ? sandboxOf(pipeline, seg[3]) : undefined;
			const named = pipeline.sandboxes.some((x) => x.id === seg[3]);
			const save = () =>
				Promise.all([savePipelineWorkStates(), savePipelineState()]);
			const addVersion = (
				target: Sandbox,
				parentId: string | null,
				message: string,
				content?: Record<string, unknown>,
			) => {
				const version: Version = {
					id: uuid(),
					parentId,
					sandboxId: target.id,
					message,
					attribution: attribution(),
				};
				pipeline.versions.push(version);
				pipelineSnapshots.set(version.id, {
					...pipelineContent(version),
					...content,
					version: { ...version, backend: "Spark" },
				});
				target.head = version.id;
				return version;
			};
			if (sandbox && named && seg[4] === "versions" && seg[6] === "disown-targets" && method === "POST") {
				const version = pipeline.versions.find((v) => v.id === seg[5]);
				if (!version) return conjureErrorResponse("NOT_FOUND");
				const req = await body() as { ontologyTargetsToDisown?: string[] };
				const ids = req.ontologyTargetsToDisown;
				if (!Array.isArray(ids)) return invalidArgument();
				if (!publishedOf(pipeline).includes(sandbox.id)) return json({ type: "error", error: [{ type: "sandboxIsNotMainBranch", sandboxIsNotMainBranch: {} }] });
				if (version.id !== headOf(pipeline, sandbox).id) return json({ type: "error", error: [{ type: "versionIsNotLatestSavedOnSandbox", versionIsNotLatestSavedOnSandbox: {} }] });
				const content = structuredClone(pipelineSnapshots.get(version.id) ?? pipelineContent(version)) as Record<string, unknown> & { snapshot: { targets?: Array<{ id: string; ownership?: string }> } };
				const targets = content.snapshot.targets ?? [];
				if (ids.some((id) => !targets.some((target) => target.id === id))) return invalidArgument();
				for (const target of targets) if (ids.includes(target.id)) target.ownership = "disowned";
				const created = addVersion(sandbox, headOf(pipeline, sandbox).id, seg[6], content);
				await savePipelineState();
				return json({ type: "success", success: created.id });
			}
			if (sandbox && named && seg[4] === "versions" && seg[6] === "reclaim-ontology-targets" && method === "POST") {
				const version = pipeline.versions.find((v) => v.id === seg[5]);
				if (!version) return conjureErrorResponse("NOT_FOUND");
				const req = await body() as { objectTypes?: string[]; linkTypes?: string[] };
				if (!publishedOf(pipeline).includes(sandbox.id)) return rebaseError(400, "PipelineBuilder:CannotReclaimOntologyTargetsFromNonMainSandbox", { sandboxId: sandbox.id });
				if (version.id !== headOf(pipeline, sandbox).id) return rebaseError(409, "PipelineBuilder:SandboxEditConflict", { sandboxId: sandbox.id });
				const content = structuredClone(pipelineSnapshots.get(version.id) ?? pipelineContent(version)) as Record<string, unknown> & { snapshot: { targets?: Array<{ id: string; ownership?: string }> } };
				const ids = [...(req.objectTypes ?? []), ...(req.linkTypes ?? [])];
				for (const target of content.snapshot.targets ?? []) if (ids.includes(target.id)) target.ownership = "owned";
				const created = addVersion(sandbox, headOf(pipeline, sandbox).id, "reclaim ontology targets", content);
				await savePipelineState();
				return json({ newVersionId: created.id, newOntologyVersion: null });
			}
			if (seg[4] === "push" && method === "POST" && sandbox && named) {
				const req = (await body()) as ReturnType<typeof pipelineContent> & {
					message?: string;
					currentVersionId?: string;
				};
				if (sandbox.archived)
					return rebaseError(409, "PipelineBuilder:SandboxIsArchived", { sandboxId: sandbox.id });
				const { protectionsForPublishedSandboxes } = pipelineSettings(pipeline).settings as { protectionsForPublishedSandboxes?: { allowDirectPush?: boolean } };
				if (protectionsForPublishedSandboxes?.allowDirectPush === false && publishedOf(pipeline).includes(sandbox.id))
					return rebaseError(409, "PipelineBuilder:SandboxIsProtected", { sandboxId: sandbox.id });
				if (req.currentVersionId && req.currentVersionId !== headOf(pipeline, sandbox).id)
					return rebaseError(409, "PipelineBuilder:SandboxEditConflict", { sandboxId: sandbox.id });
				const content = { ...req } as Record<string, unknown>;
				delete content.currentVersionId;
				const version = addVersion(
					sandbox,
					headOf(pipeline, sandbox).id,
					req.message ?? "",
					content,
				);
				pipelineWorkStates.delete(`${pipeline.rid}/${sandbox.id}`);
				await save();
				return json({ newVersionId: version.id });
			}
			if (
				(seg[4] === "rebase-v2" || seg[4] === "rebase") &&
				method === "POST" &&
				sandbox &&
				named
			) {
				const req = (await body()) as {
					currentVersionId?: string;
					versionIdToRebaseOn?: string;
					rebaseResult?: { snapshot?: Record<string, unknown> } & Record<
						string,
						unknown
					>;
					message?: string;
					squash?: boolean;
				};
				const head = headOf(pipeline, sandbox);
				if (req.currentVersionId && req.currentVersionId !== head.id)
					return rebaseError(409, "PipelineBuilder:SandboxEditConflict", {
						sandboxId: sandbox.id,
					});
				const base = pipeline.versions.find(
					(x) => x.id === req.versionIdToRebaseOn,
				);
				if (!base)
					return rebaseError(404, "Default:NotFound", {
						versionId: req.versionIdToRebaseOn ?? null,
					});
				const ancestor = commonAncestorOf(pipeline, head.id, base.id);
				if (ancestor === base.id)
					return rebaseError(400, "PipelineBuilder:NothingToRebase", {
						sandboxId: sandbox.id,
					});
				const pending = ancestryOf(pipeline, head.id).indexOf(ancestor ?? "");
				const toRebase = pending < 0 ? ancestryOf(pipeline, head.id).length : pending;
				if (toRebase > maxVersionsToRebase && !req.squash)
					return rebaseError(400, "PipelineBuilder:RebaseTooLarge", {
						numberOfVersionsToBeRebased: toRebase,
						maxNumberOfVersionsToRebase: maxVersionsToRebase,
					});
				const content = (version: Version) => ({
					...(pipelineSnapshots.get(version.id) ?? pipelineContent(version)),
				});
				let rebased: Record<string, unknown> | undefined =
					req.rebaseResult?.snapshot !== undefined
						? { ...content(head), ...req.rebaseResult }
						: undefined;
				if (!rebased) {
					const result = mergeVersions(pipeline, content, base, head);
					if (result.conflicts.length)
						return rebaseError(409, "Default:Conflict", {
							conflicts: result.conflicts,
						});
					rebased = result.value;
				}
				const version = addVersion(
					sandbox,
					base.id,
					req.message ?? "",
					rebased,
				);
				pipelineWorkStates.delete(`${pipeline.rid}/${sandbox.id}`);
				await save();
				return json({ newVersion: version, newOntologyVersion: null });
			}
			if (seg[3] === "get" && (seg[4] === "all" || seg[4] === "user" || !seg[4]))
				return json({
					sandboxes: pipeline.sandboxes.map((x) => sandboxDetails(pipeline, x)),
				});
			if (sandbox && named && method === "POST" && seg[4] === "fallback-branches") {
				const req = await body() as { fallbackBranches?: string[] };
				if (!Array.isArray(req.fallbackBranches)) return invalidArgument();
				sandbox.fallbackBranches = req.fallbackBranches;
				await savePipelineState();
				return json({ fallbackBranches: sandbox.fallbackBranches });
			}
			if (sandbox && named && method === "POST" && seg[4] === "heartbeat") {
				const value = await body();
				if (heartbeatTypeOf(value) !== "VIEWING") await requireWrite(pipeline.rid);
				sandbox.heartbeats = [...(sandbox.heartbeats ?? []), { time: now(), value }].slice(-100);
				await savePipelineState();
				return json({});
			}
			if (sandbox && named && method === "POST" && seg[4] === "session" && seg[5] && seg[6] === "session-heartbeat") {
				const value = await body();
				if (heartbeatTypeOf(value) !== "VIEWING") await requireWrite(pipeline.rid);
				sandbox.sessionHeartbeats = [...(sandbox.sessionHeartbeats ?? []).filter((x) => x.sessionId !== seg[5]), { sessionId: seg[5], time: now(), value }];
				await savePipelineState();
				return json({});
			}
			if (sandbox && named && method === "GET" && seg[4] === "heartbeats") return json({ heartbeats: sandbox.heartbeats ?? [] });
			if (sandbox && named && method === "GET" && seg[4] === "session-heartbeats") return json({
				heartbeats: Object.fromEntries((sandbox.sessionHeartbeats ?? []).map(({ sessionId, time, value }) => [
					sessionId,
					[{ type: heartbeatTypeOf(value), timestamp: time }],
				])),
			});
			if (seg[4] === "timeline" && sandbox && named)
				return json({ versions: chainOf(pipeline, sandbox) });
			if (seg[3] === "create-v3" && method === "POST") {
				const req = (await body()) as {
					name?: string;
					fromVersion?: string;
					fromSandbox?: string;
					sandboxBranchConfig?: {
						existingGlobalBranch?: { globalBranchRid?: string };
						noGlobalBranch?: { backingBranch?: string };
					};
					inheritFallbackBranches?: boolean;
				};
				const name = String(req.name ?? "").trim();
				if (!name) return invalidArgument();
				const globalBranchRid = req.sandboxBranchConfig?.existingGlobalBranch?.globalBranchRid ?? null;
				const active = pipeline.sandboxes.filter((x) => !x.archived);
				if (globalBranchRid && active.some((x) => x.globalBranchRid === globalBranchRid))
					return rebaseError(409, "PipelineBuilder:SandboxAlreadyExistsForGlobalBranch", { pipelineRid: pipeline.rid, globalBranchRid });
				const requestedBackingBranch = req.sandboxBranchConfig?.noGlobalBranch?.backingBranch?.trim();
				const backingBranch = requestedBackingBranch || slug(name);
				if (active.some((x) => x.name === name || backingBranchOf(pipeline, x) === backingBranch))
					return rebaseError(409, "PipelineBuilder:BackingBranchConflict", { pipelineRid: pipeline.rid, backingBranch });
				const source = sandboxOf(pipeline, req.fromSandbox);
				const base =
					pipeline.versions.find((x) => x.id === req.fromVersion) ??
					headOf(pipeline, source);
				const created: Sandbox = {
					id: uuid(),
					name,
					globalBranchRid,
					backingBranch,
					archived: false,
					createdAt: now(),
					createdBy: me.id,
					...(req.inheritFallbackBranches ? { fallbackBranches: [...(source.fallbackBranches ?? [])] } : {}),
				};
				pipeline.sandboxes.push(created);
				const version = addVersion(
					created,
					base.id,
					"",
					pipelineSnapshots.get(base.id) ?? pipelineContent(base),
				);
				await save();
				return json({
					sandbox: sandboxDetails(pipeline, created),
					version,
				});
			}
			if (seg[3] === "archive" && method === "POST") {
				const req = (await body()) as { sandboxesToArchive?: string[] };
				for (const id of req.sandboxesToArchive ?? []) {
					const target = pipeline.sandboxes.find((x) => x.id === id);
					if (!target || target === pipeline.sandboxes[0]) continue;
					target.archived = true;
					pipeline.publishedSandboxes = publishedOf(pipeline).filter(
						(x) => x !== id,
					);
				}
				await save();
				return json({});
			}
			if (seg[4] === "unarchive" && sandbox && named) {
				sandbox.archived = false;
				await save();
				return json({});
			}
			if (seg[3] === "set-published" && method === "POST") {
				const req = (await body()) as { sandboxIds?: string[] };
				await setPublished(pipeline, req.sandboxIds ?? []);
				return json({});
			}
			if (seg[3] === "publish" && seg[4]) {
				if (!pipeline.sandboxes.some((x) => x.id === seg[4]))
					return rebaseError(404, "Default:NotFound", {
						sandboxId: seg[4],
					});
				await setPublished(pipeline, [...publishedOf(pipeline), seg[4]]);
				return json({});
			}
			if (seg[3] === "unpublish" && seg[4]) {
				pipeline.publishedSandboxes = publishedOf(pipeline).filter(
					(id) => id !== seg[4],
				);
				await save();
				return json({});
			}
			if (
				(seg[4] === "hard-reset" || seg[4] === "fast-forward") &&
				sandbox &&
				named
			) {
				const req = (await body()) as {
					currentVersionId?: string;
					versionIdToResetTo?: string;
					versionIdToFastForwardTo?: string;
				};
				const head = headOf(pipeline, sandbox);
				if (req.currentVersionId && req.currentVersionId !== head.id)
					return rebaseError(409, "PipelineBuilder:SandboxEditConflict", {
						sandboxId: sandbox.id,
					});
				const targetId = req.versionIdToResetTo ?? req.versionIdToFastForwardTo;
				const target = pipeline.versions.find((x) => x.id === targetId);
				if (!target)
					return rebaseError(404, "Default:NotFound", {
						versionId: targetId ?? null,
					});
				if (
					seg[4] === "fast-forward" &&
					!ancestryOf(pipeline, target.id).includes(head.id)
				)
					return rebaseError(409, "Default:Conflict", {
						sandboxId: sandbox.id,
						versionId: target.id,
					});
				sandbox.head = target.id;
				pipelineWorkStates.delete(`${pipeline.rid}/${sandbox.id}`);
				await save();
				return json({ newVersionId: target.id });
			}
			if (seg[3] && !named) return rebaseError(404, "Default:NotFound", { sandboxId: seg[3] });
			return json({});
		}
		if (seg[3] === "state" && seg[4] === "metadata") return json({});
		return undefined;
	},
	ws: (req: Request) => {
		if (new URL(req.url).pathname === "/eddie/ws") {
			return {
				open() {},
				message() {},
				close() {},
			};
		}
		return undefined;
	},
};

export const handleEddie = svc.handle;
export default svc;
