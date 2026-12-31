import { kvGet, kvSet } from "../db";
import { authorize, deniedResponse, READ, readabilityFor, writableSet, WRITE } from "../lib/access";
import { currentUser } from "../lib/current-user";
import {
	branches,
	byRid,
	datasetSources,
	files,
	me,
	org,
	principals,
	resources,
	scheduleFlush,
	schemas,
	transactions,
} from "../lib/store";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { type Ctx, json, type Service } from "../router";
import { trashedRids } from "./compass";

export type DeletionStatus =
	| "INITIALIZING"
	| "WAITING_FOR_APPROVAL"
	| "NOT_STARTED"
	| "IN_PROGRESS"
	| "ITERATION_COMPLETE"
	| "COMPLETE"
	| "REJECTED"
	| "REJECTED_REVERTING";

type DeletionSeed =
	| { type: "project"; project: string }
	| { type: "compassNamespace"; compassNamespace: string }
	| { type: "organization"; organization: string }
	| { type: "enrollment"; enrollment: string };

type DeletionTransition =
	| { type: "approved"; approved: { time: string; user: string } }
	| { type: "started"; started: { time: string; user: string } }
	| {
			type: "iterationCompleted";
			iterationCompleted: { time: string; user: string };
	  }
	| { type: "completed"; completed: { time: string; user: string } }
	| {
			type: "rejected";
			rejected: { time: string; user: string; reason: string };
	  };

const INITIALIZED_RESOURCE_TYPES = [
	"ENROLLMENT",
	"ORGANIZATION",
	"NAMESPACE",
	"PROJECT",
	"HOME_FOLDER",
	"USER",
	"COMPASS_RESOURCE",
	"GOTHAM_ARTIFACT",
	"APOLLO_SPACE",
	"APOLLO_NAMESPACE",
	"APOLLO_ENVIRONMENT",
	"APOLLO_PRODUCT",
];

type DeletionContext = {
	rid: string;
	deletionContextRid: string;
	name: string;
	description: string;
	seed: DeletionSeed;
	status: DeletionStatus;
	creator: string;
	creationTime: string;
	createdBy: string;
	createdAt: string;
	initializedResourceTypes: string[];
	useApprovalsService: boolean;
	approvalsTaskRid?: string;
	transitions: DeletionTransition[];
	rejectionReason?: unknown;
	execution?: Execution;
};

const ACTIVE_STATUSES = new Set<DeletionStatus>([
	"INITIALIZING",
	"WAITING_FOR_APPROVAL",
	"NOT_STARTED",
	"IN_PROGRESS",
	"ITERATION_COMPLETE",
	"REJECTED_REVERTING",
]);

const CLOSED_STATUSES = new Set<DeletionStatus>(["COMPLETE", "REJECTED"]);

const collectTreeRids = (rootRid: string): Set<string> => {
	const included = new Set([rootRid]);
	let previousSize = 0;
	while (previousSize !== included.size) {
		previousSize = included.size;
		for (const resource of resources) {
			if (resource.parent && included.has(resource.parent))
				included.add(resource.rid);
		}
	}
	return included;
};

type RemovalCounts = {
	resources: number;
	transactions: number;
	files: number;
};

type Execution = {
	startedAt: string;
	completedAt: string | null;
	counts: RemovalCounts;
	bytesFreed: number;
};

const removeResourcesByRids = async (toRemove: Set<string>) => {
	const counts: RemovalCounts = { resources: 0, transactions: 0, files: 0 };
	let bytesFreed = 0;
	for (let i = resources.length - 1; i >= 0; i--) {
		if (toRemove.has(resources[i].rid)) {
			resources.splice(i, 1);
			counts.resources++;
		}
	}
	for (let i = branches.length - 1; i >= 0; i--) {
		if (toRemove.has(branches[i].datasetRid)) branches.splice(i, 1);
	}
	for (let i = transactions.length - 1; i >= 0; i--) {
		if (toRemove.has(transactions[i].datasetRid)) {
			transactions.splice(i, 1);
			counts.transactions++;
		}
	}
	for (let i = files.length - 1; i >= 0; i--) {
		if (toRemove.has(files[i].datasetRid)) {
			bytesFreed += files[i].sizeBytes;
			files.splice(i, 1);
			counts.files++;
		}
	}
	for (let i = schemas.length - 1; i >= 0; i--) {
		if (toRemove.has(schemas[i].datasetRid)) schemas.splice(i, 1);
	}
	for (let i = datasetSources.length - 1; i >= 0; i--) {
		if (toRemove.has(datasetSources[i].datasetRid)) datasetSources.splice(i, 1);
	}
	let trashChanged = false;
	for (const rid of toRemove) {
		if (trashedRids.delete(rid)) trashChanged = true;
	}
	if (trashChanged) await kvSet("compass", "trash", [...trashedRids]);
	scheduleFlush();
	return { counts, bytesFreed };
};

