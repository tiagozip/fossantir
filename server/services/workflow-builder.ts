import { createHash } from "node:crypto";
import { kvGet, kvWriter } from "../db";
import { asCurrent, getUser } from "../lib/accounts";
import { authorize, deniedResponse, WRITE } from "../lib/access";
import { nextRunTimes } from "../lib/cron";
import { type CurrentUser, fallbackUser, LEGACY_USER_ID, userContext } from "../lib/current-user";
import {
	changedProperties,
	type ObjectEdit,
	onObjectEdit,
	withEditOrigin,
} from "../lib/object-changes";
import { byRid, me, now, resources, scheduleFlush } from "../lib/store";
import { json, type Service } from "../router";
import { logicModelDefinitions, logicTransforms } from "./_logic-contracts";
import { parameterChanges } from "./_pipeline-diff";
import { checkTransform } from "./_pipeline-validation";
import {
	defaultLogicHost,
	executeLogic,
	fromPlain,
	type LogicFunction,
	type LogicHost,
	type Transform,
	type Value,
} from "./_logic-execution";

type Locator = { type: "main" | "branch"; branch?: string };

type Snapshot = {
	graph?: Record<string, unknown>;
	definition: {
		triggerAndLogic: unknown[];
		sharedGroupedTransforms: unknown[];
		arguments: Record<string, unknown>;
	};
	display: {
		nodes: unknown[];
		watchlists: unknown[];
		workflowPreviews?: unknown;
	};
};

type Commit = {
	hash: string;
	parentHashes: string[];
	message: string;
	attribution: { user: string; time: string };
	snapshot: Snapshot;
	tag?: string;
	tagOutcome?: "SUCCESS" | "FAILURE" | "IN_PROGRESS";
};

type Worktree = {
	baseCommit: string;
	snapshot: Snapshot;
	worktreeVersion: string;
	savedAt: string;
};

type Release = { version: string; commitHash: string; createdAt: string };

type Execution = {
	id: string;
	triggerId: string;
	branchRid: string;
	startTime: string;
	objectRid?: string;
	versionId?: string;
	status:
		| { type: "success"; success: { endTime: string } }
		| {
				type: "failure";
				failure: {
					endTime: string;
					errorDetails: { safeMessage: string; unsafeMessage: string }[];
				};
		  };
	observabilityMetadata: {
		triggerEventId: string;
		foundryTraceId: string;
		logicExecutionId: { type: "available"; available: string };
		triggeredBy: string;
	};
};

type LegacyGraph = { nodes: unknown[]; edges?: unknown[] };
type LegacyVersion = { id: string; flow: LegacyGraph; createdAt: string };

type Workflow = {
	rid: string;
	ontologyRids: string[];
	createdBy: string;
	createdAt: string;
	commits: Record<string, Commit>;
	branches: Record<string, string>;
	worktrees: Record<string, Worktree>;
	releases: Record<string, Release>;
	pausedTriggers: Record<string, boolean>;
	reservedWhenNodes?: string[];
	executions?: Execution[];
	lastTick?: string;
	legacy?: {
		sandboxes: Record<string, LegacyVersion>;
		published?: LegacyVersion;
	};
};

const prefix = "/workflow-builder/api";
const mainId = "main";
const defaultOntologyRid = "ri.ontology.main.ontology.fossantir";

const workflows = new Map<string, Workflow>(
	Object.entries(
		(await kvGet<Record<string, Workflow>>("workflow-builder", "state")) ??
			{},
	),
);
const save = kvWriter("workflow-builder", "state", () =>
	Object.fromEntries(workflows),
);

const emptySnapshot = (): Snapshot => ({
	definition: {
		triggerAndLogic: [],
		sharedGroupedTransforms: [],
		arguments: {},
	},
	display: {
		nodes: [],
		watchlists: [],
		workflowPreviews: {
			triggerConfiguredPreviews: {},
			sharedGroupTransformConfiguredPreviews: {},
		},
	},
});

const error = (
	status: number,
	errorCode: string,
	errorName: string,
	parameters: Record<string, unknown> = {},
) =>
	json(
		{
			errorCode,
			errorName,
			errorInstanceId: crypto.randomUUID(),
			parameters,
		},
		{ status },
	);

const notFound = (rid: string) =>
	error(404, "NOT_FOUND", "Default:NotFound", {
		workflowRid: rid,
	});

const branchId = (locator: Locator | undefined) =>
	locator?.type === "branch" && locator.branch ? locator.branch : mainId;

const foundryBranch = (id: string): Locator =>
	id === mainId ? { type: "main" } : { type: "branch", branch: id };

const makeCommit = (
	parentHashes: string[],
	snapshot: Snapshot,
	message: string,
): Commit => {
	const attribution = { user: me.id, time: now() };
	const hash = createHash("sha1")
		.update(
			JSON.stringify([parentHashes, snapshot, message, attribution.time]),
		)
		.update(crypto.randomUUID())
		.digest("hex");
	return { hash, parentHashes, message, attribution, snapshot };
};

const metadataOf = ({ snapshot: _snapshot, ...metadata }: Commit) => metadata;

const monitorRidOf = (workflowRid: string, triggerId: string) =>
	`ri.object-sentinel.main.monitor.${createHash("sha1")
		.update(`${workflowRid}:${triggerId}`)
		.digest("hex")
		.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, "$1-$2-$3-$4-$5")}`;

const releasedTriggers = (workflow: Workflow) => {
	const found: Record<string, { type: "monitor"; monitor: string }[]> = {};
	const release = latestRelease(workflow);
	const snapshot = release && workflow.commits[release.commitHash]?.snapshot;
	if (!snapshot) return found;
	for (const entry of snapshot.definition.triggerAndLogic as any[]) {
		const id = entry?.trigger?.instantiatedTransform?.id;
		if (typeof id !== "string") continue;
		found[id] = [{ type: "monitor", monitor: monitorRidOf(workflow.rid, id) }];
	}
	return found;
};

const commitData = (workflow: Workflow, commit: Commit) => ({
	metadata: metadataOf(commit),
	snapshot: commit.snapshot,
	outputResources: { triggerResources: releasedTriggers(workflow) },
});

const branchData = (workflow: Workflow, id: string) => ({
	foundryBranch: foundryBranch(id),
	headCommit: workflow.branches[id],
});

const headOf = (workflow: Workflow, id: string) =>
	workflow.commits[workflow.branches[id]];

const resolveCommit = (workflow: Workflow, reference: string) =>
	workflow.commits[reference] ??
	(workflow.branches[reference]
		? workflow.commits[workflow.branches[reference]]
		: undefined);

