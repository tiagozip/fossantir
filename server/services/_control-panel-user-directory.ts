import { kvGet, kvSet } from "../db";
import { AccountError, clearPassword, createUser, deletePasskey, deleteUser, deleteUserSessions, findUserByEmail, getUser, listUsers, passkeysFor, renamePasskey, updateUser, type User } from "../lib/accounts";
import { currentUser } from "../lib/current-user";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { json, type Ctx } from "../router";
import { directoryRid } from "./stargate";

const error = (status: number, code: string, message: string) => json({errorCode: code, errorName: status === 404 ? "ControlPanel:NotFound" : `Default:${status === 403 ? "PermissionDenied" : "InvalidArgument"}`, errorInstanceId: crypto.randomUUID(), parameters: {message}}, {status});
const idOf = (rid: string) => rid.replace("ri.stargate..user.", "");
const validEmail = (email: unknown): email is string => typeof email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
export const emailAvailability = (email: unknown, taken: boolean) => ({isAvailable: !validEmail(email) ? "INVALID" : taken ? "IN_USE" : "AVAILABLE", organizationHasRuleForEmail: false});
const ownPath = (method: string, parts: string[], userId: string) => {
 if (parts[1] === "user") return idOf(parts[2] ?? "") === userId && (method === "GET" || parts[3] === "passkey");
 return method === "GET" && parts[2] === "migration-status";
};
const userQuota = () => {
 const configured = Number(process.env.FOSSANTIR_MAX_USERS ?? 10000);
 return Number.isSafeInteger(configured) && configured >= 0 ? configured : 10000;
};
const record = (user: User) => {
 const [givenName, ...family] = user.displayName.split(" ");
 return {userDirectoryUserRid: `ri.stargate..user.${user.id}`, userDirectoryRid: directoryRid, email: user.email, givenName, familyName: family.join(" "), multipassUserId: user.id, lastModifiedAt: {time: user.createdAt, userId: currentUser().id}, state: user.status === "active" ? "USER_SIGNUP_COMPLETED" : "USER_DISABLED", lastLoginDate: user.lastSeenAt, phone: null};
};

const directoryRoutes: Record<string, RegExp> = {
 GET: /^\/user-directory\/(?:user(?:\/[^/]+(?:\/passkeys)?)?|enrollment\/[^/]+|is-palantir-user|[^/]+\/(?:migration-status|quotas|export|user))$/,
 POST: /^\/user-directory(?:\/[^/]+\/user(?:\/[^/]+\/(?:privileged-reset-account|reset-account))?)?$/,
 PUT: /^\/user-directory\/(?:user\/[^/]+(?:\/passkey)?|[^/]+\/(?:migration-status|check-email|is-email-available|user\/[^/]+\/set-enabled-status))$/,
 DELETE: /^\/user-directory\/user\/[^/]+(?:\/passkey)?$/,
};

