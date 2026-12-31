import { kvGet, kvWriter } from "../db";
import { currentUser } from "../lib/current-user";
import { now, principals } from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import { addNotification } from "./notifications";

type Note = {
	id: string;
	objectRid: string;
	threadId: string;
	text: string;
	mentions: string[];
	author: string;
	createdAt: string;
	resolved: boolean;
};

type BriefingItem =
	| { kind: "object"; objectRid: string; title?: string }
	| { kind: "map"; lat: number; lon: number; zoom?: number; label?: string }
	| { kind: "note"; text: string };

type Briefing = {
	id: string;
	title: string;
	items: BriefingItem[];
	shareToken: string;
	createdBy: string;
	createdAt: string;
	updatedAt: string;
};

const stored = (await kvGet<{ notes: Note[]; briefings: Briefing[] }>(
	"fossantir-annotations",
	"state",
)) ?? { notes: [], briefings: [] };
const notes: Note[] = stored.notes;
const briefings = new Map(stored.briefings.map((entry) => [entry.id, entry]));
const save = kvWriter("fossantir-annotations", "state", () => ({
	notes,
	briefings: [...briefings.values()],
}));

const prefix = "/fossantir/api/annotations";
const appHtml = new URL(
	"../../examples/apps/briefings/index.html",
	import.meta.url,
);

export const parseMentions = (text: string) => {
	const names = new Set(
		[...text.matchAll(/(?:^|[^\w@])@([\w.-]+)/g)].map((match) =>
			match[1].toLowerCase(),
		),
	);
	return principals
		.filter(
			(entry) =>
				entry.type === "user" && names.has(entry.username.toLowerCase()),
		)
		.map((entry) => entry.id);
};

const threadsOf = (objectRid: string) => {
	const threads = new Map<string, Note[]>();
	for (const note of notes.filter((entry) => entry.objectRid === objectRid)) {
		const list = threads.get(note.threadId) ?? [];
		list.push(note);
		threads.set(note.threadId, list);
	}
	return [...threads].map(([threadId, list]) => ({
		threadId,
		resolved: list[0].resolved,
		notes: list,
	}));
};

const validItem = (item: BriefingItem) => {
	if (item?.kind === "object") return typeof item.objectRid === "string";
	if (item?.kind === "map")
		return Number.isFinite(item.lat) && Number.isFinite(item.lon);
	if (item?.kind === "note") return typeof item.text === "string";
	return false;
};

const publicBriefing = (briefing: Briefing) => ({
	...briefing,
	items: briefing.items.map((item) =>
		item.kind === "object"
			? { ...item, threads: threadsOf(item.objectRid) }
			: item,
	),
});

const bad = (error: string, status = 400) => json({ error }, { status });

const mayUse = (briefing: Briefing) => {
	const user = currentUser();
	return briefing.createdBy === user.id || user.isAdmin;
};

const addNote = async (
	objectRid: string,
	payload: { text?: unknown } | undefined,
	threadId?: string,
) => {
	const text = typeof payload?.text === "string" ? payload.text.trim() : "";
	if (!text) return bad("text is required");
	const author = currentUser().id;
	const note: Note = {
		id: crypto.randomUUID(),
		objectRid,
		threadId: threadId ?? crypto.randomUUID(),
		text,
		mentions: parseMentions(text),
		author,
		createdAt: now(),
		resolved: false,
	};
	notes.push(note);
	await save();
	for (const userId of note.mentions.filter((id) => id !== author))
		void addNotification(userId, "fossantir-annotations:mention", {
			objectRid,
			threadId: note.threadId,
			noteId: note.id,
			text,
		});
	return json(note, { status: 201 });
};

export default {
	name: "fossantir-annotations",
	prefix,
	async handle({ path, method, body }: Ctx) {
		const rest = path
			.slice(prefix.length)
			.split("/")
			.filter(Boolean)
			.map(decodeURIComponent);
		const [head, a, b, c, d] = rest;
		if (head === "app" && method === "GET")
			return new Response(Bun.file(appHtml), {
				headers: { "content-type": "text/html; charset=utf-8" },
			});
		if (head === "objects" && a && !b && method === "GET")
			return json({ objectRid: a, threads: threadsOf(a) });
		if (head === "objects" && a && b === "threads" && !c && method === "POST")
			return addNote(a, await body());
		if (head === "objects" && a && b === "threads" && c) {
			const thread = notes.filter(
				(entry) => entry.objectRid === a && entry.threadId === c,
			);
			if (!thread.length) return bad("thread not found", 404);
			if (method === "POST" && !d) return addNote(a, await body(), c);
			if (method === "PUT" && d === "resolve") {
				const resolved = (await body())?.resolved !== false;
				for (const note of thread) note.resolved = resolved;
				await save();
				return json({ threadId: c, resolved });
			}
		}
		if (head === "mentions" && method === "GET") {
			const userId = currentUser().id;
			return json({
				notes: notes.filter((entry) => entry.mentions.includes(userId)),
			});
		}
		if (head === "briefings" && !a && method === "GET")
			return json({ briefings: [...briefings.values()].filter(mayUse) });
		if (head === "briefings" && !a && method === "POST") {
			const payload = await body();
			const items: BriefingItem[] = payload?.items ?? [];
			if (typeof payload?.title !== "string" || !payload.title.trim())
				return bad("title is required");
			if (!Array.isArray(items) || !items.every(validItem))
				return bad("invalid items");
			const briefing: Briefing = {
				id: crypto.randomUUID(),
				title: payload.title.trim(),
				items,
				shareToken: crypto.randomUUID().replaceAll("-", ""),
				createdBy: currentUser().id,
				createdAt: now(),
				updatedAt: now(),
			};
			briefings.set(briefing.id, briefing);
			await save();
			return json(publicBriefing(briefing), { status: 201 });
		}
		if (head === "briefings" && a) {
			const briefing = briefings.get(a);
			if (!briefing || !mayUse(briefing)) return bad("briefing not found", 404);
			if (method === "GET") return json(publicBriefing(briefing));
			if (method === "PUT") {
				const payload = await body();
				if (
					payload?.items &&
					!(Array.isArray(payload.items) && payload.items.every(validItem))
				)
					return bad("invalid items");
				briefing.title = payload?.title?.trim() || briefing.title;
				briefing.items = payload?.items ?? briefing.items;
				briefing.updatedAt = now();
				await save();
				return json(publicBriefing(briefing));
			}
			if (method === "DELETE") {
				briefings.delete(a);
				await save();
				return new Response(null, { status: 204 });
			}
		}
		if (head === "shared" && a && method === "GET") {
			const briefing = [...briefings.values()].find(
				(entry) => entry.shareToken === a,
			);
			if (!briefing) return bad("briefing not found", 404);
			const { shareToken, ...shared } = publicBriefing(briefing);
			return json(shared);
		}
		return bad("not found", 404);
	},
} satisfies Service;
