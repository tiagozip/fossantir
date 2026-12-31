import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { Server, ServerWebSocket } from "bun";
import { pg } from "../db";
import { json } from "../router";
import { sessionByHash } from "./accounts";
import { isPrivateAddress } from "./connector-rest";
import type { CurrentUser } from "./current-user";
import { consumeRateLimit, rateLimitResponse } from "./rate-limit";

type Entry = Record<string, unknown>;
type Row = { id: string; data: Entry; created_at: Date; updated_at: Date; created_by: string | null; updated_by: string | null };

const error = (status: number, errorCode: string, errorName: string, parameters: Entry = {}) => json({ errorCode, errorName, parameters }, status);
const denied = (reason: string) => error(403, "PERMISSION_DENIED", "Gotham:PermissionDenied", { reason });
const notFound = (id: string) => error(404, "NOT_FOUND", "Gotham:ItemNotFound", { id });
const invalid = (errorName: string, parameters: Entry = {}) => error(400, "INVALID_ARGUMENT", errorName, parameters);

const view = (r: Row) => ({
	...r.data,
	id: r.id,
	createdAt: r.created_at.toISOString(),
	updatedAt: r.updated_at.toISOString(),
	...(r.created_by ? { createdBy: r.created_by } : {}),
	...(r.updated_by ? { updatedBy: r.updated_by } : {}),
});

const selectOne = async (kind: string, id: string) => {
	const [found] = (await pg`select id, data, created_at, updated_at, created_by, updated_by from gotham_items where kind = ${kind} and id = ${id}`) as Row[];
	return found;
};

const membersOf = (data: Entry) => (Array.isArray(data.members) ? (data.members as unknown[]).map(String) : []);

export const canReadChannel = (r: Row, me: CurrentUser) => {
	const members = membersOf(r.data);
	if (r.created_by === me.id || members.includes(me.id) || members.includes(me.username)) return true;
	if (r.data.kind === "dm") return false;
	if (!r.data.private) return true;
	return !r.created_by && members.length === 0;
};

type Socket = ServerWebSocket<unknown>;
const sockets = new Map<Socket, CurrentUser>();

const broadcast = (channel: Row, event: Entry, also?: (user: CurrentUser) => boolean) => {
	const text = JSON.stringify(event);
	for (const [ws, user] of sockets) if (canReadChannel(channel, user) || also?.(user)) ws.send(text);
};

const publishMessage = async (message: Row, channel?: Row) => {
	const room = channel ?? (await selectOne("channels", String(message.data.channel)));
	if (room) broadcast(room, { type: "message", message: view(message) });
};

export const publishChannel = (channel: Row, before?: Row) => {
	const text = JSON.stringify({ type: "channel", channel: view(channel) });
	const gone = JSON.stringify({ type: "channel-removed", id: channel.id });
	for (const [ws, user] of sockets) {
		if (canReadChannel(channel, user)) ws.send(text);
		else if (before && canReadChannel(before, user)) ws.send(gone);
	}
};

export const announceMembers = async (channel: Row, before: Row, actor: CurrentUser) => {
	if (channel.data.kind === "dm") return;
	const had = new Set(membersOf(before.data));
	const now = new Set(membersOf(channel.data));
	const self = (m: string) => m === actor.id || m === actor.username;
	const added = [...now].filter((m) => !had.has(m) && !self(m));
	const left = [...had].some(self) && ![...now].some(self);
	const events: [string, string, string][] = added.slice(0, 20).flatMap((subject) => [["invited", actor.id, subject], ["joined", subject, subject]] as [string, string, string][]);
	if (left) events.push(["left", actor.id, actor.id]);
	for (const [event, author, subject] of events) {
		const data = { channel: channel.id, author, text: "", system: event, subject };
		const [created] = (await pg`insert into gotham_items (kind, id, data, created_by, updated_by) values ('messages', ${crypto.randomUUID()}, ${data}, ${actor.id}, ${actor.id}) returning id, data, created_at, updated_at, created_by, updated_by`) as Row[];
		await publishMessage(created, channel);
	}
};

