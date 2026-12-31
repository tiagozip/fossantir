import type { Server, ServerWebSocket } from "bun";
import { kvGet, kvWriter } from "../db";
import { authorize, deniedResponse } from "../lib/access";
import { can } from "../lib/authz";
import { currentUser } from "../lib/current-user";
import { now, principals } from "../lib/store";
import { json, type Service } from "../router";
import { participantsOf } from "./approvals";
import { addNotification } from "./notifications";

const sockets = new Map<string, Set<ServerWebSocket<unknown>>>();

export const publish = (resourceId: string, event: unknown) => {
	const payload = JSON.stringify(event);
	for (const socket of sockets.get(resourceId) ?? []) socket.send(payload);
};

export const upgradeCommentsSubscription = async (
	req: Request,
	server: Pick<Server<unknown>, "upgrade">,
) => {
	const resourceId = new URL(req.url).searchParams.get("resourceId") ?? "";
	const decision = await authorize(resourceId);
	if (!decision.allowed) return deniedResponse(decision);
	const data = {
		open: (ws: ServerWebSocket<unknown>) => {
			const set = sockets.get(resourceId) ?? new Set();
			set.add(ws);
			sockets.set(resourceId, set);
		},
		close: (ws: ServerWebSocket<unknown>) => {
			const set = sockets.get(resourceId);
			set?.delete(ws);
			if (set?.size === 0) sockets.delete(resourceId);
		},
	};
	if (server.upgrade(req, { data })) return undefined;
	return new Response("expected websocket", { status: 426 });
};

export type Comment = {
	id: string;
	locator: string | null;
	content: { text: string; references: unknown[] };
	context?: unknown;
	threadId?: string;
	visibility?: "ALL" | "PALANTIR_SUPPORT";
	createdBy: { userId: string; time: string };
	lastModifiedBy: { userId: string; time: string };
	reactions: Record<string, string[]>;
};

type PageRequest = {
	resourceId: string;
	locator?: string | null;
	nextPageToken?: number | null;
	pageSize?: number;
	sortOrder?: "OLDEST_TO_NEWEST" | "NEWEST_TO_OLDEST" | null;
};

const realm = "fossantir";
const stored =
	(await kvGet<Record<string, Comment[]>>("comments", "by-resource")) ?? {};
const commentsByResource = new Map<string, Comment[]>(Object.entries(stored));
const saveComments = kvWriter("comments", "by-resource", () =>
	Object.fromEntries(commentsByResource),
);

const notifyTaskComment = (rid: string, comment: Comment) => {
	const task = participantsOf(rid);
	if (!task) return;
	const author = comment.createdBy.userId;
	const others = listOf(rid).map((entry) => entry.createdBy.userId);
	const recipients = new Set([task.creator, ...task.reviewers, ...others]);
	recipients.delete(author);
	for (const recipient of recipients)
		void addNotification(
			recipient,
			"foundry-comments:comment-created",
			{
				author: { id: author },
				resource: { rid },
				commentText: comment.content.text,
			},
			null,
			null,
			author,
		);
};

export const actorId = (req: Request) => {
	const user = currentUser();
	if (!user.isAdmin) return user.id;
	return req.headers.get("on-behalf-of")?.trim() || user.id;
};

export const mayEditComment = (comment: Comment, actor: string) =>
	currentUser().isAdmin || comment.createdBy.userId === actor;

export const mayDeleteComment = async (
	resourceRid: string,
	comment: Comment,
	actor: string,
) => {
	if (mayEditComment(comment, actor)) return true;
	return moderates(resourceRid);
};

const moderates = (rid: string) =>
	can(currentUser().id, rid, "comments:delete-comment-other-users", true);

const forbidden = () =>
	json(
		{
			errorCode: "PERMISSION_DENIED",
			errorName: "Default:PermissionDenied",
			errorInstanceId: crypto.randomUUID(),
			parameters: {},
		},
		{ status: 403 },
	);

const mayRewrite = async (rid: string, comment: Comment, patch: CommentPatch, actor: string) =>
	patch.content === undefined ||
	mayEditComment(comment, actor) ||
	(await moderates(rid));

const safeDecode = (s: string) => {
	try {
		return decodeURIComponent(s);
	} catch {
		return s;
	}
};

export const listOf = (rid: string) => commentsByResource.get(rid) ?? [];

export const saveList = (rid: string, list: Comment[]) => {
	commentsByResource.set(rid, list);
	return saveComments();
};

export const referencesIn = (texts: string[]) =>
	principals
		.filter(
			(p) =>
				p.type === "user" && texts.some((t) => t.includes(`@${p.username}`)),
		)
		.map((p) => ({
			type: "user",
			user: {
				id: p.id,
				username: p.username,
				displayName: p.displayName,
				realm,
			},
		}));

