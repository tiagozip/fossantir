import { kvGet, pg } from "../db";
import { authorize } from "../lib/access";
import { conjureErrorResponse } from "../lib/conjure";
import { json, type Service } from "../router";

type Content = { contentRid: string; resourceRid: string; [key: string]: unknown };
type Element = { type: "archivableWelcomePageUpdateContent"; archivableWelcomePageUpdateContent: { toBeArchived: boolean; welcomePageUpdateContent: Content } };
type Row = { content: Content; archived_at: Date | null; updated_at: Date };
const namespace = "resource-updates";
const idOf = (el: Element) => el.archivableWelcomePageUpdateContent.welcomePageUpdateContent.contentRid;
const valid = (value: unknown, rid: string): value is Element => {
	if (!value || typeof value !== "object") return false;
	const el = value as Element;
	const item = el.archivableWelcomePageUpdateContent;
	return el.type === "archivableWelcomePageUpdateContent" && typeof item?.toBeArchived === "boolean" && typeof item.welcomePageUpdateContent?.contentRid === "string" && item.welcomePageUpdateContent.resourceRid === rid;
};
const rowsFor = async (rid: string) => await pg`select content, archived_at, updated_at from carbon_resource_updates where resource_rid = ${rid} order by updated_at, content_rid` as Row[];
const welcomePage = (rows: Row[]) => rows.filter((row) => !row.archived_at).map((row) => row.content);

const service = {
	name: "ResourceUpdatesWriteService",
	prefix: "/carbon-server/api/resource-updates",
	async handle(ctx) {
		const parts = ctx.path.slice(service.prefix.length).split("/").filter(Boolean).map(decodeURIComponent);
		if (!parts.length) return undefined;
		const [rid, action] = parts;
		if (ctx.method === "GET" && parts.length === 2 && action === "content") {
			const [row] = await pg`select content, resource_rid from carbon_resource_updates where content_rid = ${rid}`;
			if (!row || !(await authorize(row.resource_rid)).allowed) return conjureErrorResponse("NOT_FOUND");
			return json({ content: row.content });
		}
		if (ctx.method === "PUT" && parts.length === 2 && action === "write") {
			const body = await ctx.body();
			if (!Array.isArray(body?.updates) || body.updates.some((el: unknown) => !valid(el, rid)) || new Set(body.updates.map(idOf)).size !== body.updates.length) return conjureErrorResponse("INVALID_ARGUMENT");
			return pg.begin(async (tx) => {
				await tx`select pg_advisory_xact_lock(hashtext(${namespace + rid}))`;
				await tx`select pg_advisory_xact_lock(hashtext(${namespace + ":content"}))`;
				const [state] = await tx`select value from kv where namespace = ${namespace} and key = ${rid}`;
				const previous = state?.value?.updatedAt ?? new Date(0).toISOString();
				if (body.lastRead != null && body.lastRead !== previous) return conjureErrorResponse("CONFLICT");
				const ids = body.updates.map(idOf);
				const conflicts = await tx`select content_rid from carbon_resource_updates where content_rid = any(${ids}::text[]) and resource_rid <> ${rid}`;
				if (conflicts.length) return conjureErrorResponse("CONFLICT");
				await tx`delete from carbon_resource_updates where resource_rid = ${rid} and archived_at is null and not (content_rid = any(${ids}::text[]))`;
				const updatedAt = new Date(Math.max(Date.now(), Date.parse(previous) + 1)).toISOString();
				for (const el of body.updates as Element[]) {
					const { welcomePageUpdateContent: content, toBeArchived } = el.archivableWelcomePageUpdateContent;
					await tx`insert into carbon_resource_updates (content_rid, resource_rid, content, updated_at, archived_at) values (${content.contentRid}, ${rid}, ${content}, ${updatedAt}::timestamptz, ${toBeArchived ? updatedAt : null}::timestamptz) on conflict (content_rid) do update set content = excluded.content, updated_at = excluded.updated_at, archived_at = excluded.archived_at`;
				}
				const value = { updatedAt };
				await tx`insert into kv (namespace, key, value) values (${namespace}, ${rid}, ${value}) on conflict (namespace, key) do update set value = excluded.value, updated_at = now()`;
				return new Response(null, { status: 204 });
			});
		}
		if (ctx.method === "DELETE" && action === "delete" && (parts.length === 2 || parts.length === 3 && parts[2] === "all")) {
			const all = parts.length === 3;
			const body = all ? null : await ctx.body();
			if (!all && (!Array.isArray(body?.contents) || body.contents.some((v: unknown) => typeof v !== "string"))) return conjureErrorResponse("INVALID_ARGUMENT");
			await pg.begin(async (tx) => {
				await tx`select pg_advisory_xact_lock(hashtext(${namespace + rid}))`;
				if (all) await tx`delete from carbon_resource_updates where resource_rid = ${rid}`;
				else await tx`delete from carbon_resource_updates where resource_rid = ${rid} and content_rid = any(${body.contents}::text[])`;
				const [state] = await tx`select value from kv where namespace = ${namespace} and key = ${rid}`;
				const previous = state?.value?.updatedAt ?? new Date(0).toISOString();
				const value = { updatedAt: new Date(Math.max(Date.now(), Date.parse(previous) + 1)).toISOString() };
				await tx`insert into kv (namespace, key, value) values (${namespace}, ${rid}, ${value}) on conflict (namespace, key) do update set value = excluded.value, updated_at = now()`;
			});
			return new Response(null, { status: 204 });
		}
		if (ctx.method === "GET" && parts.length === 1) {
			const state = await kvGet<{ updatedAt: string }>(namespace, rid);
			return json({ updates: { welcomePage: welcomePage(await rowsFor(rid)) }, userLastSeen: state?.updatedAt ?? new Date(0).toISOString() });
		}
		if (ctx.method === "POST" && parts.length === 2 && action === "new") {
			const body = await ctx.body();
			const since = typeof body === "string" ? body : body?.lastSeen ?? body?.userLastSeen;
			const timestamp = typeof since === "string" ? Date.parse(since) : 0;
			if (!Number.isFinite(timestamp)) return conjureErrorResponse("INVALID_ARGUMENT");
			const rows = (await rowsFor(rid)).filter((row) => +row.updated_at > timestamp);
			return json({ updates: { welcomePage: welcomePage(rows) }, userLastSeen: new Date().toISOString() });
		}
		if (ctx.method === "POST" && parts.length === 2 && action === "all") {
			const body = await ctx.body();
			const rows = (await rowsFor(rid)).filter((row) => !body?.filterToArchivedOnly || row.archived_at);
			const offset = Math.max(0, Number(body?.pageToken) || 0);
			const size = Math.max(1, Math.min(100, Number(body?.pageSize) || 25));
			return json({ updateElements: rows.slice(offset, offset + size).map((row) => ({ type: "welcomePageUpdateContent", welcomePageUpdateContent: { ...row.content, ...(row.archived_at ? { archivedAt: row.archived_at } : {}) } })), nextPageToken: offset + size < rows.length ? String(offset + size) : null });
		}
		return undefined;
	},
} satisfies Service;
export default service;