const ancestors = (workflow: Workflow, from: string) => {
	const seen = new Set<string>();
	const stack = [from];
	while (stack.length) {
		const hash = stack.pop() as string;
		if (seen.has(hash)) continue;
		seen.add(hash);
		for (const parent of workflow.commits[hash]?.parentHashes ?? [])
			stack.push(parent);
	}
	return seen;
};

const mergeBase = (workflow: Workflow, left: string, right: string) => {
	const leftSet = ancestors(workflow, left);
	const queue = [right];
	const seen = new Set<string>();
	while (queue.length) {
		const hash = queue.shift() as string;
		if (seen.has(hash)) continue;
		seen.add(hash);
		if (leftSet.has(hash)) return hash;
		queue.push(...(workflow.commits[hash]?.parentHashes ?? []));
	}
	return left;
};

const latestVersion = (releases: Release[]) =>
	releases
		.map((release) => release.version)
		.sort((a, b) => {
			const left = a.split(".").map(Number);
			const right = b.split(".").map(Number);
			for (let i = 0; i < 3; i++) {
				const delta = (left[i] ?? 0) - (right[i] ?? 0);
				if (delta) return delta;
			}
			return 0;
		})
		.at(-1);

const transformIds = (snapshot: Snapshot | undefined) => {
	const found = new Map<string, unknown>();
	const visit = (value: unknown) => {
		if (!value || typeof value !== "object") return;
		if (Array.isArray(value)) {
			for (const item of value) visit(item);
			return;
		}
		const record = value as Record<string, unknown>;
		if (typeof record.id === "string" && "transformId" in record)
			found.set(record.id, record);
		for (const item of Object.values(record)) visit(item);
	};
	visit(snapshot?.definition);
	return found;
};

const groupsOf = (snapshot: Snapshot | undefined) => {
	const found = new Map<string, any>();
	for (const group of (snapshot?.definition?.sharedGroupedTransforms ??
		[]) as any[]) {
		const id = group?.definition?.id ?? group?.id;
		if (typeof id === "string") found.set(id, group);
	}
	return found;
};

const transformChanges = (
	before: Map<string, Record<string, unknown>>,
	after: Map<string, Record<string, unknown>>,
) => {
	const changes: unknown[] = [];
	for (const [id, transform] of after) {
		const previous = before.get(id);
		if (!previous)
			changes.push({
				type: "transformAdded",
				transformAdded: { instantiatedTransformId: id },
			});
		else if (JSON.stringify(previous) !== JSON.stringify(transform))
			changes.push({
				type: "transformModified",
				transformModified: {
					instantiatedTransformId: id,
					modifications: parameterChanges(previous, transform),
				},
			});
	}
	for (const id of before.keys())
		if (!after.has(id))
			changes.push({
				type: "transformDeleted",
				transformDeleted: { instantiatedTransformId: id },
			});
	return changes;
};

const innerTransforms = (group: unknown) => {
	const found = new Map<string, Record<string, unknown>>();
	const visit = (value: unknown) => {
		if (!value || typeof value !== "object") return;
		if (Array.isArray(value)) {
			for (const item of value) visit(item);
			return;
		}
		const record = value as Record<string, unknown>;
		if (typeof record.id === "string" && "transformId" in record)
			found.set(record.id, record);
		for (const item of Object.values(record)) visit(item);
	};
	visit(group);
	return found;
};

const diffSnapshots = (left?: Snapshot, right?: Snapshot) => {
	const beforeGroups = groupsOf(left);
	const afterGroups = groupsOf(right);
	const groupedTransformChanges: unknown[] = [];
	for (const [id, group] of afterGroups) {
		const previous = beforeGroups.get(id);
		if (!previous)
			groupedTransformChanges.push({
				type: "groupAdded",
				groupAdded: { transformId: id },
			});
		else if (JSON.stringify(previous) !== JSON.stringify(group))
			groupedTransformChanges.push({
				type: "groupModified",
				groupModified: {
					transformId: id,
					modifications: [
						{
							type: "innerTransformsModified",
							innerTransformsModified: transformChanges(
								innerTransforms(previous),
								innerTransforms(group),
							),
						},
					],
				},
			});
	}
	for (const id of beforeGroups.keys())
		if (!afterGroups.has(id))
			groupedTransformChanges.push({
				type: "groupDeleted",
				groupDeleted: { transformId: id },
			});
	return {
		instantiatedTransformChanges: transformChanges(
			transformIds(left),
			transformIds(right),
		),
		groupedTransformChanges,
	};
};

const triggerIds = new Set([
	"scheduledExecution",
	"whenObjectAddedToObjectSetExecutePerObject",
	"whenObjectInObjectSetModifiedExecutePerObject",
	"whenObjectRemovedFromObjectSetExecutePerObject",
	"runOnAllObjectsInObjectSet",
]);

const objectTriggerIds = new Set([...triggerIds].filter((id) => id !== "scheduledExecution"));

const withLambdaResults = (result: any): any => {
	if (result?.type === "error")
		return {
			type: "error",
			error: { lambdaParameterResults: {}, ...result.error },
		};
	return {
		type: "success",
		success: { lambdaParameterResults: {}, ...result?.success },
	};
};

const checkTrigger = (transform: any) => {
	const errors: unknown[] = [];
	const generic = (message: string) =>
		errors.push({ type: "generic", generic: { message } });
	if (!triggerIds.has(transform.transformId))
		errors.push({
			type: "transformNotFound",
			transformNotFound: { transformId: transform.transformId },
		});
	else if (transform.transformId === "scheduledExecution" || transform.transformId === "runOnAllObjectsInObjectSet") {
		const schedule = triggerSchedule(transform);
		if (!schedule) generic("Required argument \"cronExpression\" is missing");
		else
			try {
				nextRunTimes(schedule.cron, schedule.zone, 1, new Date());
			} catch {
				generic(`Invalid cron expression "${schedule.cron}"`);
			}
	}
	if (objectTriggerIds.has(transform.transformId) && transform.arguments?.objectSet == null)
		generic("Required argument \"objectSet\" is missing");
	return errors.length
		? { type: "error", error: { errors, children: {}, lambdaParameterResults: {} } }
		: { type: "success", success: { contracts: {}, warnings: [], children: {}, lambdaParameterResults: {} } };
};