const pageOf = (req: PageRequest) => {
	const pageSize = Math.min(Math.max(req.pageSize ?? 15, 1), 100);
	const locator = typeof req.locator === "string" ? req.locator : null;
	const matching = listOf(req.resourceId).filter(
		(c) => locator === null || c.locator === locator,
	);
	if (req.sortOrder === "NEWEST_TO_OLDEST") matching.reverse();
	const offset = Number.isInteger(req.nextPageToken)
		? Math.max(req.nextPageToken as number, 0)
		: 0;
	const end = offset + pageSize;
	const comments = matching.slice(offset, end);
	return {
		comments,
		nextPageToken: end < matching.length ? end : null,
		totalCommentCount: matching.length,
		resolvedReferences: referencesIn(comments.map((c) => c.content.text)),
	};
};

export const commentResponse = (comment: Comment) => ({
	comment,
	resolvedReferences: referencesIn([comment.content.text]),
});

const isRecord = (v: unknown): v is Record<string, unknown> =>
	typeof v === "object" && v !== null && !Array.isArray(v);

type CommentPatch = {
	content?: { text?: string; references?: unknown[] };
	context?: unknown;
};

const validPatch = (patch: CommentPatch | null | undefined) => {
	if (!isRecord(patch)) return "update body is required";
	if (patch.content === undefined && patch.context === undefined)
		return "content or context is required";
	if (
		patch.content !== undefined &&
		(typeof patch.content?.text !== "string" || !patch.content.text.trim())
	)
		return "comment text is required";
	return null;
};

const applyPatch = (comment: Comment, patch: CommentPatch, userId: string) => {
	if (patch.content)
		comment.content = {
			text: patch.content.text as string,
			references: Array.isArray(patch.content.references)
				? patch.content.references
				: comment.content.references,
		};
	if (patch.context !== undefined)
		comment.context =
			isRecord(comment.context) && isRecord(patch.context)
				? { ...comment.context, ...patch.context }
				: patch.context;
	comment.lastModifiedBy = { userId, time: now() };
};

export const notFound = (commentId: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { commentId },
		},
		{ status: 404 },
	);

export const invalidArgument = (message: string) =>
	json(
		{
			errorCode: "INVALID_ARGUMENT",
			errorName: "Default:InvalidArgument",
			errorInstanceId: crypto.randomUUID(),
			parameters: { message },
		},
		{ status: 400 },
	);

