import { kvGet, kvSet, pg, transaction } from "../db";
import { isAdminCaller, organizationsOf } from "../lib/access";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { org } from "../lib/store";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { json, type Ctx } from "../router";

type FileSystem = { rid: string; name: string; enrollmentRid: string; owningOrganizations: string[]; isDefault: boolean; isSystem: boolean; markedForDeletion: boolean; createdAt: string };
type State = { filesystems: FileSystem[]; unmarked: string[] };
const initial = (): State => ({ filesystems: [
  {rid: "ri.compass.main.filesystem.fossantir", name: "Foundry", enrollmentRid, owningOrganizations: [org.rid], isDefault: true, isSystem: false, markedForDeletion: false, createdAt: "2026-11-01T09:00:00.000Z"},
  {rid: "ri.compass.main.filesystem.system", name: "System", enrollmentRid, owningOrganizations: [], isDefault: false, isSystem: true, markedForDeletion: false, createdAt: "2026-11-01T09:00:00.000Z"},
], unmarked: [] });
const namespace = "control-panel-filesystems";
const load = async () => (await kvGet<State>(namespace, "state")) ?? initial();
const change = async (fn: (state: State) => Response) => {
  if (!isAdminCaller()) return permissionDenied();
  await load();
  return transaction(async () => {
    await pg`select pg_advisory_xact_lock(hashtext(${namespace}))`;
    const state = await load();
    const response = fn(state);
    if (response.ok) await kvSet(namespace, "state", state);
    return response;
  });
};
const missing = () => resourceNotFound("Default:NotFound");
const bad = () => invalidArgument("Default:InvalidArgument");
const list = (v: unknown): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
const id = (v: unknown): string | undefined => typeof v === "string" ? v : v && typeof v === "object" ? ((v as Record<string, unknown>).fileSystemRid ?? (v as Record<string, unknown>).rid) as string | undefined : undefined;
const setDefault = (state: State, fs: FileSystem) => { for (const f of state.filesystems) if (f.enrollmentRid === fs.enrollmentRid) f.isDefault = f.rid === fs.rid; };

export const handleFilesystems = async ({path, method, body}: Ctx): Promise<Response | undefined> => {
  const parts = path.slice("/control-panel/api/filesystems".length).split("/").filter(Boolean).map(decodeURIComponent);
  const lookup = method === "GET" || (method === "PUT" && ["by-id", "default/on-behalf-of"].includes(parts.join("/")));
  if (!lookup && !isAdminCaller()) return permissionDenied();
  const value = method === "POST" || method === "PUT" ? await body() : undefined;
  if (parts.length === 0 && method === "POST") return change((state) => {
    if (!value || typeof value.name !== "string" || !value.name.trim()) return bad();
    const fs: FileSystem = { rid: `ri.compass.main.filesystem.${crypto.randomUUID()}`, name: value.name, enrollmentRid: typeof value.enrollmentRid === "string" ? value.enrollmentRid : enrollmentRid, owningOrganizations: list(value.owningOrganizations ?? value.organizationRids), isDefault: false, isSystem: false, markedForDeletion: false, createdAt: new Date().toISOString() };
    state.filesystems.push(fs);
    return json(fs);
  });
  if (parts[0] === "migrate" && parts.length === 1 && method === "POST") return change((state) => {
    const source = state.filesystems.find(f => f.rid === (value?.sourceFileSystemRid ?? value?.fileSystemRid));
    const target = state.filesystems.find(f => f.rid === (value?.targetFileSystemRid ?? value?.destinationFileSystemRid));
    if (!source || !target || source === target || target.markedForDeletion || source.enrollmentRid !== target.enrollmentRid) return bad();
    target.owningOrganizations = [...new Set([...target.owningOrganizations, ...source.owningOrganizations])];
    source.owningOrganizations = [];
    if (source.isDefault) setDefault(state, target);
    return json(null);
  });
  if (parts[0] === "organizations" && parts[2] === "marked-without-filesystem" && parts.length === 3) {
    const organization = parts[1];
    if (method === "DELETE") return change(state => { if (!state.unmarked.includes(organization)) state.unmarked.push(organization); return json(null); });
    if (method === "GET") { const state = await load(); return json(!state.unmarked.includes(organization) && !state.filesystems.some(f => !f.markedForDeletion && f.owningOrganizations.includes(organization))); }
  }
  if (parts[0] === "enrollments" && parts.length >= 2) {
    const enrollment = parts[1];
    if (parts.length === 2 && method === "GET") return json((await load()).filesystems.filter(f => f.enrollmentRid === enrollment));
    if (parts.length === 3 && parts[2] === "default" && method === "GET") { const fs = (await load()).filesystems.find(f => f.enrollmentRid === enrollment && f.isDefault && !f.markedForDeletion); return fs ? json(fs) : missing(); }
    if (parts.length === 3 && parts[2] === "default" && method === "PUT") return change(state => { const fs = state.filesystems.find(f => f.rid === id(value) && f.enrollmentRid === enrollment && !f.markedForDeletion); if (!fs) return missing(); setDefault(state, fs); return json(null); });
  }
  if (parts.length === 1 && parts[0] === "by-id" && method === "PUT") { const ids = list(Array.isArray(value) ? value : value?.fileSystemRids); return json(Object.fromEntries((await load()).filesystems.filter(f => ids.includes(f.rid)).map(f => [f.rid, f]))); }
  if (parts.length === 1 && parts[0] === "system" && method === "GET") { const fs = (await load()).filesystems.find(f => f.isSystem); return fs ? json(fs) : missing(); }
  if ((parts.length === 1 && parts[0] === "default" && method === "GET") || (parts.join("/") === "default/on-behalf-of" && method === "PUT")) {
    const userId = typeof value === "string" ? value : value?.userId ?? value?.userRid;
    const organizations = organizationsOf(userId ?? currentUser().id);
    const state = await load();
    const fs = state.filesystems.find(f => f.isDefault && !f.markedForDeletion && f.owningOrganizations.some(o => organizations.includes(o))) ?? (!organizations.length ? state.filesystems.find(f => f.enrollmentRid === enrollmentRid && f.isDefault && !f.markedForDeletion) : undefined);
    return fs ? json(fs) : missing();
  }
  if (parts.length === 0 && method === "GET") return json({ catalogFileSystems: (await load()).filesystems });
  if (!parts.length) return undefined;
  if (parts.length === 1 && method === "GET") { const fs = (await load()).filesystems.find(f => f.rid === parts[0]); return fs ? json(fs) : missing(); }
  if (method === "DELETE" && parts.length === 1) return change(state => { const fs = state.filesystems.find(f => f.rid === parts[0]); if (!fs) return missing(); if (fs.isSystem) return bad(); fs.markedForDeletion = true; fs.isDefault = false; return json(null); });
  if (method !== "PUT") return undefined;
  return change(state => {
    const fs = state.filesystems.find(f => f.rid === parts[0]);
    if (!fs) return missing();
    if (parts[1] === "cancel-deletion" && parts.length === 2) fs.markedForDeletion = false;
    else if (parts[1] === "mark-as-default" && parts.length === 2 && !fs.markedForDeletion) setDefault(state, fs);
    else if (parts[1] === "mark-as-non-default" && parts.length === 2) fs.isDefault = false;
    else if (parts[1] === "add-organization" && parts.length === 3) fs.owningOrganizations = [...new Set([...fs.owningOrganizations, parts[2]])];
    else if (parts[1] === "reset" && parts.length === 2) fs.owningOrganizations = list(Array.isArray(value) ? value : value?.owningOrganizations ?? value?.organizationRids);
    else return bad();
    return json(null);
  });
};
