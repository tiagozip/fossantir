import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { type Ctx, json, type Service } from "../router";

type Group = {
  rid: string;
  marketplaceRid: string;
  createdBy: string;
  versionIds: string[];
  status: string;
  pendingActions: unknown[];
  createdAt: string;
  [key: string]: unknown;
};
const prefix = "/marketplace/api/draft-groups";
const namespace = "marketplace-draft-groups";
const missing = (rid: string) => resourceNotFound("Default:NotFound", { draftGroupRid: rid });
const invalid = () => invalidArgument();
const versions = (input: Record<string, unknown>) => {
  const ids = input.versionIds ?? input.versions ?? [];
  return Array.isArray(ids) && ids.every((id) => typeof id === "string" && id.length > 0) ? ids as string[] : undefined;
};
const read = async (rid: string) => {
  const group = await kvGet<Group>(namespace, rid);
  return group?.createdBy === currentUser().id ? group : undefined;
};
const update = async (rid: string, change: (group: Group) => Group) => transaction(async () => {
  await pg`select pg_advisory_xact_lock(hashtext(${namespace + rid}))`;
  const group = await read(rid);
  if (!group) return undefined;
  const next = change(group);
  await kvSet(namespace, rid, next);
  return next;
});

export default {
  name: "marketplace-draft-groups",
  prefix,
  async handle(ctx: Ctx) {
    const { path, method, url } = ctx;
    const rest = path.slice(prefix.length);
    if (!rest && method === "POST") {
      const input = await ctx.body();
      if (typeof input?.marketplaceRid !== "string" || !input.marketplaceRid.trim() || !versions(input)) return invalid();
      const group: Group = {
        ...input,
        rid: `ri.marketplace.main.draft-group.${crypto.randomUUID()}`,
        marketplaceRid: input.marketplaceRid,
        createdBy: currentUser().id,
        versionIds: [...new Set(versions(input))],
        status: "DRAFT",
        pendingActions: [],
        createdAt: new Date().toISOString(),
      };
      await migrate();
      await kvSet(namespace, group.rid, group);
      return json(group);
    }
    if (!rest && method === "GET") {
      await migrate();
      const marketplaceRid = url.searchParams.get("marketplaceRid");
      const start = Number(url.searchParams.get("pageToken") ?? 0);
      const limit = Number(url.searchParams.get("limit") ?? 50);
      if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) return invalid();
      const rows = await pg`select value from kv where namespace = ${namespace} order by value->>'createdAt' desc, key`;
      const groups = rows.map((row) => row.value as Group).filter((group) => group.createdBy === currentUser().id && (!marketplaceRid || group.marketplaceRid === marketplaceRid));
      return json({ draftGroups: groups.slice(start, start + limit), nextPageToken: start + limit < groups.length ? String(start + limit) : null });
    }
    const match = rest.match(/^\/([^/]+)(?:\/(status|versions|add-versions|remove-versions|remove-versions-v2|finalize|finalize\/cancel|pending-actions\/clear))?$/);
    if (!match) return undefined;
    const rid = decodeURIComponent(match[1]);
    const action = match[2];
    if (!action && method === "DELETE") {
      await migrate();
      return transaction(async () => {
        await pg`select pg_advisory_xact_lock(hashtext(${namespace + rid}))`;
        const rows = await pg`delete from kv where namespace = ${namespace} and key = ${rid} and value->>'createdBy' = ${currentUser().id} returning key`;
        return rows.length ? json({}) : missing(rid);
      });
    }
    if (method === "GET" && (!action || action === "status")) {
      const group = await read(rid);
      if (!group) return missing(rid);
      return json(action === "status" ? { status: group.status, pendingActions: group.pendingActions, versionIds: group.versionIds } : group);
    }
    if (!action || action === "status" || method !== (action === "versions" ? "PUT" : "POST")) return undefined;
    const input = (await ctx.body()) ?? {};
    if (typeof input !== "object" || Array.isArray(input)) return invalid();
    if (["versions", "add-versions", "remove-versions", "remove-versions-v2"].includes(action) && (!Array.isArray(input.versionIds ?? input.versions) || !versions(input))) return invalid();
    const group = await update(rid, (old) => {
      const ids = versions(input) ?? [];
      if (action === "versions") return { ...old, versionIds: [...new Set(ids)], status: "DRAFT" };
      if (action === "add-versions") return { ...old, versionIds: [...new Set([...old.versionIds, ...ids])], status: "DRAFT" };
      if (action === "remove-versions" || action === "remove-versions-v2") return { ...old, versionIds: old.versionIds.filter((id) => !ids.includes(id)), status: "DRAFT" };
      if (action === "finalize") return { ...old, status: "FINALIZED", pendingActions: Array.isArray(input.pendingActions) ? input.pendingActions : old.pendingActions };
      if (action === "finalize/cancel") return { ...old, status: "DRAFT" };
      if (action === "pending-actions/clear") return { ...old, pendingActions: [] };
      return old;
    });
    return group ? json(group) : missing(rid);
  },
} satisfies Service;