const homeNamespace = "ri.compass.main.folder.home";

const namespaceRidsOf = (seed: DeletionSeed) => {
	if (seed.type === "compassNamespace") return [seed.compassNamespace];
	return byRid(homeNamespace) ? [homeNamespace] : [];
};

const deletionTargets = (seed: DeletionSeed) => {
	if (seed.type === "project") return collectTreeRids(seed.project);
	if (seed.type !== "compassNamespace") return new Set<string>();
	const included = collectTreeRids(seed.compassNamespace);
	included.delete(homeNamespace);
	return included;
};

const emptyCounts = (): RemovalCounts => ({
	resources: 0,
	transactions: 0,
	files: 0,
});

const executionView = (context: DeletionContext) => ({
	rid: context.rid,
	status: context.status,
	counts: context.execution?.counts ?? emptyCounts(),
	bytesFreed: context.execution?.bytesFreed ?? 0,
	startedAt: context.execution?.startedAt ?? null,
	completedAt: context.execution?.completedAt ?? null,
});

const executeDeletion = async (context: DeletionContext, toRemove: Set<string>) => {
	const startedAt = new Date().toISOString();
	context.status = "IN_PROGRESS";
	context.execution = {
		startedAt,
		completedAt: null,
		counts: emptyCounts(),
		bytesFreed: 0,
	};
	try {
		const { counts, bytesFreed } = await removeResourcesByRids(toRemove);
		context.execution = {
			startedAt,
			completedAt: new Date().toISOString(),
			counts,
			bytesFreed,
		};
	} catch (error) {
		context.status = "NOT_STARTED";
		context.execution = undefined;
		throw error;
	}
};

const parseSeed = (
	raw: unknown,
): { seed?: DeletionSeed; notFoundError?: string } => {
	if (!raw || typeof raw !== "object") return {};
	const seed = raw as Record<string, unknown>;
	if (seed.type === "project" && typeof seed.project === "string") {
		const project = byRid(seed.project);
		if (project?.type !== "compass-project") {
			return { notFoundError: "DeletionContextService:ProjectNotFound" };
		}
		return { seed: { type: "project", project: project.rid } };
	}
	if (
		seed.type === "compassNamespace" &&
		typeof seed.compassNamespace === "string"
	) {
		const ns = byRid(seed.compassNamespace);
		if (!ns) {
			return { notFoundError: "DeletionContextService:NamespaceNotFound" };
		}
		return {
			seed: { type: "compassNamespace", compassNamespace: ns.rid },
		};
	}
	if (seed.type === "organization" && typeof seed.organization === "string") {
		if (seed.organization !== org.rid) {
			return { notFoundError: "DeletionContextService:OrganizationNotFound" };
		}
		return { seed: { type: "organization", organization: org.rid } };
	}
	if (seed.type === "enrollment" && typeof seed.enrollment === "string") {
		if (seed.enrollment !== enrollmentRid) {
			return { notFoundError: "DeletionContextService:EnrollmentNotFound" };
		}
		return { seed: { type: "enrollment", enrollment: enrollmentRid } };
	}
	return {};
};

const defaultContextName = (seed: DeletionSeed): string => {
	if (seed.type === "project") return byRid(seed.project)?.name ?? seed.project;
	if (seed.type === "compassNamespace")
		return byRid(seed.compassNamespace)?.name ?? seed.compassNamespace;
	if (seed.type === "organization") return org.name;
	return "fossantir";
};

const contexts = new Map<string, DeletionContext>(
	((await kvGet<DeletionContext[]>("deletion-coordinator", "contexts")) ?? []).map(
		(context) => [context.rid, context],
	),
);
const prefix = "/deletion-coordinator/api";

const seedTarget = (seed: DeletionSeed) => {
	if (seed.type === "project") return seed.project;
	if (seed.type === "compassNamespace") return seed.compassNamespace;
	return undefined;
};