export const publishChannelRemoved = (channel: Row) => broadcast(channel, { type: "channel-removed", id: channel.id });

setInterval(async () => {
	for (const [ws, user] of sockets) {
		if (!user.sessionId) continue;
		const fresh = await sessionByHash(user.sessionId).catch(() => user);
		if (!fresh) {
			sockets.delete(ws);
			ws.close(4001, "session ended");
		} else if (sockets.has(ws)) sockets.set(ws, fresh);
	}
}, 30_000).unref?.();

const writeLimit = (me: CurrentUser) => {
	const decision = consumeRateLimit("pgWrite", `user:${me.id}`);
	return decision.allowed ? undefined : rateLimitResponse(decision);
};

const asObject = (input: unknown) => (input && typeof input === "object" && !Array.isArray(input) ? (input as Entry) : {});

const locks = new Map<string, Promise<unknown>>();
const serial = <T>(key: string, run: () => Promise<T>) => {
	const next = (locks.get(key) ?? Promise.resolve()).then(run, run);
	const settled = next.catch(() => undefined);
	locks.set(key, settled);
	settled.then(() => locks.get(key) === settled && locks.delete(key));
	return next;
};

const readable = async (id: string, me: CurrentUser) => {
	const message = await selectOne("messages", id);
	if (!message) return undefined;
	const channel = await selectOne("channels", String(message.data.channel));
	if (!channel || !canReadChannel(channel, me)) return undefined;
	return { message, channel };
};

export const CHAT_FILE_BYTES = 8 * 1024 * 1024;
export const CHAT_USER_BYTES = 1024 * 1024 * 1024;

setInterval(() => {
	pg`delete from gotham_chat_files f where f.created_at < now() - interval '1 hour' and not exists (select 1 from gotham_items m where m.kind = 'messages' and m.data->'files' @> jsonb_build_array(jsonb_build_object('id', f.id)))`.catch(() => undefined);
}, 10 * 60_000).unref?.();
type FileRow = { id: string; channel: string; name: string; type: string; size: number };

const fileIds = (files: unknown) => (Array.isArray(files) ? files.map((f) => String(asObject(f).id ?? "")).filter(Boolean) : []);

const filesFor = async (input: unknown, channel: string) => {
	const ids = [...new Set(fileIds(input))].slice(0, 10);
	if (!ids.length) return [];
	const rows = (await pg`select id, channel, name, type, size from gotham_chat_files where id = any(${ids}::text[])`) as FileRow[];
	const byId = new Map(rows.map((r) => [r.id, r]));
	if (ids.some((id) => byId.get(id)?.channel !== channel)) return undefined;
	return ids.map((id) => {
		const { name, type, size } = byId.get(id) as FileRow;
		return { id, name, type, size };
	});
};

const dropFiles = async (ids: string[], author: unknown) => {
	if (ids.length && typeof author === "string") await pg`delete from gotham_chat_files where id = any(${ids}::text[]) and created_by = ${author}`;
};

const contentOf = async (input: Entry, channel: string) => {
	const out: Entry = {};
	if (typeof input.text === "string") out.text = input.text.slice(0, 20000);
	if (Array.isArray(input.mentions)) out.mentions = input.mentions.slice(0, 50);
	if (Array.isArray(input.links)) out.links = input.links.slice(0, 10);
	if (!Array.isArray(input.files)) return out;
	const files = await filesFor(input.files, channel);
	if (!files) return undefined;
	out.files = files;
	return out;
};

export const inlineFilesToBlobs = async (data: Entry, createdBy: string | null) => {
	if (!Array.isArray(data.files) || typeof data.channel !== "string") return data;
	const files = [];
	for (const raw of data.files as unknown[]) {
		const file = asObject(raw);
		const inline = typeof file.data === "string" ? file.data.match(/^data:([^;,]*);base64,(.*)$/s) : null;
		if (!inline) {
			files.push(raw);
			continue;
		}
		const bytes = Buffer.from(inline[2], "base64");
		const stored = { id: crypto.randomUUID(), name: safeName(String(file.name ?? "")), type: inline[1].toLowerCase() || "application/octet-stream", size: bytes.byteLength };
		await pg`insert into gotham_chat_files (id, channel, name, type, size, data, created_by) values (${stored.id}, ${data.channel}, ${stored.name}, ${stored.type}, ${stored.size}, ${bytes}, ${createdBy})`;
		files.push(stored);
	}
	return { ...data, files };
};