const checkSnapshot = (snapshot: Snapshot | undefined) => {
	const entries = (snapshot?.definition?.triggerAndLogic ?? []) as any[];
	const groups = new Set<string>(groupsOf(snapshot).keys());
	for (const entry of entries)
		for (const group of entry?.logic?.groupedTransforms ?? [])
			if (typeof group?.definition?.id === "string") groups.add(group.definition.id);
	const logic = entries.flatMap((entry) => [
		...(entry?.logic?.instantiatedTransforms ?? []),
		...(entry?.fallback?.instantiatedTransform ? [entry.fallback.instantiatedTransform] : []),
	]).filter((transform: any) => typeof transform?.id === "string");
	const triggers = entries
		.map((entry) => entry?.trigger?.instantiatedTransform)
		.filter((transform: any) => typeof transform?.id === "string");
	const ids = new Set<string>([...logic, ...triggers].map((transform: any) => transform.id));
	const results: Record<string, any> = {};
	for (const transform of triggers) results[transform.id] = checkTrigger(transform);
	for (const transform of logic)
		results[transform.id] = withLambdaResults(checkTransform(transform, ids, groups));
	const failed = Object.values(results).some((result) => result.type === "error");
	if (!failed)
		return {
			result: {
				type: "success",
				success: {
					transforms: Object.fromEntries(
						Object.entries(results).map(([id, result]) => [id, result.success]),
					),
					targets: {},
					globalWarnings: [],
				},
			},
		};
	return {
		result: {
			type: "error",
			error: {
				transforms: results,
				targets: {},
				globalErrors: [],
				argumentErrors: [],
				globalWarnings: [],
			},
		},
	};
};

const worktreeResponse = (workflow: Workflow, id: string) => {
	const worktree = workflow.worktrees[id];
	if (!worktree) return null;
	return {
		...worktree,
		outputResources: { triggerResources: releasedTriggers(workflow) },
	};
};

const createWorkflow = async (input: {
	name?: string;
	parentFolder?: string;
	ontologyRids?: string[];
}, legacy = false) => {
	const rid = legacy
		? `ri.flow.main.workflow-edit.${crypto.randomUUID()}`
		: `ri.workflow-builder.main.workflow.${crypto.randomUUID()}`;
	const initial = makeCommit([], emptySnapshot(), "Initial commit");
	const workflow: Workflow = {
		rid,
		ontologyRids: input.ontologyRids?.length
			? input.ontologyRids
			: [defaultOntologyRid],
		createdBy: me.id,
		createdAt: now(),
		commits: { [initial.hash]: initial },
		branches: { [mainId]: initial.hash },
		worktrees: {},
		releases: {},
		pausedTriggers: {},
	};
	workflows.set(rid, workflow);
	resources.push({
		rid,
		name: input.name ?? "Untitled workflow",
		type: "workflow",
		parent: input.parentFolder ?? null,
		createdBy: me.id,
		createdAt: workflow.createdAt,
		updatedAt: workflow.createdAt,
	});
	scheduleFlush();
	await save();
	return workflow;
};

const metadataFor = (workflow: Workflow) => ({
	rid: workflow.rid,
	name: byRid(workflow.rid)?.name ?? "Untitled workflow",
	ontologyRids: workflow.ontologyRids,
	createdBy: workflow.createdBy,
	createdAt: workflow.createdAt,
});

const getWorkflow = (rid: string | undefined) =>
	rid ? workflows.get(rid) : undefined;

const legacyMetadata = (workflow: Workflow) => ({
	...metadataFor(workflow),
	ontologyRid: workflow.ontologyRids[0],
	sandboxes: Object.keys(workflow.legacy?.sandboxes ?? {}),
	publishedVersion: workflow.legacy?.published?.id,
});

const checkLegacyGraph = (graph?: LegacyGraph) => {
	const errors: string[] = [];
	if (!Array.isArray(graph?.nodes)) return { errors: ["Workflow must contain a nodes array"] };
	const ids = new Set<string>();
	for (const node of graph.nodes) {
		const id = (node as { id?: unknown } | null)?.id;
		if (typeof id !== "string" || !id) errors.push("Node is missing an id");
		else if (ids.has(id)) errors.push(`Duplicate node id: ${id}`);
		else ids.add(id);
	}
	return { errors };
};

