import { kvGet, kvSet } from "../db";
import { authorize, READ } from "../lib/access";
import { isRecord } from "../lib/ai-fde-store";
import { currentUser } from "../lib/current-user";
import { persistentMap } from "../lib/persistent-state";
import { byRid, resources } from "../lib/store";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { type Ctx, json, type Service } from "../router";

type Status = { type: string; [key: string]: unknown };
type ExcavatorType = { type: string; [key: string]: unknown };
type Selection = { type?: string; discreteSet?: { pipelines?: unknown }; projectsRun?: { projects?: unknown } };
type Input = {
	enrollmentRid?: string;
	type?: ExcavatorType;
	pipelines?: Selection;
	metadata?: { name?: string };
	pipelineRids?: string[];
	cursor?: string;
	pageSize?: number;
};
type Run = {
	excavatorId: string;
	enrollmentRid: string;
	type: ExcavatorType;
	name?: string;
	createdAt: string;
	createdBy: string;
	status: Status;
	pipelines: { pipelineRid: string; status: Status }[];
};
const namespace = "excavator";
const { map: runs, save } = await persistentMap<string, Run>(namespace, "runs");
if (!(await kvGet(namespace, "types")))
	await kvSet(namespace, "types", ["MIGRATE_TO_FASTER", "MIGRATE_MODEL"]);