const safeName = (raw: string) => raw.replace(/[\p{Cc}/\\]/gu, "").trim().slice(0, 200) || "file";
const inlineTypes = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "video/mp4", "video/webm", "video/quicktime", "audio/mpeg", "audio/mp4", "audio/ogg", "audio/wav", "audio/webm", "audio/flac"]);

const uploadFile = async (me: CurrentUser, url: URL, req?: Request) => {
	const channel = await selectOne("channels", url.searchParams.get("channel") ?? "");
	if (!channel || !canReadChannel(channel, me)) return denied("not a member of this channel");
	if (channel.data.archived) return denied("this channel is archived");
	if (!req) return invalid("Gotham:MissingBody");
	const declared = Number(req.headers.get("content-length") ?? 0);
	if (declared > CHAT_FILE_BYTES) return error(413, "INVALID_ARGUMENT", "Gotham:FileTooLarge", { limit: CHAT_FILE_BYTES });
	const limited = writeLimit(me);
	if (limited) return limited;
	const [{ used }] = (await pg`select coalesce(sum(size), 0)::bigint as used from gotham_chat_files where created_by = ${me.id}`) as { used: string }[];
	const bytes = new Uint8Array(await req.arrayBuffer());
	if (bytes.byteLength > CHAT_FILE_BYTES) return error(413, "INVALID_ARGUMENT", "Gotham:FileTooLarge", { limit: CHAT_FILE_BYTES });
	if (!bytes.byteLength) return invalid("Gotham:EmptyFile");
	if (Number(used) + bytes.byteLength > CHAT_USER_BYTES) return error(413, "INVALID_ARGUMENT", "Gotham:QuotaExceeded", { limit: CHAT_USER_BYTES });
	const type = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
	const file = { id: crypto.randomUUID(), name: safeName(url.searchParams.get("name") ?? ""), type: /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(type) ? type : "application/octet-stream", size: bytes.byteLength };
	await pg`insert into gotham_chat_files (id, channel, name, type, size, data, created_by) values (${file.id}, ${channel.id}, ${file.name}, ${file.type}, ${file.size}, ${bytes}, ${me.id})`;
	return json(file);
};

const downloadFile = async (me: CurrentUser, id: string, range?: string | null) => {
	const [found] = (await pg`select channel, name, type, data from gotham_chat_files where id = ${id}`) as { channel: string; name: string; type: string; data: Uint8Array }[];
	const channel = found && (await selectOne("channels", found.channel));
	if (!found || !channel || !canReadChannel(channel, me)) return notFound(id);
	const disposition = inlineTypes.has(found.type) ? "inline" : "attachment";
	const total = found.data.byteLength;
	const match = range?.match(/^bytes=(\d*)-(\d*)$/);
	const start = match ? (match[1] ? Number(match[1]) : Math.max(0, total - Number(match[2]))) : 0;
	const end = match?.[1] && match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
	if (match && (start >= total || start > end)) return new Response(null, { status: 416, headers: { "content-range": `bytes */${total}` } });
	return new Response(match ? found.data.subarray(start, end + 1) : found.data, {
		status: match ? 206 : 200,
		headers: {
			"content-type": found.type,
			"accept-ranges": "bytes",
			...(match ? { "content-range": `bytes ${start}-${end}/${total}` } : {}),
			"content-disposition": `${disposition}; filename*=UTF-8''${encodeURIComponent(found.name)}`,
			"cache-control": "private, max-age=3600",
			"x-content-type-options": "nosniff",
			"content-security-policy": "default-src 'none'; sandbox",
		},
	});
};