const svc: Service = {
	name: "workflow-builder",
	prefix,
	handle: async ({ path, method, body, url }) => {
		const rest = path.slice(prefix.length).replace(/\/+$/, "");
		const segments = rest
			.split("/")
			.filter(Boolean)
			.map((segment) => decodeURIComponent(segment));
		if (segments[0] === "work-builder") {
			const input = method === "GET" ? {} : ((await body()) ?? {});
			const [, action, sandboxId] = segments;
			if (action === "create" && method === "POST") {
				const workflow = await createWorkflow({
					...input,
					ontologyRids: input.ontologyRid ? [input.ontologyRid] : input.ontologyRids,
				});
				const version: LegacyVersion = {
					id: crypto.randomUUID(),
					flow: input.workflow ?? { nodes: [] },
					createdAt: now(),
				};
				workflow.legacy = { sandboxes: { main: version } };
				await save();
				return json({
					workflowDetails: legacyMetadata(workflow),
					initialSandbox: { id: "main", version: version.id },
				});
			}
			if (action === "check" && method === "POST") {
				const graph = input.workflow ?? getWorkflow(input.workflowRid)?.legacy?.sandboxes[input.sandboxId ?? "main"]?.flow;
				return json(checkLegacyGraph(graph));
			}
			if (action === "publish" && method === "POST") {
				const workflow = getWorkflow(input.workflowRid);
				if (!workflow) return notFound(input.workflowRid);
				const version = workflow.legacy?.sandboxes[input.sandboxId ?? "main"];
				if (!version) return branchNotFound(workflow, input.sandboxId);
				if (input.currentVersionId && input.currentVersionId !== version.id)
					return error(409, "CONFLICT", "Default:Conflict");
				const check = checkLegacyGraph(version.flow);
				if (check.errors.length) return error(400, "INVALID_ARGUMENT", "Default:InvalidArgument", { errors: check.errors });
				workflow.legacy!.published = structuredClone(version);
				await save();
				return json({ versionDetails: version });
			}
			const workflow = getWorkflow(action);
			if (!workflow) return notFound(action);
			if (!sandboxId && method === "GET") return json({ workflowDetails: legacyMetadata(workflow) });
			const version = workflow.legacy?.sandboxes[sandboxId];
			if (!version) return branchNotFound(workflow, sandboxId);
			if (method === "POST") {
				if (input.currentVersionId !== version.id) return error(409, "CONFLICT", "Default:Conflict");
				if (!Array.isArray(input.workflow?.nodes)) return error(400, "INVALID_ARGUMENT", "Default:InvalidArgument");
				const next: LegacyVersion = { id: crypto.randomUUID(), flow: input.workflow, createdAt: now() };
				workflow.legacy!.sandboxes[sandboxId] = next;
				await save();
				return json({ versionDetails: next });
			}
			if (method === "GET") return json({
				workflowDetails: legacyMetadata(workflow),
				sandboxDetails: { id: sandboxId, version: version.id, workflowRid: workflow.rid },
				versionDetails: version,
			});
			return undefined;
		}
		if (segments[0] === "workflow-builder")
			return handleWriteMode(segments.slice(1), method, body, url);
		if (segments[0] !== "workflow") return undefined;
		const [, head, second, third] = segments;

		if (segments.length === 1 && method === "POST") {
			const workflow = await createWorkflow((await body()) ?? {});
			return json({ workflowMetadata: metadataFor(workflow) });
		}

		if (head === "transformations" && second === "all" && method === "POST") {
			const input = (await body()) ?? {};
			if (input.workflowRid && !getWorkflow(input.workflowRid)) return notFound(input.workflowRid);
			return json({
				allTransformDefinitions: logicTransforms,
				allExpressionDefinitions: [],
				allModelDefinitions: logicModelDefinitions(),
				allLogicalTypeDefinitions: [],
				allLlmToolSpecDefinitions: [],
			});
		}

		if (head === "diff" && second === "snapshots") {
			const input = (await body()) ?? {};
			return json({ definitionDiff: diffSnapshots(input.left, input.right) });
		}

		if (head === "execution-history") {
			const input = (await body()) ?? {};
			if (second === "executions") {
				const workflow = getWorkflow(input.workflowRid);
				const all = (workflow?.executions ?? []).filter(
					(execution) => execution.triggerId === input.triggerId,
				);
				const offset = Number(input.pageToken ?? 0) || 0;
				const page = all.slice(offset, offset + executionPageSize);
				const more = offset + executionPageSize < all.length;
				return json({
					executions: page,
					...(more ? { nextPageToken: String(offset + executionPageSize) } : {}),
				});
			}
			if (second === "execution-details") {
				const workflow = getWorkflow(input.workflowRid);
				const found = workflow?.executions?.find(
					(execution) =>
						execution.observabilityMetadata.foundryTraceId ===
						input.foundryTraceId,
				);
				return json(
					found
						? {
								logicExecutionId:
									found.observabilityMetadata.logicExecutionId.available,
							}
						: {},
				);
			}
			if (second === "logs" && method === "PUT") {
				const workflow = getWorkflow(input.workflowRid);
				const run = workflow?.executions?.find((execution) =>
					(!input.triggerId || execution.triggerId === input.triggerId) &&
					(execution.id === input.executionId ||
						execution.observabilityMetadata.foundryTraceId === input.foundryTraceId ||
						execution.observabilityMetadata.logicExecutionId.available === input.logicExecutionId),
				);
				if (!run) return json({ logs: [] });
				const outcome = run.status;
				return json({ logs: [
					{ timestamp: run.startTime, level: "INFO", message: `Started trigger ${run.triggerId}` },
					...(outcome.type === "success"
						? [{ timestamp: outcome.success.endTime, level: "INFO", message: "Workflow completed" }]
						: outcome.failure.errorDetails.map(({ safeMessage }) => ({ timestamp: outcome.failure.endTime, level: "ERROR", message: safeMessage }))),
				] });
			}
			if (second === "latest-object-runs") {
				const since = Date.parse(input.startTime ?? "");
				const latest = new Map<string, Execution>();
				for (const execution of getWorkflow(input.workflowRid)?.executions ?? []) {
					if (!execution.objectRid || execution.triggerId !== input.triggerId) continue;
					if (!Number.isNaN(since) && Date.parse(execution.startTime) < since) continue;
					const seen = latest.get(execution.objectRid);
					if (seen && seen.startTime >= execution.startTime) continue;
					latest.set(execution.objectRid, execution);
				}
				return json({
					objects: [...latest.values()].map((execution) => ({
						objectRid: execution.objectRid,
						status: execution.status.type === "success" ? "SUCCESS" : "FAILURE",
						executionId: execution.id,
						startTime: execution.startTime,
					})),
				});
			}
			return undefined;
		}

		if (head === "migrate" && method === "POST") {
			const input = (await body()) ?? {};
			const source = getWorkflow(input.workflowRid);
			if (!source) return notFound(input.workflowRid);
			const legacy = source.legacy?.sandboxes[input.sandboxId ?? "main"];
			if (!legacy) return branchNotFound(source, input.sandboxId ?? "main");
			const snapshot = emptySnapshot();
			snapshot.display.nodes = legacy.flow.nodes;
			const commit = makeCommit([source.branches[mainId]], snapshot, input.message ?? "Migrate legacy workflow");
			source.commits[commit.hash] = commit;
			source.branches[mainId] = commit.hash;
			await save();
			return json({ workflowMetadata: metadataFor(source), data: commitData(source, commit) });
		}

		if (head === "release" && second === "resources" && method === "POST") {
			const input = (await body()) ?? {};
			const mappings = (Array.isArray(input.queries) ? input.queries : []).flatMap((query: { resource?: unknown } | null) => {
				const requested = stringsIn(query?.resource);
				for (const workflow of workflows.values()) {
					const release = latestRelease(workflow);
					if (!release) continue;
					const monitors = Object.values(releasedTriggers(workflow)).flat().map((entry) => entry.monitor);
					if (requested.some((rid) => rid === workflow.rid || monitors.includes(rid)))
						return [{ workflowRid: workflow.rid, commitHash: release.commitHash, version: release.version }];
				}
				return [];
			});
			return json({ mappings });
		}

		if (head === "checks") {
			const workflow = getWorkflow(second);
			if (!workflow) return second ? notFound(second) : undefined;
			if (third !== "check" && third !== "check-releasable") return undefined;
			const input = (await body()) ?? {};
			const id = branchId(input.branch);
			const snapshot =
				third === "check"
					? (input.snapshot ??
						workflow.worktrees[id]?.snapshot ??
						headOf(workflow, id)?.snapshot)
					: headOf(workflow, id)?.snapshot;
			return json(checkSnapshot(snapshot));
		}

		if (head === "operator") {
			const workflow = getWorkflow(second);
			if (!workflow) return second ? notFound(second) : undefined;
			if (third !== "pause-trigger") return undefined;
			const input = (await body()) ?? {};
			workflow.pausedTriggers[input.triggerId] = Boolean(input.paused);
			await save();
			return json({});
		}

		if (head === "worktree") {
			const workflow = getWorkflow(second);
			if (!workflow) return second ? notFound(second) : undefined;
			const input = (await body()) ?? {};
			const id = branchId(input.branch);
			if (!third) return json(worktreeResponse(workflow, id));
			if (third === "clear") {
				delete workflow.worktrees[id];
				await save();
				return json({});
			}
			if (third !== "set") return undefined;
			const existing = workflow.worktrees[id];
			if (existing && input.previousWorktreeVersion !== existing.worktreeVersion)
				return error(
					409,
					"CONFLICT",
					"WorkflowBuilder:WorktreeVersionConflict",
					{ workflowRid: workflow.rid },
				);
			const worktree: Worktree = {
				baseCommit: input.baseCommit ?? workflow.branches[id],
				snapshot: input.snapshot,
				worktreeVersion: crypto.randomUUID(),
				savedAt: now(),
			};
			workflow.worktrees[id] = worktree;
			await save();
			return json({
				worktreeVersion: worktree.worktreeVersion,
				savedAt: worktree.savedAt,
			});
		}

		if (head === "release") {
			const input = method === "GET" ? {} : ((await body()) ?? {});
			const isLatest = second === "latestVersion";
			const isAsync = second === "async";
			const rid = isLatest || isAsync ? third : second;
			const workflow = getWorkflow(rid);
			if (!workflow) return rid ? notFound(rid) : undefined;
			if (isLatest) {
				const latest = latestVersion(Object.values(workflow.releases));
				return json(latest ? { latestVersion: latest } : {});
			}
			if (method === "GET") {
				const release = workflow.releases[segments[3] ?? ""];
				if (!release)
					return error(404, "NOT_FOUND", "Default:NotFound", {
						workflowRid: workflow.rid,
						version: segments[3],
					});
				return json({ release: releaseView(release) });
			}
			const id = branchId(input.branch);
			const tip = headOf(workflow, id);
			if (!tip) return branchNotFound(workflow, id);
			if (input.expectedHead && input.expectedHead !== tip.hash)
				return error(409, "CONFLICT", "WorkflowBuilder:BranchHeadMoved", {
					workflowRid: workflow.rid,
				});
			const version = String(input.version ?? "0.0.1");
			if (workflow.releases[version])
				return error(
					409,
					"CONFLICT",
					"Default:Conflict",
					{ workflowRid: workflow.rid, version },
				);
			const release: Release = {
				version,
				commitHash: tip.hash,
				createdAt: now(),
			};
			workflow.releases[version] = release;
			workflow.lastTick = release.createdAt;
			tip.tag = version;
			tip.tagOutcome = "SUCCESS";
			await save();
			return json({ release: releaseView(release) });
		}

		const workflow = getWorkflow(head);
		if (!workflow) return head ? notFound(head) : undefined;

		if (segments.length === 2 && method === "GET")
			return json({ workflowMetadata: metadataFor(workflow) });

		if (second === "branches" && method === "GET")
			return json({
				branches: Object.keys(workflow.branches).map((id) =>
					branchData(workflow, id),
				),
				nextPageToken: null,
			});

		if (second === "merge-base" && method === "POST") {
			const input = (await body()) ?? {};
			const left = resolveCommit(workflow, locatorHash(workflow, input.left));
			const right = resolveCommit(workflow, locatorHash(workflow, input.right));
			if (!left || !right) return branchNotFound(workflow, "merge-base");
			return json({
				mergeBase: mergeBase(workflow, left.hash, right.hash),
				leftCommit: left.hash,
				rightCommit: right.hash,
			});
		}

		if (second === "branchMetadata" && method === "POST") {
			const input = (await body()) ?? {};
			const id = branchId(input.branch);
			if (!workflow.branches[id]) return branchNotFound(workflow, id);
			return json({ data: branchData(workflow, id) });
		}

		if (second === "branch" && method === "POST") {
			const input = (await body()) ?? {};
			if (!third) {
				const id = branchId(input.branch);
				if (!workflow.branches[id]) {
					const decision = await authorize(workflow.rid, WRITE);
					if (!decision.allowed) return deniedResponse(decision);
					workflow.branches[id] = workflow.branches[mainId];
					await save();
				}
				const tip = headOf(workflow, id) as Commit;
				return json({
					data: { branch: branchData(workflow, id), headCommit: commitData(workflow, tip) },
				});
			}
			if (third === "create") {
				const id =
					input.branch?.type === "branch" && input.branch.branch
						? String(input.branch.branch)
						: crypto.randomUUID();
				const source = branchId(input.from ?? input.fromBranch);
				if (workflow.branches[id]) return error(409, "CONFLICT", "Default:Conflict");
				if (!headOf(workflow, source)) return branchNotFound(workflow, source);
				workflow.branches[id] = workflow.branches[source];
				await save();
				return json({ data: branchData(workflow, id) });
			}
			if (third === "commit" || third === "rebase" || third === "merge") {
				const id = branchId(input.branch);
				const current = workflow.branches[id];
				if (!current) return branchNotFound(workflow, id);
				if (input.expectedHead && input.expectedHead !== current)
					return error(409, "CONFLICT", "WorkflowBuilder:BranchHeadMoved", {
						workflowRid: workflow.rid,
						branch: id,
					});
				const parents = [current];
				if (third !== "commit") {
					const onto =
						input.onto ?? workflow.branches[branchId(input.ontoBranch)];
					if (!onto || !Object.hasOwn(workflow.commits, onto))
						return commitNotFound(workflow, onto ?? "");
					if (onto !== current) parents.push(onto);
				}
				const commit = makeCommit(
					parents,
					input.snapshot ?? workflow.commits[current].snapshot,
					input.message ?? "",
				);
				workflow.commits[commit.hash] = commit;
				workflow.branches[id] = commit.hash;
				delete workflow.worktrees[id];
				const record = byRid(workflow.rid);
				if (record) {
					record.updatedAt = commit.attribution.time;
					scheduleFlush();
				}
				await save();
				return json({
					data: { branch: branchData(workflow, id), headCommit: commitData(workflow, commit) },
				});
			}
			return undefined;
		}

		if (second === "commit" && third && method === "GET") {
			const action = segments[4];
			if (action === "history") {
				const start = resolveCommit(workflow, third);
				if (!start) return commitNotFound(workflow, third);
				const taggedOnly =
					url.searchParams.get("filter") === "TAGGED_COMMITS_ONLY";
				const size = Number(url.searchParams.get("pageSize")) || 20;
				const offset = Number(url.searchParams.get("pageToken")) || 0;
				const all = [...ancestors(workflow, start.hash)]
					.map((hash) => workflow.commits[hash])
					.filter((commit) => !taggedOnly || commit.tag != null)
					.sort((a, b) => b.attribution.time.localeCompare(a.attribution.time));
				return json({
					commits: all.slice(offset, offset + size).map(metadataOf),
					nextPageToken:
						offset + size < all.length ? String(offset + size) : null,
				});
			}
			const commit = workflow.commits[third];
			if (!commit) return commitNotFound(workflow, third);
			if (action === "metadata") return json({ data: metadataOf(commit) });
			if (!action) return json({ data: commitData(workflow, commit) });
		}

		return undefined;
	},
};

