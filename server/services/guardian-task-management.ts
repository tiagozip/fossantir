import { kvGet, kvSet, migrate, pg } from "../db";
import { commitOf, defaultBranchOf, filesAt, headOf, resolve } from "../lib/code-repo";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";
import { authorizationFor } from "./guardian-pull-requests";

const prefix = "/ai-fde/api/tasks";
const namespace = "guardian-tasks";
type Task = {
	taskId: string;
	repositoryRid: string;
	branch: string;
	commit: string;
	types: string[];
	status: string;
	isPreview: boolean;
	pullRequestRid?: string;
	authorizedByUserId: string;
	triggeredAtTime: string;
	processingStartedTime: string;
	processingFinishedTime: string;
	errors: Record<string, string>;
	formattedResults: Record<string, string>;
	force: boolean;
};
type Snapshot = { commit: string; files: Record<string, string> };
const missing = (id: string) => resourceNotFound("Default:NotFound", { id });
const allTasks = async (repositoryRid: string) => {
	await migrate();
	const rows = await pg`select value from kv where namespace = ${namespace} and value->>'repositoryRid' = ${repositoryRid} order by updated_at desc, key desc`;
	return rows.map((row) => row.value as Task);
};

const execute = async (repositoryRid: string, options: { force?: boolean; pullRequestRid?: string; commit?: string; branch?: string; userId?: string } = {}) => {
	const registration = await kvGet<{ taskTypes?: string[]; preview?: boolean }>("guardian-managed-repository", repositoryRid);
	if (!registration) return undefined;
	const branch = options.branch ?? defaultBranchOf(repositoryRid);
	const commit = options.commit ?? headOf(repositoryRid, branch);
	if (!commitOf(repositoryRid, commit)) return undefined;
	const files = Object.fromEntries(filesAt(repositoryRid, commit));
	const types = registration.taskTypes?.length ? registration.taskTypes : ["SCHEDULE", "DATA_HEALTH"];
	const task: Task = {
		taskId: crypto.randomUUID(), repositoryRid, branch, commit, types,
		status: "SUCCESS", isPreview: Boolean(options.pullRequestRid || registration.preview),
		pullRequestRid: options.pullRequestRid, authorizedByUserId: options.userId ?? currentUser().id,
		triggeredAtTime: new Date().toISOString(), processingStartedTime: new Date().toISOString(),
		processingFinishedTime: new Date().toISOString(), errors: {}, formattedResults: {}, force: options.force ?? false,
	};
	for (const type of types) {
		const key = JSON.stringify([repositoryRid, branch, type]);
		const previous = await kvGet<Snapshot>("guardian-applied-groups", key);
		const added = Object.keys(files).filter((path) => !(path in (previous?.files ?? {})));
		const modified = Object.keys(files).filter((path) => path in (previous?.files ?? {}) && previous?.files[path] !== files[path]);
		const deleted = Object.keys(previous?.files ?? {}).filter((path) => !(path in files));
		task.formattedResults[type] = `${task.isPreview ? "Preview" : "Apply"} ${type} at ${commit}\n${added.length} added, ${modified.length} modified, ${deleted.length} deleted\n${[...added.map((path) => `+ ${path}`), ...modified.map((path) => `~ ${path}`), ...deleted.map((path) => `- ${path}`)].join("\n")}`;
		if (!task.isPreview && (options.force || previous?.commit !== commit)) await kvSet("guardian-applied-groups", key, { commit, files });
	}
	await kvSet(namespace, task.taskId, task);
	return task;
};

export default {
	name: "guardian-task-management", prefix,
	async handle({ path, method, body }) {
		const parts = path.slice(prefix.length).split("/").filter(Boolean).map(decodeURIComponent);
		if (method === "POST" && parts.length === 1 && ["applyAllGroups", "forceApplyAllGroups"].includes(parts[0])) {
			const input = await body();
			if (typeof input !== "string" || !input) return invalidArgument("Default:InvalidArgument", { argument: "repositoryRid" });
			const task = await execute(input, { force: parts[0] === "forceApplyAllGroups" });
			return task ? json(task.taskId) : missing(input);
		}
		if (method === "POST" && parts.length === 1) {
			const input = await body();
			const filter = input?.filter ?? {};
			const offset = Number(input?.pageToken ?? 0);
			const size = Number(input?.pageSize ?? 50);
			if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(size) || size < 1 || size > 500) return invalidArgument("Default:InvalidArgument", { argument: "pagination" });
			const tasks = (await allTasks(parts[0])).filter((task) =>
				(filter.isPreview == null || task.isPreview === filter.isPreview) &&
				(!filter.taskType?.length || task.types.some((type) => filter.taskType.includes(type))) &&
				(!filter.status || (Array.isArray(filter.status) ? filter.status.includes(task.status) : filter.status === task.status)));
			return json({ tasks: tasks.slice(offset, offset + size).map((task) => ({ type: "asyncTaskMetadataV1", asyncTaskMetadataV1: task })), nextPageToken: offset + size < tasks.length ? String(offset + size) : null });
		}
		if (method !== "GET") return undefined;
		if (parts.length === 5 && parts[1] === "committed" && parts[4] === "all") {
			const commit = resolve(parts[0], parts[3]) ?? parts[3];
			return json((await allTasks(parts[0])).filter((task) => task.branch === parts[2] && task.commit === commit && !task.isPreview).map((task) => task.taskId));
		}
		if (parts.length === 3 && parts[1] === "pullRequest") {
			const authorization = await authorizationFor(parts[0], parts[2]);
			if (!authorization) return json(null);
			const [pullRequest] = await pg`select head_commitish from stemma_pull_requests where rid = ${parts[2]} and head_repository_rid = ${parts[0]} and status = 'OPEN'`;
			if (!pullRequest || pullRequest.head_commitish !== authorization.commit) return json(null);
			const existing = (await allTasks(parts[0])).find((task) => task.pullRequestRid === parts[2] && task.commit === authorization.commit);
			const task = existing ?? await execute(parts[0], { pullRequestRid: parts[2], commit: authorization.commit, userId: authorization.userId });
			return json(task?.taskId ?? null);
		}
		if (parts.length < 1 || !["", "status", "format/print", "status/format/print"].includes(parts.slice(1).join("/"))) return undefined;
		const task = await kvGet<Task>(namespace, parts[0]);
		if (!task) return missing(parts[0]);
		if (parts.at(-1) !== "print") return json(task);
		const { formattedResults, ...status } = task;
		return json({ task: status, formattedResults });
	},
} satisfies Service;