const createMessage = async (me: CurrentUser, input: Entry) => {
	const channel = await selectOne("channels", String(input.channel ?? ""));
	if (!channel || !canReadChannel(channel, me)) return denied("not a member of this channel");
	if (channel.data.archived) return denied("this channel is archived");
	const content = await contentOf(input, channel.id);
	if (!content) return invalid("Gotham:InvalidAttachment");
	const data: Entry = { channel: channel.id, author: me.id, ...content };
	if (!data.text && !(data.files as unknown[] | undefined)?.length) return invalid("Gotham:EmptyMessage");
	for (const key of ["parentId", "replyTo"] as const) {
		if (typeof input[key] !== "string" || !input[key]) continue;
		const target = await selectOne("messages", input[key] as string);
		if (!target || target.data.channel !== channel.id) return invalid("Gotham:InvalidReplyTarget", { [key]: input[key] });
		data[key] = key === "parentId" && typeof target.data.parentId === "string" ? target.data.parentId : target.id;
	}
	const limited = writeLimit(me);
	if (limited) return limited;
	const [created] = (await pg`insert into gotham_items (kind, id, data, created_by, updated_by) values ('messages', ${crypto.randomUUID()}, ${data}, ${me.id}, ${me.id}) returning id, data, created_at, updated_at, created_by, updated_by`) as Row[];
	typing.get(channel.id)?.delete(me.id);
	await publishMessage(created, channel);
	return json(view(created));
};

const editMessage = async (me: CurrentUser, id: string, input: Entry) => {
	const found = await readable(id, me);
	if (!found) return notFound(id);
	if (found.message.data.author !== me.id) return denied("only the author can edit this message");
	if (found.message.data.system) return denied("membership events cannot be edited");
	const content = await contentOf(input, found.channel.id);
	if (!content) return invalid("Gotham:InvalidAttachment");
	const patch = { ...content, editedAt: new Date().toISOString() };
	const limited = writeLimit(me);
	if (limited) return limited;
	const [updated] = (await pg`update gotham_items set data = data || ${patch}::jsonb, updated_at = now(), updated_by = ${me.id} where kind = 'messages' and id = ${id} returning id, data, created_at, updated_at, created_by, updated_by`) as Row[];
	if (content.files) {
		const kept = new Set(fileIds(content.files));
		await dropFiles(fileIds(found.message.data.files).filter((f) => !kept.has(f)), found.message.data.author);
	}
	await publishMessage(updated, found.channel);
	return json(view(updated));
};

const deleteMessage = async (me: CurrentUser, id: string) => {
	const found = await readable(id, me);
	if (!found) return notFound(id);
	if (found.message.data.author !== me.id && !me.isAdmin) return denied("only the author or an admin can delete this message");
	const limited = writeLimit(me);
	if (limited) return limited;
	const removed = (await pg`delete from gotham_items where kind = 'messages' and (id = ${id} or data->>'parentId' = ${id}) returning id, data`) as Pick<Row, "id" | "data">[];
	for (const r of removed) await dropFiles(fileIds(r.data.files), r.data.author);
	broadcast(found.channel, { type: "delete", channel: found.channel.id, ids: removed.map((r) => r.id) });
	return new Response(null, { status: 204 });
};

const toggleReaction = async (me: CurrentUser, id: string, input: Entry) => {
	const emoji = typeof input.emoji === "string" ? input.emoji.trim() : "";
	if (!emoji || emoji.length > 32 || /[\s<>]/.test(emoji)) return invalid("Gotham:InvalidEmoji");
	const found = await readable(id, me);
	if (!found) return notFound(id);
	const limited = writeLimit(me);
	if (limited) return limited;
	return serial(`reactions:${id}`, async () => {
		const current = await selectOne("messages", id);
		if (!current) return notFound(id);
		const reactions = { ...(asObject(current.data.reactions) as Record<string, string[]>) };
		const users = Array.isArray(reactions[emoji]) ? reactions[emoji].map(String) : [];
		const on = typeof input.on === "boolean" ? input.on : !users.includes(me.id);
		if (!on) reactions[emoji] = users.filter((u) => u !== me.id);
		else if (!users.includes(me.id)) {
			if (!users.length && Object.keys(reactions).length >= 40) return invalid("Gotham:TooManyReactions");
			reactions[emoji] = [...users, me.id];
		}
		if (!reactions[emoji]?.length) delete reactions[emoji];
		const [updated] = (await pg`update gotham_items set data = jsonb_set(data, '{reactions}', ${reactions}::jsonb) where kind = 'messages' and id = ${id} returning id, data, created_at, updated_at, created_by, updated_by`) as Row[];
		await publishMessage(updated, found.channel);
		return json(view(updated));
	});
};