const legacySandbox = (workflow: Workflow, id: string) => {
	const commit = headOf(workflow, id);
	return {
		sandboxDetails: { id, workflowRid: workflow.rid, version: commit.hash },
		versionDetails: {
			id: commit.hash,
			graph: commit.snapshot.graph ?? { nodes: [], edges: [] },
			snapshot: commit.snapshot,
		},
	};
};

export const handleWriteMode = async (
	segments: string[],
	method: string,
	body: () => Promise<any>,
	url: URL,
) => {
	const [head, second, third, fourth] = segments;
	if (head === "create" && segments.length === 1 && method === "POST") {
		const workflow = await createWorkflow((await body()) ?? {}, true);
		return json({ workflowDetails: { ...metadataFor(workflow), sandboxes: [mainId] } });
	}
	if (method === "POST" && segments.length === 1 && (
		head === "publish" || head === "latestObjectRunForWhenNode" ||
		head === "latestObjectRunForWhenNodeByVersion"
	)) {
		const input = (await body()) ?? {};
		const workflow = getWorkflow(input.workflowRid);
		if (!workflow) return notFound(String(input.workflowRid ?? ""));
		if (head !== "publish") {
			const version = input.versionId
				? resolveCommit(workflow, input.versionId) ??
					workflow.commits[workflow.releases[input.versionId]?.commitHash]
				: undefined;
			if (head.endsWith("ByVersion") && !version)
				return commitNotFound(workflow, String(input.versionId ?? ""));
			const since = Date.parse(input.startTime ?? "");
			const latest = new Map<string, Execution>();
			for (const execution of workflow.executions ?? []) {
				if (!execution.objectRid || execution.triggerId !== input.whenNodeId) continue;
				if (version && execution.versionId !== version.hash) continue;
				if (!Number.isNaN(since) && Date.parse(execution.startTime) < since) continue;
				if (input.objectRids && !input.objectRids.includes(execution.objectRid)) continue;
				const previous = latest.get(execution.objectRid);
				if (previous && previous.startTime >= execution.startTime) continue;
				latest.set(execution.objectRid, execution);
			}
			return json({ objects: [...latest.values()].map((execution) => ({
				objectRid: execution.objectRid,
				status: execution.status.type === "success" ? "SUCCESS" : "FAILURE",
				executionId: execution.id,
				startTime: execution.startTime,
				versionId: execution.versionId,
			})) });
		}
		const id = input.sandboxId ?? mainId;
		const tip = headOf(workflow, id);
		if (!tip) return branchNotFound(workflow, id);
		if (input.versionId && input.versionId !== tip.hash)
			return error(409, "CONFLICT", "WorkflowBuilder:BranchHeadMoved", { workflowRid: workflow.rid });
		const version = String(input.version ?? `0.0.${Object.keys(workflow.releases).length + 1}`);
		if (workflow.releases[version])
			return error(409, "CONFLICT", "Default:Conflict", { version });
		const release = { version, commitHash: tip.hash, createdAt: now() };
		workflow.releases[version] = release;
		workflow.lastTick = release.createdAt;
		tip.tag = version;
		tip.tagOutcome = "SUCCESS";
		await save();
		return json({ versionId: tip.hash, release: releaseView(release) });
	}
	const workflow = getWorkflow(head);
	if (!workflow) return head ? notFound(head) : undefined;
	if (segments.length === 1 && method === "GET")
		return json({ workflowDetails: { ...metadataFor(workflow), sandboxes: Object.keys(workflow.branches) } });
	if (second === "versions" && fourth === "history" && segments.length === 4 && method === "GET") {
		const start = resolveCommit(workflow, third) ?? workflow.commits[workflow.releases[third]?.commitHash];
		if (!start) return commitNotFound(workflow, third);
		const size = Math.min(100, Math.max(1, Number(url.searchParams.get("pageSize")) || 20));
		const offset = Math.max(0, Number(url.searchParams.get("pageToken")) || 0);
		const all: Commit[] = [];
		const queue = [start.hash];
		const visited = new Set<string>();
		while (queue.length) {
			const hash = queue.shift() as string;
			if (visited.has(hash)) continue;
			visited.add(hash);
			const commit = workflow.commits[hash];
			if (!commit) continue;
			all.push(commit);
			queue.push(...commit.parentHashes);
		}
		return json({ versions: all.slice(offset, offset + size).map((commit) => ({ id: commit.hash, ...metadataOf(commit) })), 
			nextPageToken: offset + size < all.length ? String(offset + size) : null });
	}
	if (second === "when" && segments.length === 2 && method === "POST") {
		const id = crypto.randomUUID();
		workflow.reservedWhenNodes ??= [];
		workflow.reservedWhenNodes.push(id);
		await save();
		return json({ whenNodeId: id });
	}
	if (segments.length !== 2 || !second) return undefined;
	if (method === "GET") {
		if (!workflow.branches[second]) return branchNotFound(workflow, second);
		return json(legacySandbox(workflow, second));
	}
	if (method !== "POST") return undefined;
	const input = (await body()) ?? {};
	const snapshot = input.snapshot;
	const validSnapshot = snapshot &&
		Array.isArray(snapshot.definition?.triggerAndLogic) &&
		Array.isArray(snapshot.definition?.sharedGroupedTransforms) &&
		snapshot.definition?.arguments && typeof snapshot.definition.arguments === "object" &&
		!Array.isArray(snapshot.definition.arguments) &&
		Array.isArray(snapshot.display?.nodes) && Array.isArray(snapshot.display?.watchlists);
	if ((snapshot != null && !validSnapshot) || (!validSnapshot && !Array.isArray(input.graph?.nodes)))
		return error(400, "INVALID_ARGUMENT", "Default:InvalidArgument", { field: "snapshot or graph" });
	const current = workflow.branches[second] ?? workflow.branches[mainId];
	if (input.expectedHead && input.expectedHead !== current)
		return error(409, "CONFLICT", "WorkflowBuilder:BranchHeadMoved", { workflowRid: workflow.rid });
	const commit = makeCommit([current], {
		...(input.snapshot ?? workflow.commits[current].snapshot),
		...(input.graph ? { graph: input.graph } : {}),
	}, input.message ?? "");
	workflow.commits[commit.hash] = commit;
	workflow.branches[second] = commit.hash;
	delete workflow.worktrees[second];
	const resource = byRid(workflow.rid);
	if (resource) {
		resource.updatedAt = commit.attribution.time;
		scheduleFlush();
	}
	await save();
	return json(legacySandbox(workflow, second));
};

