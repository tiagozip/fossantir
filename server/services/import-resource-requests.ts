import { currentUser } from "../lib/current-user";
import { byRid } from "../lib/store";
import { json, type Ctx, type Service } from "../router";
import approvals, { taskOf } from "./approvals";

const prefix = "/compass/api/projects";
const fail = (status: number) => json({ errorCode: status === 404 ? "NOT_FOUND" : status === 403 ? "PERMISSION_DENIED" : "INVALID_ARGUMENT", errorName: status === 404 ? "Default:NotFound" : status === 403 ? "Default:PermissionDenied" : "Default:InvalidArgument" }, status);
const approvalCall = (ctx: Ctx, path: string, input: unknown) => approvals.handle({ ...ctx, path: `/approvals/api${path}`, method: "POST", body: async () => input });
const view = (task: NonNullable<ReturnType<typeof taskOf>>) => {
	const request = task.request as Record<string, unknown>;
	return { ...request, rid: task.taskRid, taskRid: task.taskRid, status: task.status, title: task.title, authorizeMarkingSubtasks: [], updateMarkingAccessSubtasks: [], invokeUsingPams: false };
};

export default {
	name: "import-resource-requests",
	prefix,
	async handle(ctx) {
		const path = ctx.path.slice(prefix.length);
		const create = path.match(/^\/([^/]+)\/import-resource(?:\/v2)?$/);
		if (create && ctx.method === "POST") {
			const projectRid = decodeURIComponent(create[1]);
			if (byRid(projectRid)?.type !== "compass-project") return fail(404);
			const input = await ctx.body();
			if (typeof input?.title !== "string" || !Array.isArray(input.resourcesToImport) || !input.resourcesToImport.length || !input.resourcesToImport.every((rid: unknown) => typeof rid === "string" && byRid(rid))) return fail(400);
			const request = { projectRid, project: projectRid, resourceRids: [...new Set(input.resourcesToImport)], resourcesToImport: [...new Set(input.resourcesToImport)], title: input.title, description: input.description ?? "", principalsToGrantAccess: input.principalsToGrantAccess ?? [], invokeWhenReady: input.invokeWhenReady === true };
			const response = await approvalCall(ctx, "/task-requests/create", { taskType: "compass:import-resource-request", title: input.title, request, invokeWhenReady: request.invokeWhenReady, subtasks: request.resourcesToImport.map(resourceRid => ({ id: crypto.randomUUID(), resourceRid })), reviewers: [] });
			if (!response || response.status >= 400) return response;
			return json(view(await response.json()));
		}
		const match = path.match(/^\/import-resource-requests\/([^/]+)$/);
		if (!match || !["GET", "PUT"].includes(ctx.method)) return undefined;
		const task = taskOf(decodeURIComponent(match[1]));
		if (!task || task.taskType !== "compass:import-resource-request") return fail(404);
		const user = currentUser();
		if (task.creator !== user.id && !user.isAdmin) return fail(403);
		if (ctx.method === "GET") return json(view(task));
		const input = await ctx.body();
		if (!input || typeof input !== "object" || (input.title !== undefined && typeof input.title !== "string")) return fail(400);
		const request = { ...(task.request as Record<string, unknown>), ...(input.title === undefined ? {} : { title: input.title }), ...(typeof input.description === "string" ? { description: input.description } : {}) };
		const response = await approvalCall(ctx, `/task-requests/${task.taskRid}`, { ...task, title: request.title, request });
		if (!response || response.status >= 400) return response;
		return json(view(await response.json()));
	},
} satisfies Service;