const setPinned = async (me: CurrentUser, id: string, input: Entry) => {
	const found = await readable(id, me);
	if (!found) return notFound(id);
	const limited = writeLimit(me);
	if (limited) return limited;
	const pinned = input.pinned !== false;
	const patch = pinned ? { pinned: true, pinnedBy: me.id, pinnedAt: new Date().toISOString() } : { pinned: false };
	const [updated] = (await pg`update gotham_items set data = data || ${patch}::jsonb where kind = 'messages' and id = ${id} returning id, data, created_at, updated_at, created_by, updated_by`) as Row[];
	await publishMessage(updated, found.channel);
	return json(view(updated));
};

const typing = new Map<string, Map<string, number>>();
const TYPING_MS = 6000;

const typingIn = (channel: Row, me: CurrentUser, mark: boolean) => {
	const now = Date.now();
	const seen = typing.get(channel.id) ?? new Map<string, number>();
	const last = seen.get(me.id) ?? 0;
	if (mark) seen.set(me.id, now);
	for (const [user, at] of seen) if (now - at > TYPING_MS) seen.delete(user);
	if (seen.size) typing.set(channel.id, seen);
	else typing.delete(channel.id);
	if (mark && now - last > 1500) broadcast(channel, { type: "typing", channel: channel.id, user: me.id, ms: TYPING_MS });
	return [...seen.keys()].filter((u) => u !== me.id);
};

const typingRoute = async (me: CurrentUser, method: string, url: URL, body: () => Promise<unknown>) => {
	const id = method === "POST" ? String(asObject(await body()).channel ?? "") : (url.searchParams.get("channel") ?? "");
	const channel = id ? await selectOne("channels", id) : undefined;
	if (!channel || !canReadChannel(channel, me)) return notFound(id);
	return json({ data: typingIn(channel, me, method === "POST") });
};

const likePattern = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

const searchRoute = async (me: CurrentUser, url: URL) => {
	const text = (url.searchParams.get("q") ?? "").trim();
	if (!text) return invalid("Gotham:EmptySearch");
	if (text.length > 200) return invalid("Gotham:SearchTooLong", { limit: 200 });
	const asked = Number(url.searchParams.get("limit"));
	const limit = Number.isInteger(asked) && asked > 0 ? Math.min(asked, 50) : 25;
	const pattern = likePattern(text);
	const rooms = ((await pg`select id, data, created_at, updated_at, created_by, updated_by from gotham_items where kind = 'channels'`) as Row[]).filter((r) => canReadChannel(r, me));
	const byId = new Map(rooms.map((r) => [r.id, r]));
	const channels = ((await pg`select id from gotham_items where kind = 'channels' and id = any(${rooms.map((r) => r.id)}) and data->>'name' ilike ${pattern} order by data->>'name', id limit ${limit}`) as { id: string }[]).map((r) => view(byId.get(r.id) as Row));
	const found = rooms.length
		? ((await pg`select id, data, created_at, updated_at, created_by, updated_by from gotham_items where kind = 'messages' and data->>'channel' = any(${rooms.map((r) => r.id)}) and not (data ? 'system') and data->>'text' ilike ${pattern} order by created_at desc, id limit ${limit}`) as Row[])
		: [];
	return json({ query: text, channels, messages: found.map((m) => ({ ...view(m), channelName: byId.get(String(m.data.channel))?.data.name ?? null })) });
};

const socketMessage = async (ws: Socket, raw: string | Buffer) => {
	const me = sockets.get(ws);
	if (!me || raw.length > 1024) return;
	const event = asObject((() => {
		try {
			return JSON.parse(String(raw));
		} catch {
			return undefined;
		}
	})());
	if (event.type === "ping") return ws.send(JSON.stringify({ type: "pong" }));
	if (event.type !== "typing" || typeof event.channel !== "string") return;
	const channel = await selectOne("channels", event.channel);
	if (channel && canReadChannel(channel, me) && !channel.data.archived) typingIn(channel, me, true);
};