const executionPageSize = 20;

const triggerSchedule = (transform: Transform) => {
	if (transform.transformId !== "scheduledExecution" && transform.transformId !== "runOnAllObjectsInObjectSet") return undefined;
	const cron = (transform.arguments.cronExpression as Value | undefined)
		?.primitive?.literal?.string?.value;
	const zone = (transform.arguments.timeZone as any)?.primitive?.timeZone
		?.timeZoneId;
	if (typeof cron !== "string") return undefined;
	return { cron, zone: typeof zone === "string" ? zone : "UTC" };
};

const describeFailure = (result: any) => {
	if (result?.type === "success") return [];
	const check = result?.notExecutable?.checkError ?? {};
	const messages: string[] = [];
	for (const warning of check.globalWarnings ?? [])
		if (warning?.generic?.message) messages.push(warning.generic.message);
	for (const error of check.argumentErrors ?? [])
		messages.push(
			`Missing parameter ${error?.parameter?.parameterId ?? "unknown"}`,
		);
	for (const [id, entry] of Object.entries<any>(check.transforms ?? {}))
		for (const item of entry?.error?.errors ?? [])
			messages.push(
				`${id}: ${item?.generic?.message ?? item?.type ?? "transform error"}`,
			);
	return messages.length ? messages : ["Workflow logic is not executable"];
};

