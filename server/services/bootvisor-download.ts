import { createHash, randomBytes } from "node:crypto";
import { kvGet, pg } from "../db";
import { failedPrecondition, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const prefix = "/magritte-coordinator/api";
const aiFdePrefix = "/ai-fde/api";
const digest = (secret: string) => createHash("sha256").update(secret).digest("hex");
const agentExists = async (agentId: string) => ((await kvGet<Array<{rid: string}>>("magritte-coordinator", "agents")) ?? []).some(agent => agent.rid === agentId);

const service = {
 name: "bootvisor-download", prefix: `${prefix}/bootvisor`,
 handle: async ({path, method, url}) => {
  if (method !== "GET") return undefined;
  const activePrefix = path.startsWith(`${aiFdePrefix}/`) ? aiFdePrefix : prefix;
  const rest = path.slice(activePrefix.length);
  const issue = rest.match(/^\/bootvisor\/([^/]+)\/secret\/url$/);
  if (issue) {
   if (!currentUser().isAdmin) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
   const agentId = decodeURIComponent(issue[1]);
   if (!await agentExists(agentId)) return resourceNotFound(undefined, {agentId});
   const secret = randomBytes(32).toString("base64url");
   await pg`insert into bootvisor_download_secrets (secret_hash, agent_id, expires_at) values (${digest(secret)}, ${agentId}, now() + interval '10 minutes')`;
   return json({url: new URL(`${activePrefix}/create-bootvisor/secret/download/${secret}`, url.origin).toString()});
  }
  const download = rest.match(/^\/create-bootvisor\/secret\/(download|download-windows)\/([^/]+)$/);
  if (!download) return undefined;
  const filePath = download[1] === "download" ? process.env.FOSSANTIR_BOOTVISOR_LINUX_ARCHIVE : process.env.FOSSANTIR_BOOTVISOR_WINDOWS_ARCHIVE;
  if (!filePath || !await Bun.file(filePath).exists()) return failedPrecondition(undefined, {reason: "bootvisor archive is not configured"});
  const secretHash = digest(decodeURIComponent(download[2]));
  const rows = await pg`delete from bootvisor_download_secrets where secret_hash = ${secretHash} and expires_at > now() returning agent_id`;
  if (!rows.length) return resourceNotFound(undefined, {secret: "invalid or expired"});
  return new Response(Bun.file(filePath), {headers: {"content-type": "application/octet-stream", "cache-control": "no-store"}});
 }
} satisfies Service;

export const aiFdeBootvisorDownload: Service = {
 ...service,
 name: "ai-fde-bootvisor-download",
 prefix: `${aiFdePrefix}/bootvisor`,
};

export const bootvisorArchive: Service = {
 ...service,
 name: "bootvisor-archive",
 prefix: `${prefix}/create-bootvisor/secret`,
};

export const aiFdeBootvisorArchive: Service = {
 ...service,
 name: "ai-fde-bootvisor-archive",
 prefix: `${aiFdePrefix}/create-bootvisor/secret`,
};

export default service;