const status = (type: string): Status => ({ type, [type]: {} });
const invalid = (message: string) => json({ errorCode: "INVALID_ARGUMENT", errorName: "Excavator:InvalidRequest", parameters: { message } }, 400);
const missing = () => json({ errorCode: "NOT_FOUND", errorName: "Excavator:RunNotFound" }, 404);
const visible = (run: Run) => currentUser().isAdmin || run.createdBy === currentUser().id;
const summary = ({ pipelines, ...run }: Run) => ({
	...run,
	statistics: {
		total: pipelines.length,
		...Object.fromEntries(["pending", "inProgress", "succeeded", "failed", "skipped", "cancelled"].map((type) => [type, pipelines.filter((pipeline) => pipeline.status.type === type).length])),
	},
});
const page = <T>(items: T[], body: Pick<Input, "cursor" | "pageSize">) => {
	const offset = body.cursor == null ? 0 : Number(body.cursor);
	const size = body.pageSize ?? 100;
	if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(size) || size < 1 || size > 1000)
		throw new Error("invalid page size or cursor");
	return { values: items.slice(offset, offset + size), nextCursor: offset + size < items.length ? String(offset + size) : null };
};
const inProjects = (rid: string, projects: string[]) => {
	const visited = new Set<string>();
	for (let resource = byRid(rid); resource; resource = resource.parent ? byRid(resource.parent) : undefined) {
		if (visited.has(resource.rid)) return false;
		if (projects.includes(resource.rid)) return true;
		visited.add(resource.rid);
	}
	return false;
};
const selectPipelines = (selection: Selection): string[] => {
	if (selection.type === "discreteSet") {
		const ids = selection.discreteSet?.pipelines;
		if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string" || byRid(id)?.type !== "eddie-pipeline"))
			throw new Error("discreteSet must contain existing pipeline RIDs");
		return [...new Set<string>(ids)];
	}
	if (selection.type === "entireEnrollmentRun") return resources.filter((resource) => resource.type === "eddie-pipeline").map((resource) => resource.rid);
	if (selection.type === "projectsRun") {
		const projects = selection.projectsRun?.projects;
		if (!Array.isArray(projects) || projects.some((id) => typeof id !== "string" || byRid(id)?.type !== "compass-project"))
			throw new Error("projectsRun must contain existing project RIDs");
		return resources.filter((resource) => resource.type === "eddie-pipeline" && inProjects(resource.rid, projects)).map((resource) => resource.rid);
	}
	throw new Error("unsupported pipeline selection");
};
const handle = async (ctx: Ctx, prefix: string) => {
	const path = ctx.path.slice(prefix.length);
	if (path === "/types" && ctx.method === "GET") return json({ types: await kvGet<string[]>(namespace, "types") });
	if (ctx.method !== "POST" && ctx.method !== "GET") return;
	const known = path === "/create" || path === "/all-runs" || /^\/cancel\/[^/]+$/.test(path) || /^\/[^/]+\/(status|pipelines|pipeline-statuses)$/.test(path);
	if (!known) return;
	const read = /^\/[^/]+\/status$/.test(path);
	if (ctx.method !== (read ? "GET" : "POST")) return;
	const input: unknown = read ? {} : await ctx.body();
	if (!isRecord(input)) return invalid("expected an object");
	const body = input as Input;
	try {
		if (path === "/create") {
			if (body.enrollmentRid !== enrollmentRid) return invalid("unknown enrollment");
			const types = await kvGet<string[]>(namespace, "types");
			const typeName = body.type?.type === "migrateToFaster" ? "MIGRATE_TO_FASTER" : body.type?.type === "migrateModel" ? "MIGRATE_MODEL" : "";
			if (!body.type || !types?.includes(typeName) || !isRecord(body.type[body.type.type])) return invalid("unsupported excavator type");
			if (!isRecord(body.pipelines)) return invalid("pipelines is required");
			const candidates = selectPipelines(body.pipelines);
			const decisions = await Promise.all(candidates.map((rid) => authorize(rid, READ)));
			if (body.pipelines.type === "discreteSet" && decisions.some((decision) => !decision.allowed))
				return json({ errorCode: "PERMISSION_DENIED", errorName: "Excavator:Forbidden" }, 403);
			const pipelines = candidates.filter((_, index) => decisions[index].allowed);
			const run: Run = {
				excavatorId: crypto.randomUUID(), enrollmentRid, type: body.type,
				name: typeof body.metadata?.name === "string" ? body.metadata.name.trim() : undefined,
				createdAt: new Date().toISOString(), createdBy: currentUser().id,
				status: status(pipelines.length ? "pending" : "completed"),
				pipelines: pipelines.map((pipelineRid) => ({ pipelineRid, status: status("pending") })),
			};
			runs.set(run.excavatorId, run);
			await save();
			return json({ excavatorId: run.excavatorId });
		}
		if (path === "/all-runs") {
			const matches = [...runs.values()].filter((run) => visible(run) && run.enrollmentRid === body.enrollmentRid).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.excavatorId.localeCompare(b.excavatorId));
			const result = page(matches, body);
			return json({ excavators: result.values.map(summary), nextCursor: result.nextCursor });
		}
		const parts = path.split("/");
		const run = runs.get(decodeURIComponent(parts[1] === "cancel" ? parts[2] : parts[1]));
		if (!run || !visible(run)) return missing();
		if (parts[1] === "cancel") {
			if (run.status.type === "pending" || run.status.type === "inProgress") {
				run.status = status("cancelled");
				for (const pipeline of run.pipelines)
					if (["pending", "inProgress"].includes(pipeline.status.type)) pipeline.status = status("cancelled");
				await save();
			}
			return new Response(null, { status: 204 });
		}
		if (read) return json(summary(run));
		if (parts[2] === "pipeline-statuses") {
			const ids = body.pipelineRids;
			if (ids !== undefined && (!Array.isArray(ids) || ids.some((id: unknown) => typeof id !== "string"))) return invalid("pipelineRids must be a list");
			return json({ pipelineStatuses: Object.fromEntries(run.pipelines.filter((pipeline) => !ids || ids.includes(pipeline.pipelineRid)).map((pipeline) => [pipeline.pipelineRid, pipeline.status])) });
		}
		const result = page(run.pipelines, body);
		return json({ pipelines: result.values, nextCursor: result.nextCursor });
	} catch (error) {
		return invalid(error instanceof Error ? error.message : "invalid request");
	}
};
export const excavator = {
	name: "excavator", prefix: "/ai-fde/api/excavator",
	handle: (ctx: Ctx) => handle(ctx, "/ai-fde/api/excavator"),
} satisfies Service;
export const eddieExcavator = {
	name: "eddie-excavator", prefix: "/eddie/api/excavator",
	handle: (ctx: Ctx) => handle(ctx, "/eddie/api/excavator"),
} satisfies Service;
