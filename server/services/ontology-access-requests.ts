import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { can } from "../lib/authz";
import { currentUser } from "../lib/current-user";
import { CHANGE_ROLES } from "../lib/ontology-grants";
import { json, type Ctx, type Service } from "../router";
import { createPersistedTask, taskOf, tasksOfType, updateTaskRequest, visible, type Task } from "./approvals";

const prefix = "/ai-fde/api/ontology/access-request";
const taskType = "ontologyEntityAccessRequest";
const kinds = ["objectTypeRid", "linkTypeRid", "actionTypeRid", "interfaceTypeRid", "sharedPropertyTypeRid", "typeGroupRid"];
const entity = (input: Record<string, unknown> | undefined) => {
 const value = input?.entityRid as Record<string, unknown> | undefined;
 if (!value || typeof value.type !== "string" || !kinds.includes(value.type)) return undefined;
 return typeof value[value.type] === "string" && value[value.type] ? value : undefined;
};
const details = (task: Task) => ({...(task.request as Record<string, unknown>), rid: task.taskRid, status: task.status, requestedBy: task.creator, createdAt: task.creationTime, updatedAt: task.lastModified});

const readable = async (tasks: Task[]) => {
 const decisions = await Promise.all(tasks.map(async task => {
  if (visible(task)) return true;
  const requested = entity(task.request as Record<string, unknown>);
  return !!requested && can(currentUser().id, String(requested[String(requested.type)]), CHANGE_ROLES, true);
 }));
 return tasks.filter((_task, index) => decisions[index]);
};

const handler = async ({path, method, body}: Ctx) => {
 const rest = path.slice(prefix.length);
 if (rest === "/request" && method === "POST") {
  const input = await body();
  if (!entity(input)) return invalidArgument();
  const task = await createPersistedTask({taskType, title: input.title ?? "Ontology entity access request", request: input}, currentUser().id);
  return json({rid: task.taskRid});
 }
 if (rest === "/loadAccessRequestDetails" && method === "POST") {
  const input = await body();
  if (!Array.isArray(input?.accessRequestRids) || input.accessRequestRids.some((rid: unknown) => typeof rid !== "string")) return invalidArgument();
  const found: Task[] = input.accessRequestRids.flatMap((rid: string) => {const task = taskOf(rid); return task?.taskType === taskType ? [task] : [];});
  return json({accessRequests: Object.fromEntries((await readable(found)).map(task => [task.taskRid, details(task)]))});
 }
 if (rest === "/getAccessRequestsForOntologyEntity" && method === "POST") {
  const input = await body();
  if (!input || kinds.some(kind => input[`${kind}s`] !== undefined && (!Array.isArray(input[`${kind}s`]) || input[`${kind}s`].some((rid: unknown) => typeof rid !== "string")))) return invalidArgument();
  const tasks = await readable(tasksOfType(taskType));
  return json(Object.fromEntries(kinds.map(kind => [`${kind}s`, Object.fromEntries((input[`${kind}s`] ?? []).map((rid: string) => [rid, tasks.filter(task => {const value = entity(task.request as Record<string, unknown>); return value?.type === kind && value[kind] === rid;}).map(task => task.taskRid)]))])));
 }
 const match = rest.match(/^\/([^/]+)$/);
 if (!match || method !== "PUT") return undefined;
 const rid = decodeURIComponent(match[1]); const task = taskOf(rid);
 if (!task || task.taskType !== taskType) return resourceNotFound(undefined, {accessRequestRid: rid});
 if (task.creator !== currentUser().id && !currentUser().isAdmin) return permissionDenied();
 const input = await body();
 if (!input || typeof input !== "object" || Array.isArray(input)) return invalidArgument();
 const previous = task.request as Record<string, unknown>;
 const updated = await updateTaskRequest(task, {...previous, ...input, entityRid: previous.entityRid});
 return json({accessRequest: details(updated)});
};

export default {name: "ontology-access-requests", prefix, handle: handler} satisfies Service;
export const ontologyMetadataAccessRequests: Service = {
 name: "ontology-metadata-access-requests",
 prefix: "/ontology-metadata/api/ontology/access-request",
 handle: ctx => handler({...ctx, path: `${prefix}${ctx.path.slice("/ontology-metadata/api/ontology/access-request".length)}`}),
};
