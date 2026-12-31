import { kvGet, kvSet, pg } from "../db";
import { authorize, requireWrite } from "../lib/access";
import { executionLogs } from "../lib/execution-history-logs";
import { byRid } from "../lib/store";
import { json, type Service } from "../router";

type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue => value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : {};
const rids = (value: unknown): string[] => Array.isArray(value) ? value.filter((rid): rid is string => typeof rid === "string") : [];
const read = async (kind: string, rid: string): Promise<RecordValue> =>
	record(await kvGet("log-redaction-configuration", `${kind}:${rid}`));
const save = (kind: string, rid: string, value: RecordValue) =>
	kvSet("log-redaction-configuration", `${kind}:${rid}`, value);
const selection = (input: RecordValue, ...keys: string[]) => rids(keys.map((key) => input[key]).find(Array.isArray));
const readable = async (ids: string[]) => {
 const out: string[] = [];
 for (const rid of new Set(ids)) if ((await authorize(rid)).allowed) out.push(rid);
 return out;
};
const projectFor = (rid: string) => {
 const seen = new Set<string>();
 let item = byRid(rid);
 while (item && !seen.has(item.rid)) {
  if (item.type === "compass-project") return item.rid;
  seen.add(item.rid);
  item = item.parent ? byRid(item.parent) : undefined;
 }
 return "";
};
const resource = async (rid: string) => {
 const override = await read("resource", rid);
 const projectRid = String(override.attributedProjectRid ?? projectFor(rid));
 const project = projectRid ? await read("project", projectRid) : {};
 return { owningRid: rid, projectRid: projectRid || null, override: override.override ?? { type: "clear", clear: {} }, projectEnablement: project.enablement ?? null, areUnredactedLogsEnabled: record(override.override).type === "enable" || (record(override.override).type !== "enable" && record(override.override).type !== "disable" && record(project.enablement).areUnredactedLogsEnabled === true) };
};

export default {
 name: "log-redaction-configuration",
 prefix: "/foundry-telemetry-service/api/redaction/enablement",
 async handle({path, method, body}) {
  const rest = path.slice(this.prefix.length);
  const input = record(await body());
  const projectMatch = /^\/project\/([^/]+)$/.exec(rest);
  const resourceMatch = /^\/resource\/([^/]+)$/.exec(rest);
  const orgMatch = /^\/projects-enabled-for-org\/([^/]+)$/.exec(rest);
  if (method === "POST" && resourceMatch) {
   const rid = decodeURIComponent(resourceMatch[1]);
   await requireWrite(rid);
   const before = await read("resource", rid);
   await save("resource", rid, {...before, override: input});
   return json({});
  }
  if (method === "POST" && rest === "/batch/resources") {
   const updates = input.resources ?? input.overrides ?? {};
   const entries = Array.isArray(updates) ? updates.map((item) => [String(record(item).owningRid ?? ""), record(item).override ?? item] as const) : Object.entries(record(updates));
   await requireWrite(...entries.map(([rid]) => rid).filter(Boolean));
   for (const [rid, override] of entries) {
    if (!rid) continue;
    await save("resource", rid, {...await read("resource", rid), override});
   }
   return json({});
  }
  if (method === "POST" && rest === "/batch/resources/update-project-attribution") {
   await requireWrite(...rids(input.resources));
   for (const rid of rids(input.resources)) {
    const previous = await read("resource", rid);
    const projectRid = projectFor(rid);
    await save("resource", rid, {...previous, attributedProjectRid: projectRid, override: null});
   }
   return json({});
  }
  if (method === "POST" && projectMatch) {
   const rid = decodeURIComponent(projectMatch[1]);
   await requireWrite(rid);
   await save("project", rid, {enablement: input, organizationRid: input.organizationRid ?? (await read("project", rid)).organizationRid ?? null});
   return json({});
  }
  if (method === "PUT" && rest === "/project") {
   const ids = await readable(selection(input, "projectRids", "projects", "rids"));
   const projects = Object.fromEntries(await Promise.all(ids.map(async (rid) => [rid, (await read("project", rid)).enablement ?? null])));
   return json({projects});
  }
  if (method === "PUT" && orgMatch) {
   const organizationRid = decodeURIComponent(orgMatch[1]);
   const rows = await pg`select key, value from kv where namespace = 'log-redaction-configuration' and key like 'project:%'`;
   return json({projectRids: await readable(rows.filter(({value}) => value.organizationRid === organizationRid && record(value.enablement).areUnredactedLogsEnabled === true).map(({key}) => String(key).slice(8)))});
  }
  if (method === "PUT" && /^\/resources(?:\/v[23])?$/.test(rest)) {
   const ids = await readable(selection(input, "owningRids", "resourceRids", "resources", "rids"));
   return json({resources: Object.fromEntries(await Promise.all(ids.map(async (rid) => [rid, await resource(rid)])))});
  }
  if (method === "PUT" && rest === "/trace-owning-rids-for-producing-rids") {
   const ids = await readable(selection(input, "producingRids", "rids"));
   const logs = executionLogs({});
   return json({traceOwningRids: Object.fromEntries(ids.map((rid) => [rid, [...new Set(logs.filter((entry) => entry.producingRid === rid).map((entry) => entry.traceOwningRid).filter((value): value is string => typeof value === "string"))]]))});
  }
  return undefined;
 },
} satisfies Service;