const asTransforms = (list: unknown): Transform[] =>
	((Array.isArray(list) ? list : []) as any[])
		.filter((transform) => transform?.transformId)
		.map((transform) => ({
			id: transform.id,
			transformId: transform.transformId,
			arguments: transform.arguments ?? {},
		}));

const bindExternalOutputs = (value: unknown, local: Set<string>): any => {
	if (Array.isArray(value))
		return value.map((item) => bindExternalOutputs(item, local));
	if (!value || typeof value !== "object") return value;
	const record = value as Record<string, any>;
	if (
		record.type === "transformOutput" &&
		record.transformOutput &&
		!local.has(record.transformOutput.id)
	)
		return {
			type: "reference",
			reference: {
				parameterId: record.transformOutput.parameterId,
				...(record.transformOutput.path
					? { path: record.transformOutput.path }
					: {}),
			},
		};
	return Object.fromEntries(
		Object.entries(record).map(([key, item]) => [
			key,
			bindExternalOutputs(item, local),
		]),
	);
};

const runLogic = async (
	transforms: Transform[],
	groups: unknown[],
	output: { id?: string; parameter?: string } | undefined,
	inputs: Record<string, Value>,
	executionId: string,
) => {
	if (!transforms.length) return [];
	const local = new Set([
		...innerTransforms(transforms).keys(),
		...innerTransforms(groups).keys(),
	]);
	const target = output ?? {
		id: transforms[transforms.length - 1]?.id,
		parameter: "output",
	};
	const fn: LogicFunction = {
		definition: { id: executionId, arguments: {} },
		implementation: {
			transforms: bindExternalOutputs(transforms, local),
			groupedTransforms: groups as LogicFunction["implementation"]["groupedTransforms"],
			outputs: {
				type: "single",
				single: {
					instantiatedTransformId: String(target.id),
					outputParameterId: String(target.parameter),
				},
			},
		},
	};
	try {
		return describeFailure(await executeLogic(fn, inputs));
	} catch (cause) {
		return [cause instanceof Error ? cause.message : String(cause)];
	}
};

type TriggerObject = {
	objectType: string;
	primaryKey: string;
	objectRid?: string;
	properties: Record<string, unknown>;
};

const runTrigger = async (
	workflow: Workflow,
	entry: any,
	sharedGroups: unknown[] = [],
	object?: TriggerObject,
): Promise<Execution> => {
	const startTime = new Date();
	const executionId = crypto.randomUUID();
	const triggerEventId = crypto.randomUUID();
	const triggerId = entry.trigger.instantiatedTransform.id;
	const groups = [...sharedGroups, ...(entry.logic?.innerGroupedTransforms ?? [])];
	const objectInput: Record<string, Value> = object
		? { object: fromPlain(object) }
		: {};
	let failures = await runLogic(
		asTransforms(entry.logic?.instantiatedTransforms),
		groups,
		entry.output,
		objectInput,
		executionId,
	);
	const fallback = entry.fallback?.instantiatedTransform;
	if (failures.length && fallback?.transformId) {
		const fallbackFailures = await runLogic(
			asTransforms([fallback]),
			[...groups, ...(entry.fallback.innerGroupedTransforms ?? [])],
			{ id: fallback.id, parameter: "output" },
			{
				...objectInput,
				...(object ? { fallbackObject: fromPlain(object) } : {}),
				failureMessage: fromPlain(failures.join("\n")),
				eventId: fromPlain(triggerEventId),
				monitorRid: fromPlain(monitorRidOf(workflow.rid, triggerId)),
			},
			executionId,
		);
		failures = [
			...failures,
			...fallbackFailures.map((message) => `fallback: ${message}`),
		];
	}
	const endTime = now();
	return {
		id: executionId,
		triggerId,
		branchRid: mainId,
		versionId: latestRelease(workflow)?.commitHash,
		startTime: startTime.toISOString(),
		...(object?.objectRid ? { objectRid: object.objectRid } : {}),
		status: failures.length
			? {
					type: "failure",
					failure: {
						endTime,
						errorDetails: failures.map((message) => ({
							safeMessage: message,
							unsafeMessage: message,
						})),
					},
				}
			: { type: "success", success: { endTime } },
		observabilityMetadata: {
			triggerEventId,
			foundryTraceId: crypto.randomUUID(),
			logicExecutionId: { type: "available", available: executionId },
			triggeredBy: workflow.rid,
		},
	};
};

const actorOf = async (workflow: Workflow): Promise<CurrentUser | undefined> => {
	const account = await getUser(workflow.createdBy);
	if (account) return account.status === "active" ? asCurrent(account) : undefined;
	return workflow.createdBy === LEGACY_USER_ID ? fallbackUser : undefined;
};

const asActor = async <T>(workflow: Workflow, work: () => Promise<T>) => {
	const actor = await actorOf(workflow);
	if (!actor) return undefined;
	return userContext.run(actor, work);
};

