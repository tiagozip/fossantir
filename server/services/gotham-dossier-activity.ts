import { authorize, READ, WRITE } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { listUsers } from "../lib/accounts";
import { migrate, pg, transaction } from "../db";
import { type Ctx, json, type Service } from "../router";

const prefix = "/gotham/api/v1/dossiers";
const text = (value: unknown) => typeof value === "string" ? value.trim().slice(0, 10_000) : "";
const denied = () => json({ errorCode: "PERMISSION_DENIED", errorName: "Gotham:PermissionDenied" }, 403);
const missing = () => json({ errorCode: "NOT_FOUND", errorName: "Gotham:ThreadNotFound" }, 404);

const can = async (id: string, operation: string) => (await authorize(id, operation, currentUser())).allowed;
const exists = async (id: string) => (await pg`select 1 from gotham_items where kind = 'dossiers' and id = ${id}`).length > 0;
const authorView = async () => {
	const users = await listUsers();
	return new Map(users.map((user) => [user.id, { id: user.id, displayName: user.displayName || user.username, username: user.username }]));
};
const load = async (dossierId: string) => {
	const [threads, replies, events, authors] = await Promise.all([
		pg`select id::text, body, author_id, created_at, resolved_at, resolved_by from gotham_dossier_threads where dossier_id = ${dossierId} order by created_at, id`,
		pg`select r.id::text, r.thread_id::text, r.body, r.author_id, r.created_at from gotham_dossier_replies r join gotham_dossier_threads t on t.id = r.thread_id where t.dossier_id = ${dossierId} order by r.created_at, r.id`,
		pg`select id::text, thread_id::text, kind, actor_id, created_at, detail from gotham_dossier_activity_events where dossier_id = ${dossierId} order by created_at, id`,
		authorView(),
	]);
	const latestEvent = new Map<string, string>();
	for (const event of events) latestEvent.set(String(event.thread_id), event.created_at.toISOString());
	const byThread = new Map<string, Record<string, unknown>[]>();
	for (const reply of replies) {
		const key = String(reply.thread_id);
		const values = byThread.get(key) ?? [];
		values.push({ id: reply.id, body: reply.body, authorId: reply.author_id, author: authors.get(String(reply.author_id)), createdAt: reply.created_at.toISOString() });
		byThread.set(key, values);
	}
	return {
		threads: threads.map((thread) => {
			const threadReplies = byThread.get(String(thread.id)) ?? [];
			const latestReply = threadReplies.at(-1)?.createdAt;
			return {
				id: thread.id,
				body: thread.body,
				authorId: thread.author_id,
				author: authors.get(String(thread.author_id)),
				createdAt: thread.created_at.toISOString(),
				updatedAt: [thread.created_at.toISOString(), latestReply, thread.resolved_at?.toISOString(), latestEvent.get(String(thread.id))].filter(Boolean).sort().at(-1),
				resolvedAt: thread.resolved_at?.toISOString() ?? null,
				resolvedBy: thread.resolved_by,
				replies: threadReplies,
			};
		}).sort((a, b) => String(a.updatedAt).localeCompare(String(b.updatedAt))),
		events: events.map((event) => ({ id: event.id, threadId: event.thread_id, kind: event.kind, actorId: event.actor_id, actor: authors.get(String(event.actor_id)), createdAt: event.created_at.toISOString(), detail: event.detail })),
	};
};

export const gothamDossierActivityRoute = async (ctx: Ctx): Promise<Response | undefined> => {
	if (!ctx.path.startsWith(`${prefix}/`)) return undefined;
	const match = ctx.path.slice(prefix.length + 1).match(/^([^/]+)\/activity(?:\/([^/]+)(?:\/(replies|resolve))?)?$/);
	if (!match) return undefined;
	await migrate();
	const dossierId = decodeURIComponent(match[1]);
	const threadId = match[2];
	const action = match[3];
	if (threadId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(threadId)) return missing();
	if (!(await exists(dossierId))) return json({ errorCode: "NOT_FOUND", errorName: "Gotham:DossierNotFound" }, 404);
	const allowedMethod = !threadId && (ctx.method === "GET" || ctx.method === "POST") || Boolean(threadId && action === "replies" && ctx.method === "POST") || Boolean(threadId && action === "resolve" && ctx.method === "PUT");
	if (!allowedMethod) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Gotham:MethodNotAllowed" }, 405);
	if (!(await can(dossierId, ctx.method === "GET" ? READ : WRITE))) return denied();
	const actor = currentUser().id;
	if (ctx.method === "GET" && !threadId) {
		const result = await load(dossierId);
		const [read] = await pg`select read_at from gotham_dossier_activity_reads where dossier_id = ${dossierId} and user_id = ${actor}`;
		const readAt = read?.read_at?.toISOString() ?? null;
		await pg`insert into gotham_dossier_activity_reads (dossier_id, user_id, read_at) values (${dossierId}, ${actor}, now()) on conflict (dossier_id, user_id) do update set read_at = excluded.read_at`;
		return json({ ...result, readAt });
	}
	const input = await ctx.body();
	if (ctx.method === "POST" && !threadId) {
		const body = text(input?.body);
		if (!body) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Gotham:EmptyComment" }, 400);
		const id = crypto.randomUUID();
		await transaction(async () => {
			await pg`insert into gotham_dossier_threads (id, dossier_id, body, author_id) values (${id}, ${dossierId}, ${body}, ${actor})`;
			await pg`insert into gotham_dossier_activity_events (id, dossier_id, thread_id, kind, actor_id) values (${crypto.randomUUID()}, ${dossierId}, ${id}, 'commented', ${actor})`;
		});
		return json(await load(dossierId), 201);
	}
	const [thread] = threadId ? await pg`select id, resolved_at from gotham_dossier_threads where id = ${threadId} and dossier_id = ${dossierId}` : [];
	if (!thread) return missing();
	if (ctx.method === "POST" && action === "replies") {
		const body = text(input?.body);
		if (!body) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Gotham:EmptyReply" }, 400);
		await transaction(async () => {
			await pg`insert into gotham_dossier_replies (id, thread_id, body, author_id) values (${crypto.randomUUID()}, ${threadId}, ${body}, ${actor})`;
			await pg`insert into gotham_dossier_activity_events (id, dossier_id, thread_id, kind, actor_id) values (${crypto.randomUUID()}, ${dossierId}, ${threadId}, 'replied', ${actor})`;
		});
		return json(await load(dossierId), 201);
	}
	if (ctx.method === "PUT" && action === "resolve") {
		const resolved = input?.resolved !== false;
		await transaction(async () => {
			await pg`update gotham_dossier_threads set resolved_at = ${resolved ? new Date() : null}, resolved_by = ${resolved ? actor : null} where id = ${threadId}`;
			await pg`insert into gotham_dossier_activity_events (id, dossier_id, thread_id, kind, actor_id) values (${crypto.randomUUID()}, ${dossierId}, ${threadId}, ${resolved ? "resolved" : "reopened"}, ${actor})`;
		});
		return json(await load(dossierId));
	}
	return undefined;
};

export default { name: "gotham-dossier-activity", prefix, handle: gothamDossierActivityRoute } satisfies Service;