export const handleUserDirectory = async (path: string, method: string, body: Ctx["body"]) => {
 if (!directoryRoutes[method]?.test(path)) return undefined;
 const parts = path.split("/").filter(Boolean).map(decodeURIComponent);
 const user = currentUser();
 if (method === "GET" && path === "/user-directory/user") {
  const found = await getUser(user.id);
  return json(found ? record(found) : null);
 }
 if (method === "GET" && path === "/user-directory/is-palantir-user") {
  const found = await getUser(user.id);
  return json({isPalantirUser: found?.roles.includes("support") ?? false});
 }
 if (!user.isAdmin && !ownPath(method, parts, user.id)) return error(403, "PERMISSION_DENIED", "directory administration requires an administrator");
 try {
  if (parts.length === 1 && method === "POST") {
   const input = (await body()) ?? {};
   await kvSet("stargate", "directory", {name: String(input.name ?? "fossantir"), enrollmentRid: String(input.enrollmentRid ?? enrollmentRid), updatedAt: new Date().toISOString()});
   return json(directoryRid);
  }
  if (parts[1] === "enrollment" && method === "GET") {
   const settings = await kvGet<{enrollmentRid?: string}>("stargate", "directory");
   return json(parts[2] === (settings?.enrollmentRid ?? enrollmentRid) ? [directoryRid] : []);
  }
  if (parts[1] === "user" && parts[2]) {
   const found = await getUser(idOf(parts[2]));
   if (!found) return error(404, "NOT_FOUND", "user not found");
   if (parts[3] === "passkeys" && method === "GET") return json((await passkeysFor(found.id)).map((key) => ({id: key.id, description: key.name, whenCreated: key.createdAt, lastUsed: key.lastUsedAt})));
   if (parts[3] === "passkey" && ["PUT", "DELETE"].includes(method)) {
    const input = (await body()) ?? {};
    const key = (await passkeysFor(found.id)).find((key) => key.id === input.passkeyId);
    if (!key) return error(404, "NOT_FOUND", "passkey not found");
    if (method === "PUT") {
     if (typeof input.description !== "string" || !input.description.trim() || input.description.length > 100) return error(400, "INVALID_ARGUMENT", "passkey description must contain 1 to 100 characters");
     await renamePasskey(found.id, key.id, input.description.trim());
    } else await deletePasskey(found.id, key.id);
    return json(null);
   }
   if (parts.length !== 3) return undefined;
   if (method === "GET") return json(record(found));
   if (method === "DELETE") {
    if (found.id === user.id) return error(400, "INVALID_ARGUMENT", "cannot delete yourself");
    await deleteUser(found.id);
    return json(null);
   }
   if (method === "PUT") {
    const input = (await body()) ?? {};
    if (input.email != null) {
     if (!validEmail(input.email)) return error(400, "INVALID_ARGUMENT", "invalid email");
     const holder = await findUserByEmail(input.email);
     if (holder && holder.id !== found.id) return error(400, "INVALID_ARGUMENT", "email is already in use");
    }
    await updateUser(found.id, {email: input.email ?? undefined, displayName: [input.givenName ?? record(found).givenName, input.familyName ?? record(found).familyName].join(" ").trim()});
    return json(null);
   }
   return undefined;
  }
  if (parts.length === 3 && parts[2] === "migration-status" && method === "GET" && (parts[1] === directoryRid || parts[1] === directoryRid.split(".").at(-1))) {
   return json((await kvGet("stargate", "migration-status")) ?? "NOT_STARTED");
  }
  if (parts[1] !== directoryRid) return error(404, "NOT_FOUND", "directory not found");
  if (parts[2] === "migration-status") {
   if (method === "PUT") {
    const input = await body();
    const status = typeof input === "string" ? input : input?.status;
    if (!["NOT_STARTED", "IN_PROGRESS", "COMPLETE", "FAILED"].includes(status)) return error(400, "INVALID_ARGUMENT", "invalid migration status");
    await kvSet("stargate", "migration-status", status);
    return json(null);
   }
  }
  if (parts[2] === "quotas" && method === "GET") {
   const count = (await listUsers()).length;
   const quota = userQuota();
   return json({maxUsers: {status: count >= quota ? "HIT" : "OK", usage: {type: "exact", exact: {quotaValue: quota, usage: count}}}, maxUserPasskeys: 4, palantirActionsAllowed: false});
  }
  if (parts[2] === "export" && method === "GET") return json((await listUsers()).map(record));
  if (["check-email", "is-email-available"].includes(parts[2]) && method === "PUT") {
   const input = await body();
   const email = typeof input === "string" ? input : input?.email;
   const availability = emailAvailability(email, validEmail(email) && Boolean(await findUserByEmail(email)));
   return json(parts[2] === "is-email-available" ? availability.isAvailable === "AVAILABLE" : availability);
  }
  if (parts[2] === "user" && parts.length === 3) {
   if (method === "GET") return json((await listUsers()).map(record));
   if (method === "POST") {
    const input = (await body()) ?? {};
    const email = String(input.email ?? "");
    if (!validEmail(email)) return error(400, "INVALID_ARGUMENT", "invalid email");
    if ((await listUsers()).length >= userQuota()) return error(400, "INVALID_ARGUMENT", "user quota reached");
    if (await findUserByEmail(email)) return error(400, "INVALID_ARGUMENT", "email is already in use");
    const found = await createUser({username: input.username ?? email, email, displayName: [input.givenName, input.familyName].filter(Boolean).join(" ")});
    return json(record(found).userDirectoryUserRid);
   }
  }
  if (parts[2] === "user" && parts[3]) {
   const found = await getUser(idOf(parts[3]));
   if (!found) return error(404, "NOT_FOUND", "user not found");
   if (parts[4] === "set-enabled-status" && method === "PUT") {
    const input = (await body()) ?? {};
    if (typeof input.enabled !== "boolean") return error(400, "INVALID_ARGUMENT", "enabled must be boolean");
    if (!input.enabled && found.id === user.id) return error(400, "INVALID_ARGUMENT", "cannot disable yourself");
    await updateUser(found.id, {status: input.enabled ? "active" : "disabled"});
    if (!input.enabled) await deleteUserSessions(found.id);
    return json(null);
   }
   if (["reset-account", "privileged-reset-account"].includes(parts[4]) && method === "POST") {
    await clearPassword(found.id);
    await deleteUserSessions(found.id);
    return json({});
   }
  }
  return undefined;
 } catch (e) {
  if (e instanceof AccountError) return error(e.status, e.status === 404 ? "NOT_FOUND" : "INVALID_ARGUMENT", e.message);
  throw e;
 }
};