export const upgradeChatSocket = (req: Request, server: Pick<Server<unknown>, "upgrade">, me: CurrentUser) => {
	if (!me.sessionId && !me.tokenId) return new Response("sign in first", { status: 401 });
	const data = {
		open: (ws: Socket) => {
			sockets.set(ws, me);
			ws.send(JSON.stringify({ type: "ready" }));
		},
		message: (ws: Socket, raw: string | Buffer) => {
			socketMessage(ws, raw).catch(() => undefined);
		},
		close: (ws: Socket) => {
			sockets.delete(ws);
		},
	};
	if (server.upgrade(req, { data })) return undefined;
	return new Response("expected websocket", { status: 426 });
};

type Unfurl = { url: string; title?: string; description?: string; image?: string; site?: string };
const UNFURL_TTL_SECONDS = 3600;
const UNFURL_BYTES = 512 * 1024;
const UNFURL_TIMEOUT = 5000;

export const publicAddress = async (target: URL, resolve = (host: string) => lookup(host, { all: true }).then((list) => list.map((a) => a.address))) => {
	if (target.protocol !== "http:" && target.protocol !== "https:") return undefined;
	if (target.username || target.password) return undefined;
	if (target.port && !["80", "443", "8080", "8443"].includes(target.port)) return undefined;
	const host = target.hostname.replace(/^\[|\]$/g, "");
	if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) return undefined;
	const addresses = isIP(host) ? [host] : await resolve(host).catch(() => []);
	if (!addresses.length || addresses.some(isPrivateAddress)) return undefined;
	return addresses[0];
};

export const pinnedRequest = (target: URL, address: string) => {
	const pinned = new URL(target);
	pinned.hostname = isIP(address) === 6 ? `[${address}]` : address;
	const host = target.port ? `${target.hostname}:${target.port}` : target.hostname;
	const servername = target.hostname.replace(/^\[|\]$/g, "");
	return { url: pinned, host, tls: isIP(servername) ? undefined : { serverName: servername } };
};

const decode = (text: string) =>
	text
		.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(Number.parseInt(h, 16)))
		.replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
		.replace(/&quot;/g, '"')
		.replace(/&#39;|&apos;/g, "'")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&amp;/g, "&")
		.replace(/\s+/g, " ")
		.trim();

const metaOf = (html: string, keys: string[]) => {
	for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
		const name = tag.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
		if (!name || !keys.includes(name)) continue;
		const content = tag.match(/\bcontent\s*=\s*"([^"]*)"|\bcontent\s*=\s*'([^']*)'/i);
		const value = content?.[1] ?? content?.[2];
		if (value) return decode(value).slice(0, 500);
	}
	return undefined;
};

const readCapped = async (response: Response) => {
	const reader = response.body?.getReader();
	if (!reader) return "";
	const chunks: Uint8Array[] = [];
	let size = 0;
	while (size < UNFURL_BYTES) {
		const { done, value } = await reader.read();
		if (done) break;
		chunks.push(value);
		size += value.byteLength;
	}
	await reader.cancel().catch(() => undefined);
	return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, UNFURL_BYTES));
};