const latestRelease = (workflow: Workflow) => {
	const version = latestVersion(Object.values(workflow.releases));
	return version ? workflow.releases[version] : undefined;
};

const releasedSnapshot = (workflow: Workflow) => {
	const release = latestRelease(workflow);
	return release ? workflow.commits[release.commitHash]?.snapshot : undefined;
};

const record = (workflow: Workflow, execution: Execution) => {
	workflow.executions = [execution, ...(workflow.executions ?? [])].slice(
		0,
		500,
	);
};

const stringsIn = (value: unknown, found: string[] = []): string[] => {
	if (typeof value === "string") found.push(value);
	else if (Array.isArray(value)) for (const item of value) stringsIn(item, found);
	else if (value && typeof value === "object")
		for (const item of Object.values(value)) stringsIn(item, found);
	return found;
};

const namedType = (value: unknown): string | undefined => {
	if (Array.isArray(value)) return value.map(namedType).find(Boolean);
	if (!value || typeof value !== "object") return undefined;
	for (const [key, item] of Object.entries(value)) {
		if (/^objectType(Id|ApiName)?$/.test(key) && typeof item === "string")
			return item;
		const found = namedType(item);
		if (found) return found;
	}
	return undefined;
};

const objectSetType = (argument: unknown) => {
	const strings = stringsIn(argument);
	return {
		matches: (typeId: string, typeRid: string) =>
			strings.includes(typeId) || strings.includes(typeRid),
		typeId:
			namedType(argument) ??
			strings.find((value) => value.includes(".object-type.")),
	};
};

const propertyFilterMatches = (transform: any, changed: string[]) => {
	const mode = stringsIn(transform.arguments?.propertiesModifiedType).find(
		(value) => value.endsWith("_properties_modified"),
	);
	const properties = stringsIn(transform.arguments?.properties);
	if (!mode || mode === "any_properties_modified" || !properties.length)
		return changed.length > 0;
	if (mode === "some_properties_modified")
		return changed.some((name) => properties.includes(name));
	return changed.some((name) => !properties.includes(name));
};

const editTriggers: Record<ObjectEdit["kind"], string> = {
	create: "whenObjectAddedToObjectSetExecutePerObject",
	modify: "whenObjectInObjectSetModifiedExecutePerObject",
	delete: "whenObjectRemovedFromObjectSetExecutePerObject",
};

export const handleObjectEdit = async (edit: ObjectEdit) => {
	if (edit.origin?.some((origin) => origin.startsWith("workflow:"))) return;
	let changed = false;
	for (const workflow of workflows.values()) {
		const snapshot = releasedSnapshot(workflow);
		if (!snapshot) continue;
		for (const entry of snapshot.definition.triggerAndLogic as any[]) {
			const transform = entry?.trigger?.instantiatedTransform;
			if (!transform || workflow.pausedTriggers[transform.id]) continue;
			if (transform.transformId !== editTriggers[edit.kind]) continue;
			if (!objectSetType(transform.arguments?.objectSet).matches(edit.typeId, edit.typeRid))
				continue;
			if (
				edit.kind === "modify" &&
				!propertyFilterMatches(transform, changedProperties(edit))
			)
				continue;
			const execution = await asActor(workflow, () =>
				withEditOrigin(`workflow:${workflow.rid}`, () =>
					runTrigger(workflow, entry, snapshot.definition.sharedGroupedTransforms, {
						objectType: edit.typeId,
						primaryKey: edit.primaryKey,
						objectRid: edit.objectRid,
						properties: (edit.after ?? edit.before ?? {}) as Record<string, unknown>,
					}),
				),
			);
			if (!execution) continue;
			record(workflow, execution);
			changed = true;
		}
	}
	if (changed) await save();
};

onObjectEdit(handleObjectEdit);

const allObjectsLimit = 100;

export const tickWorkflows = async (
	at = new Date(),
	host: Pick<LogicHost, "loadObjects"> = defaultLogicHost,
) => {
	let changed = false;
	for (const workflow of workflows.values()) {
		const since = new Date(workflow.lastTick ?? at.toISOString());
		workflow.lastTick = at.toISOString();
		const snapshot = releasedSnapshot(workflow);
		if (!snapshot) continue;
		for (const entry of snapshot.definition.triggerAndLogic as any[]) {
			const transform = entry?.trigger?.instantiatedTransform;
			if (!transform || workflow.pausedTriggers[transform.id]) continue;
			const schedule = triggerSchedule(transform);
			if (!schedule) continue;
			let due: Date | undefined;
			try {
				due = nextRunTimes(schedule.cron, schedule.zone, 1, since)[0];
			} catch {
				continue;
			}
			if (!due || due.getTime() > at.getTime()) continue;
			const shared = snapshot.definition.sharedGroupedTransforms;
			if (transform.transformId === "scheduledExecution") {
				const execution = await asActor(workflow, () => runTrigger(workflow, entry, shared));
				if (execution) record(workflow, execution);
				changed = true;
				continue;
			}
			const objectType = objectSetType(transform.arguments?.objectSet).typeId;
			if (!objectType) continue;
			const objects =
				(await asActor(workflow, () =>
					host
						.loadObjects({ objectType, filters: [], limit: allObjectsLimit })
						.catch(() => []),
				)) ?? [];
			for (const object of objects) {
				const execution = await asActor(workflow, () =>
					withEditOrigin(`workflow:${workflow.rid}`, () =>
						runTrigger(workflow, entry, shared, object),
					),
				);
				if (execution) record(workflow, execution);
			}
			changed = true;
		}
	}
	if (changed) await save();
};

setInterval(() => void tickWorkflows(), 15_000).unref();

const releaseView = (release: Release) => ({
	version: release.version,
	commitHash: release.commitHash,
	createdAt: release.createdAt,
	status: { type: "succeeded", succeeded: {} },
});

const locatorHash = (
	workflow: Workflow,
	reference: { type?: string; branch?: Locator; commit?: string } | undefined,
) => {
	if (reference?.type === "commit") return reference.commit ?? "";
	return workflow.branches[branchId(reference?.branch)] ?? "";
};

const branchNotFound = (workflow: Workflow, id: string) =>
	error(404, "NOT_FOUND", "Default:NotFound", {
		workflowRid: workflow.rid,
		branch: id,
	});

const commitNotFound = (workflow: Workflow, hash: string) =>
	error(404, "NOT_FOUND", "Default:NotFound", {
		workflowRid: workflow.rid,
		commitHash: hash,
	});

export default svc;
