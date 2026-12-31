import { authorize, inOrganization, isAdminCaller } from "../lib/access";
import { conjureErrorResponse } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { byRid } from "../lib/store";
import { json, type Service } from "../router";
import { createCompassAccessTask, type Task, taskOf, updateCompassAccessTask } from "./approvals";

const missing = () => conjureErrorResponse("NOT_FOUND");
const invalid = () => conjureErrorResponse("INVALID_ARGUMENT");
const strings = (input: unknown): input is string[] => Array.isArray(input) && input.length <= 1000 && input.every((entry) => typeof entry === "string");
const type = "compass:request-access-to-resource";
const role = "compass:view";
const userCanRead = (task: Task) => task.creator === currentUser().id || isAdminCaller() || task.reviewers.includes(currentUser().id);
const find = (rid: string) => {
	const task = taskOf(rid);
	return task?.taskRid === rid && task.taskType === type && task.compassAccessRequest === true && userCanRead(task) ? task : undefined;
};
const wire = (task: Task, snapshot: Pick<Task, "version" | "title" | "request" | "subtasks"> = task) => ({
	rid: task.taskRid, accessRequestRid: task.taskRid, version: snapshot.version, title: snapshot.title,
	request: snapshot.request, subRequests: snapshot.subtasks, status: task.status, requester: task.creator,
});
const subtask = (version: string, id = `ri.approvals.main.sub-request.${crypto.randomUUID()}`) => ({
	id, version, approvalStatus: "PENDING" as const, reviews: [], subRequest: { type: "roleGrant", roleGrant: { roles: [role] } },
});
const safeSubRequest = (value: unknown) => {
	if (!value || typeof value !== "object") return false;
	const entry = value as { type?: string; roleGrant?: { roles?: unknown } };
	return entry.type === "roleGrant" && strings(entry.roleGrant?.roles) && entry.roleGrant.roles.length > 0 && entry.roleGrant.roles.every((value) => value === role);
};

const service = {
	name: "RequestAccessService",
	prefix: "/compass/api/request-access",
	async handle(ctx) {
		const parts = ctx.path.slice(service.prefix.length).split("/").filter(Boolean).map(decodeURIComponent);
		const [head, tail, last] = parts;
		if (ctx.method === "POST" && head === "request") {
			const kind = parts.length === 2 ? "legacy" : tail;
			const rid = parts.length === 2 ? tail : last;
			if (!rid || parts.length > 3 || !["legacy", "v2", "v3", "blind"].includes(kind)) return undefined;
			const resource = byRid(rid);
			const user = currentUser();
			if (!resource || !inOrganization(user, rid)) return missing();
			const body = await ctx.body();
			if (!body || typeof body !== "object" || [body.title, body.description].some((v) => v != null && typeof v !== "string")) return invalid();
			if (body.subRequests != null && (!Array.isArray(body.subRequests) || body.subRequests.length > 1 || body.subRequests.some((entry: { subRequest?: unknown } | null) => !safeSubRequest(entry?.subRequest ?? entry)))) return invalid();
			const request = { resourceRid: rid, description: body.description ?? "", blind: kind === "blind" };
			const task = await createCompassAccessTask({ taskType: type, accessRequestTarget: rid, title: body.title ?? "Request access", request, reviewers: [resource.createdBy], subtasks: [subtask("1")] }, user.id);
			return json(wire(task));
		}
		if (ctx.method !== "PUT") return undefined;
		if (!parts.length || parts.length === 1 && (head === "v2" || head === "configuration" || head === "versioned")) {
			const body = await ctx.body();
			if (head === "configuration") {
				const ids = body?.resourceRids ?? body;
				if (!strings(ids)) return invalid();
				const entries = await Promise.all(ids.map(async (rid) => {
					const resource = byRid(rid);
					return resource && (await authorize(rid)).allowed ? [[rid, { resourceRid: rid, requestableRoles: [role] }]] : [];
				}));
				return json({ configurations: Object.fromEntries(entries.flat()) });
			}
			if (head === "versioned") {
				const records = body?.accessRequestVersions ?? body;
				if (!Array.isArray(records) || records.length > 1000) return invalid();
				return json({ accessRequests: records.flatMap((record) => {
					if (typeof record?.accessRequestRid !== "string" || typeof record.version !== "string") return [];
					const task = find(record.accessRequestRid);
					if (!task) return [];
					const history = Array.isArray(task.accessRequestHistory) ? task.accessRequestHistory : [];
					const snapshot = task.version === record.version ? task : history.find((entry) => entry.version === record.version);
					return snapshot ? [wire(task, snapshot)] : [];
				}) });
			}
			const ids = body?.accessRequestRids ?? body;
			if (!strings(ids)) return invalid();
			return json({ accessRequests: ids.flatMap((rid) => {
				const task = find(rid);
				return task ? [wire(task)] : [];
			}) });
		}
		const rid = parts.length === 1 ? head : parts.length === 2 && head === "v2" ? tail : undefined;
		if (!rid) return undefined;
		const task = find(rid);
		if (!task || task.creator !== currentUser().id && !isAdminCaller()) return missing();
		const body = await ctx.body();
		if (task.status !== "PENDING_APPROVAL" || body?.version != null && body.version !== task.version) return conjureErrorResponse("CONFLICT");
		if (!body || typeof body !== "object" || [body.title, body.description].some((v) => v != null && typeof v !== "string")) return invalid();
		const edits = body.subRequestUpdates ?? [];
		if (!Array.isArray(edits) || edits.length > 1000) return invalid();
		const subtasks = new Map(task.subtasks.map((entry) => [entry.id, entry]));
		const version = String(Number(task.version) + 1);
		for (const edit of edits) {
			if (edit?.type === "addSubRequest" && safeSubRequest(edit.addSubRequest?.details)) {
				const item = subtask(version);
				subtasks.set(item.id, item);
			} else if (edit?.type === "removeSubRequest" && subtasks.has(edit.removeSubRequest?.rid)) {
				subtasks.delete(edit.removeSubRequest.rid);
			} else if (edit?.type === "editSubRequest" && subtasks.has(edit.editSubRequest?.rid) && safeSubRequest(edit.editSubRequest.editSubRequestDetails)) {
				subtasks.set(edit.editSubRequest.rid, subtask(version, edit.editSubRequest.rid));
			} else return invalid();
		}
		if (subtasks.size > 1) return invalid();
		const request = { ...(task.request as Record<string, unknown>), ...(body.description == null ? {} : { description: body.description }) };
		const updated = await updateCompassAccessTask(task, { title: body.title ?? task.title, request, subtasks: [...subtasks.values()] });
		return json({ accessRequest: wire(updated) });
	},
} satisfies Service;
export default service;