const svc: Service = {
	name: "comments",
	prefix: "/comments/api",
	handle: async ({ req: httpReq, path, method, body }) => {
		const rest = path.slice("/comments/api".length);
		const seg = rest.split("/").filter(Boolean).map(safeDecode);

		if (
			method === "POST" &&
			(rest === "/comments/page-v2" || rest === "/comments/page")
		) {
			const req = (await body()) as PageRequest | null;
			if (typeof req?.resourceId !== "string")
				return invalidArgument("resourceId is required");
			return json(pageOf(req));
		}

		if (
			method === "POST" &&
			(rest === "/comments/batch/page-v2" || rest === "/comments/batch/page")
		) {
			const req = (await body()) as { requests?: PageRequest[] };
			const requests = Array.isArray(req?.requests) ? req.requests : [];
			return json({
				responses: requests.map((request) => ({
					request,
					response: pageOf(request),
				})),
			});
		}

		if (method === "POST" && rest === "/comments/counts") {
			const req = (await body()) as {
				resources?: { rid?: string; locator?: string | null }[];
			};
			const resources = Array.isArray(req?.resources) ? req.resources : [];
			const responses: Record<
				string,
				{ totalCount: number; locatorCounts: Record<string, number> }
			> = {};
			for (const { rid, locator } of resources) {
				if (typeof rid !== "string") continue;
				const list = listOf(rid);
				const entry = responses[rid] ?? {
					totalCount: list.length,
					locatorCounts: {},
				};
				if (typeof locator === "string")
					entry.locatorCounts[locator] = list.filter(
						(c) => c.locator === locator,
					).length;
				responses[rid] = entry;
			}
			return json({ responses });
		}

		if (method === "POST" && rest === "/comments/batch") {
			const req = (await body()) as { requests?: PageRequest[] };
			const requests = Array.isArray(req?.requests) ? req.requests : [];
			return json({
				responses: requests.map((request) => {
					const { comments, resolvedReferences } = pageOf({
						...request,
						pageSize: 100,
						nextPageToken: null,
					});
					return { request, response: { comments, resolvedReferences } };
				}),
			});
		}

		if (seg.length === 2 && seg[1] === "comments" && method === "GET") {
			const locator = new URL(httpReq.url).searchParams.get("locator");
			const comments = listOf(seg[0]).filter(
				(c) => locator === null || c.locator === locator,
			);
			return json({
				comments,
				resolvedReferences: referencesIn(comments.map((c) => c.content.text)),
			});
		}

		if (seg.length === 2 && seg[1] === "comments" && method === "PUT") {
			const payload = (await body()) as {
				requests?: Record<string, CommentPatch>;
			};
			const requests = isRecord(payload?.requests) ? payload.requests : {};
			const list = listOf(seg[0]);
			const updates: [Comment, CommentPatch][] = [];
			for (const [id, patch] of Object.entries(requests)) {
				const comment = list.find((c) => c.id === id);
				if (!comment) return notFound(id);
				const problem = validPatch(patch);
				if (problem) return invalidArgument(problem);
				updates.push([comment, patch]);
			}
			const actor = actorId(httpReq);
			for (const [comment, patch] of updates)
				if (!(await mayRewrite(seg[0], comment, patch, actor))) return forbidden();
			const comments: Record<string, Comment> = {};
			for (const [comment, patch] of updates) {
				applyPatch(comment, patch, actor);
				comments[comment.id] = comment;
				publish(seg[0], {
					type: "updated",
					updated: commentResponse(comment),
				});
			}
			await saveComments();
			return json({
				comments,
				resolvedReferences: referencesIn(
					updates.map(([c]) => c.content.text),
				),
			});
		}

		if (seg.length === 2 && seg[1] === "comments" && method === "POST") {
			const req = (await body()) as {
				content?: { text?: string; references?: unknown[] };
				locator?: string | null;
				context?: unknown;
				threadId?: string | null;
			};
			const text = req?.content?.text ?? "";
			if (typeof text !== "string" || !text.trim())
				return invalidArgument("comment text is required");
			const author = { userId: actorId(httpReq), time: now() };
			const comment: Comment = {
				id: crypto.randomUUID(),
				locator: typeof req.locator === "string" ? req.locator : null,
				content: {
					text,
					references: Array.isArray(req.content?.references)
						? req.content.references
						: [],
				},
				createdBy: author,
				lastModifiedBy: author,
				reactions: {},
			};
			if (req.context !== undefined && req.context !== null)
				comment.context = req.context;
			if (typeof req.threadId === "string") comment.threadId = req.threadId;
			await saveList(seg[0], [...listOf(seg[0]), comment]);
			notifyTaskComment(seg[0], comment);
			publish(seg[0], { type: "created", created: commentResponse(comment) });
			return json(commentResponse(comment));
		}

		if (
			seg.length === 3 &&
			seg[1] === "comments" &&
			seg[2] === "by-id" &&
			method === "PUT"
		) {
			const req = (await body()) as string[] | { commentIds?: string[] };
			const ids = Array.isArray(req) ? req : (req?.commentIds ?? []);
			const comments: Record<string, Comment> = {};
			for (const c of listOf(seg[0]))
				if (ids.includes(c.id)) comments[c.id] = c;
			return json({ comments });
		}

		if (seg.length === 3 && seg[1] === "comments" && method === "PUT") {
			const comment = listOf(seg[0]).find((c) => c.id === seg[2]);
			if (!comment) return notFound(seg[2]);
			const patch = (await body()) as CommentPatch;
			const problem = validPatch(patch);
			if (problem) return invalidArgument(problem);
			const actor = actorId(httpReq);
			if (!(await mayRewrite(seg[0], comment, patch, actor))) return forbidden();
			applyPatch(comment, patch, actor);
			publish(seg[0], { type: "updated", updated: commentResponse(comment) });
			await saveComments();
			return json(commentResponse(comment));
		}

		if (seg.length === 3 && seg[1] === "comments" && method === "DELETE") {
			const target = listOf(seg[0]).find((c) => c.id === seg[2]);
			const existed = Boolean(target);
			if (target && !(await mayDeleteComment(seg[0], target, actorId(httpReq))))
				return forbidden();
			await saveList(
				seg[0],
				listOf(seg[0]).filter((c) => c.id !== seg[2]),
			);
			if (existed)
				publish(seg[0], { type: "deleted", deleted: { commentId: seg[2] } });
			return new Response(null, { status: 204 });
		}

		if (
			seg.length === 4 &&
			seg[1] === "comments" &&
			seg[3] === "reactions" &&
			method === "POST"
		) {
			const comment = listOf(seg[0]).find((c) => c.id === seg[2]);
			if (!comment) return notFound(seg[2]);
			const req = (await body()) as { reaction?: string };
			const reaction = req?.reaction;
			if (!reaction) return invalidArgument("reaction is required");
			const actor = actorId(httpReq);
			const users = comment.reactions[reaction] ?? [];
			comment.reactions = {
				...comment.reactions,
				[reaction]: users.includes(actor) ? users : [...users, actor],
			};
			await saveComments();
			publish(seg[0], {
				type: "reactionAdded",
				reactionAdded: commentResponse(comment),
			});
			return json(commentResponse(comment));
		}

		if (
			seg.length === 5 &&
			seg[1] === "comments" &&
			seg[3] === "reactions" &&
			method === "DELETE"
		) {
			const comment = listOf(seg[0]).find((c) => c.id === seg[2]);
			if (!comment) return notFound(seg[2]);
			const actor = actorId(httpReq);
			const remaining = (comment.reactions[seg[4]] ?? []).filter(
				(id) => id !== actor,
			);
			const reactions = { ...comment.reactions };
			if (remaining.length) reactions[seg[4]] = remaining;
			else delete reactions[seg[4]];
			comment.reactions = reactions;
			await saveComments();
			publish(seg[0], {
				type: "reactionDeleted",
				reactionDeleted: commentResponse(comment),
			});
			return json(commentResponse(comment));
		}

		return undefined;
	},
};

export default svc;