const fetchUnfurl = async (start: URL): Promise<Unfurl | null> => {
	let target = start;
	const signal = AbortSignal.timeout(UNFURL_TIMEOUT);
	for (let hop = 0; hop < 4; hop++) {
		const address = await publicAddress(target);
		if (!address) return null;
		const pinned = pinnedRequest(target, address);
		const response = await fetch(pinned.url, { redirect: "manual", signal, tls: pinned.tls, headers: { host: pinned.host, accept: "text/html,application/xhtml+xml", "user-agent": "fossantir-unfurl/1.0" } } as RequestInit);
		const location = response.headers.get("location");
		if (response.status >= 300 && response.status < 400 && location) {
			await response.body?.cancel().catch(() => undefined);
			target = new URL(location, target);
			continue;
		}
		if (!response.ok) return null;
		const type = response.headers.get("content-type") ?? "";
		if (type.startsWith("image/")) {
			await response.body?.cancel().catch(() => undefined);
			return { url: start.href, image: target.href, site: target.hostname };
		}
		if (!type.includes("html")) {
			await response.body?.cancel().catch(() => undefined);
			return null;
		}
		const html = await readCapped(response);
		const title = metaOf(html, ["og:title", "twitter:title"]) ?? decode(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").slice(0, 300);
		const description = metaOf(html, ["og:description", "twitter:description", "description"]);
		const rawImage = metaOf(html, ["og:image", "og:image:url", "twitter:image"]);
		const image = rawImage ? URL.parse(rawImage, target)?.href : undefined;
		const site = metaOf(html, ["og:site_name"]) ?? target.hostname;
		if (!title && !description && !image) return null;
		return { url: start.href, title: title || undefined, description, image: image?.startsWith("http") ? image : undefined, site };
	}
	return null;
};

const unfurlRoute = async (me: CurrentUser, url: URL) => {
	const raw = url.searchParams.get("url") ?? "";
	const target = raw.length <= 2048 ? URL.parse(raw) : null;
	if (!target || (target.protocol !== "http:" && target.protocol !== "https:")) return invalid("Gotham:InvalidUrl");
	target.hash = "";
	const [cached] = (await pg`select value from gotham_unfurl_cache where url = ${target.href} and expires_at > now()`) as { value: Unfurl | null }[];
	if (cached) return json({ data: cached.value });
	const decision = consumeRateLimit("external", `unfurl:${me.id}`);
	if (!decision.allowed) return rateLimitResponse(decision);
	const value = await fetchUnfurl(target).catch(() => null);
	await pg`insert into gotham_unfurl_cache (url, value, expires_at) values (${target.href}, ${value === null ? null : JSON.stringify(value)}::text::jsonb, now() + make_interval(secs => ${UNFURL_TTL_SECONDS}))
		on conflict (url) do update set value = excluded.value, expires_at = excluded.expires_at`;
	if (Math.random() < 0.02) await pg`delete from gotham_unfurl_cache where expires_at < now()`;
	return json({ data: value });
};

export const chatApi = async (me: CurrentUser, path: string, method: string, url: URL, body: () => Promise<unknown>, req?: Request) => {
	if (path === "/gotham/api/chat/files") return method === "POST" ? uploadFile(me, url, req) : error(405, "INVALID_ARGUMENT", "Gotham:MethodNotAllowed");
	const fileId = path.match(/^\/gotham\/api\/chat\/files\/([^/]+)$/)?.[1];
	if (fileId) return method === "GET" ? downloadFile(me, fileId, req?.headers.get("range")) : error(405, "INVALID_ARGUMENT", "Gotham:MethodNotAllowed");
	if (path === "/gotham/api/unfurl") return method === "GET" ? unfurlRoute(me, url) : error(405, "INVALID_ARGUMENT", "Gotham:MethodNotAllowed");
	if (path === "/gotham/api/chat/search") return method === "GET" ? searchRoute(me, url) : error(405, "INVALID_ARGUMENT", "Gotham:MethodNotAllowed");
	if (path === "/gotham/api/chat/typing" && (method === "GET" || method === "POST")) return typingRoute(me, method, url, body);
	if (path === "/gotham/api/v1/messages" && method === "POST") return createMessage(me, asObject(await body()));
	const message = path.match(/^\/gotham\/api\/v1\/messages\/([^/]+)$/)?.[1];
	if (message && method === "PUT") return editMessage(me, message, asObject(await body()));
	if (message && method === "DELETE") return deleteMessage(me, message);
	const action = path.match(/^\/gotham\/api\/chat\/messages\/([^/]+)\/(reactions|pin)$/);
	if (!action) return undefined;
	if (method !== "POST") return error(405, "INVALID_ARGUMENT", "Gotham:MethodNotAllowed");
	const input = asObject(await body());
	return action[2] === "reactions" ? toggleReaction(me, action[1], input) : setPinned(me, action[1], input);
};