const forbidden = () =>
	json(
		{ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" },
		{ status: 403 },
	);

const refuseSeed = async (seed: DeletionSeed, operation: string = WRITE) => {
	const target = seedTarget(seed);
	if (!target) return currentUser().isAdmin ? undefined : forbidden();
	const decision = await authorize(target, operation);
	return decision.allowed ? undefined : deniedResponse(decision);
};

const refuseContext = async (context: DeletionContext, operation: string) => {
	const target = seedTarget(context.seed);
	if (!target || byRid(target)) return refuseSeed(context.seed, operation);
	const user = currentUser();
	return user.isAdmin || user.id === context.creator ? undefined : forbidden();
};

const taskLinks = new Map<string, string>(
	[...contexts.values()].flatMap((context) =>
		context.approvalsTaskRid ? [[context.approvalsTaskRid, context.rid]] : [],
	),
);
const persist = () =>
	kvSet("deletion-coordinator", "contexts", [...contexts.values()]).catch(
		() => undefined,
	);
const contextOf = (rid: string) => {
	const linked = taskLinks.get(rid);
	return contexts.get(rid) ?? (linked ? contexts.get(linked) : undefined);
};

export const linkDeletionTask = (rid: string, taskRid: string) => {
	const context = contexts.get(rid);
	if (!context) return undefined;
	context.useApprovalsService = true;
	context.approvalsTaskRid = taskRid;
	taskLinks.set(taskRid, rid);
	persist();
	return context;
};

export const rejectDeletionContext = (rid: string, reason = "") => {
	const context = contexts.get(rid);
	if (!context || context.status !== "WAITING_FOR_APPROVAL") return undefined;
	context.status = "REJECTED";
	context.transitions.push({
		type: "rejected",
		rejected: { time: new Date().toISOString(), user: me.id, reason },
	});
	persist();
	return context;
};

export const approveDeletionContext = (rid: string) => {
	const context = contexts.get(rid);
	if (!context || context.status !== "WAITING_FOR_APPROVAL") return undefined;
	context.status = "NOT_STARTED";
	context.transitions.push({
		type: "approved",
		approved: { time: new Date().toISOString(), user: me.id },
	});
	persist();
	return context;
};

export default {
	name: "deletion-coordinator",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		if (path === "/deletion-contexts/feature-flags" && ctx.method === "GET") {
			const settings = await kvGet<{ featureFlags?: Record<string, boolean> }>(
				"workspace",
				"user-settings",
			);
			return json({ deletionContextView: settings?.featureFlags?.deletionContextView ?? true });
		}
		if (path === "/deletion-contexts" && ctx.method === "GET") {
			const statuses = ctx.url.searchParams
				.getAll("status")
				.flatMap((item) => item.split(","))
				.filter(Boolean);
			const types = ctx.url.searchParams
				.getAll("type")
				.flatMap((item) => item.split(","))
				.map((item) => item.toLowerCase().replaceAll("_", ""))
				.filter(Boolean);
			const pageSize = Number(ctx.url.searchParams.get("pageSize") ?? 100);
			const offset = Number(ctx.url.searchParams.get("nextPageToken") ?? 0);
			if (
				!Number.isInteger(pageSize) ||
				pageSize < 1 ||
				!Number.isInteger(offset) ||
				offset < 0
			) {
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "DeletionContextService:InvalidPagination",
					},
					{ status: 400 },
				);
			}
			const visible = new Map<string, boolean>();
			for (const value of contexts.values()) {
				visible.set(value.rid, !(await refuseContext(value, READ)));
			}
			const matches = [...contexts.values()].filter((value) => {
				if (!visible.get(value.rid)) return false;
				const statusMatch =
					statuses.length === 0 ||
					statuses.some((status) =>
						status === "active"
							? ACTIVE_STATUSES.has(value.status)
							: status === "closed"
								? CLOSED_STATUSES.has(value.status)
								: value.status === status,
					);
				const normalizedSeedType = value.seed.type
					.toLowerCase()
					.replaceAll("_", "");
				const typeMatch =
					types.length === 0 || types.includes(normalizedSeedType);
				return statusMatch && typeMatch;
			});
			const values = matches.slice(offset, offset + Math.min(pageSize, 1000));
			const next = offset + values.length;
			return json({
				contexts: values,
				values,
				nextPageToken: next < matches.length ? String(next) : null,
			});
		}
		if (
			(path === "/deletion-contexts" && ctx.method === "POST") ||
			(path === "/deletion-contexts/preview" && ctx.method === "PUT")
		) {
			const body = await ctx.body();
			const { seed, notFoundError } = parseSeed(body?.seed);
			if (notFoundError) {
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: notFoundError,
					},
					{ status: 404 },
				);
			}
			if (seed) {
				const refused = await refuseSeed(seed);
				if (refused) return refused;
			}
			const isCreate = path === "/deletion-contexts";
			if (
				!seed ||
				(isCreate && seed.type === "project" && typeof body?.name !== "string")
			) {
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "DeletionContextService:InvalidDeletionContext",
					},
					{ status: 400 },
				);
			}
			if (path.endsWith("/preview")) {
				const included = deletionTargets(seed);
				const readable = await readabilityFor();
				return json({
					seed,
					resources: resources.filter(({ rid }) => included.has(rid) && readable(rid)),
					namespaces: namespaceRidsOf(seed),
					organizations: [org.rid],
				});
			}
			const rid = `ri.deletion-coordinator.main.deletion-context.${crypto.randomUUID()}`;
			const creationTime = new Date().toISOString();
			const name =
				typeof body?.name === "string" && body.name.trim()
					? body.name
					: defaultContextName(seed);
			const context: DeletionContext = {
				rid,
				deletionContextRid: rid,
				name,
				description:
					typeof body?.description === "string" ? body.description : "",
				seed,
				status: "WAITING_FOR_APPROVAL",
				creator: me.id,
				creationTime,
				createdBy: me.id,
				createdAt: creationTime,
				initializedResourceTypes: INITIALIZED_RESOURCE_TYPES,
				useApprovalsService: false,
				transitions: [],
			};
			contexts.set(context.rid, context);
			await persist();
			return json(context);
		}
		const match =
			/^\/deletion-contexts\/([^/]+)(?:\/(start|reject|status|namespaces|enrollments|organizations)(?:\/([^/]+))?)?$/.exec(
				path,
			);
		if (!match) return undefined;
		const action = match[2];
		if (
			ctx.method !==
			(action === "start" || action === "reject" ? "POST" : "GET")
		)
			return undefined;
		const context = contextOf(decodeURIComponent(match[1]));
		if (!context) {
			return json(
				{
					errorCode: "NOT_FOUND",
					errorName: "DeletionContextService:DeletionContextNotFound",
				},
				{ status: 404 },
			);
		}
		const refusedContext = await refuseContext(
			context,
			action === "start" || action === "reject" ? WRITE : READ,
		);
		if (refusedContext) return refusedContext;
		if (!action) return json(context);
		if (action === "status") return json(executionView(context));
		if (action === "namespaces") return json(namespaceRidsOf(context.seed));
		if (action === "organizations" || action === "enrollments") {
			const namespaceRids = namespaceRidsOf(context.seed);
			const numUsers = principals.filter((p) => p.type === "user").length;
			const orgDetails = {
				...org,
				hosts: ["localhost"],
				namespaceRids,
				numUsers,
			};
			const targetRid = match[3] ? decodeURIComponent(match[3]) : "";
			if (action === "organizations" && targetRid === org.rid)
				return json(orgDetails);
			if (action === "enrollments" && targetRid === enrollmentRid)
				return json({
					rid: enrollmentRid,
					enrollmentRid,
					organizationRids: [org.rid],
					organizations: { [org.rid]: orgDetails },
					namespaceRids,
				});
			return json(
				{
					errorCode: "NOT_FOUND",
					errorName: `DeletionContextService:${action === "organizations" ? "Organization" : "Enrollment"}NotFound`,
				},
				{ status: 404 },
			);
		}
		if (
			context.status !== "WAITING_FOR_APPROVAL" &&
			context.status !== "NOT_STARTED"
		) {
			return json(
				{
					errorCode: "CONFLICT",
					errorName: "DeletionContextService:InvalidState",
				},
				{ status: 409 },
			);
		}
		const transitionTime = new Date().toISOString();
		if (action === "start") {
			const targets = deletionTargets(context.seed);
			if (!currentUser().isAdmin && (await writableSet([...targets])).size < targets.size)
				return forbidden();
			await executeDeletion(context, targets);
			const started = { time: transitionTime, user: me.id };
			context.transitions.push(
				{
					type: "approved",
					approved: { time: transitionTime, user: me.id },
				},
				{
					type: "started",
					started,
				},
				{
					type: "completed",
					completed: { time: transitionTime, user: me.id },
				},
			);
			context.status = "COMPLETE";
			await persist();
			return json(started);
		}
		const rawBody = await ctx.body();
		const reason = typeof rawBody?.reason === "string" ? rawBody.reason : "";
		context.rejectionReason = rawBody;
		const rejected = { time: transitionTime, user: me.id, reason };
		context.transitions.push({
			type: "rejected",
			rejected,
		});
		context.status = "REJECTED";
		await persist();
		return json(rejected);
	},
} satisfies Service;
