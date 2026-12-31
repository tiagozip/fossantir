import { existsSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { kvSet, migrate, pg, transaction } from "../db";
import { json } from "../router";
import { isTrashed, trashedRids } from "../services/compass";
import { authorize, READ, WRITE } from "./access";
import { avatarUrl } from "./avatars";
import { type Group, listGroups, listUsers, type User } from "./accounts";
import { type CurrentUser, LEGACY_USER_ID, userContext } from "./current-user";
import { followAlongApi } from "./gaia-follow-along";
import { gothamStateDir } from "./gotham-apps";
import { artifactRid, type FileKind, fileKinds, isFileKind } from "./gotham-kinds";
import { cleanSource, liveApi, type SavedSource } from "./gotham-live";
import { cleanExploration } from "./gotham-exploration";
import { pruneLeases } from "./gotham-presence";
import { cleanEvents } from "../../web/gotham/workbench-activity";
import { announceMembers, chatApi, inlineFilesToBlobs, publishChannel, publishChannelRemoved } from "./gotham-chat";
import { cleanDossier, exportDossier, upgradeDossier } from "./gotham-dossier";
import { exportSize, slidesPdf, slidesPptx } from "./gotham-slides-export";
import { inboxThumbnail } from "./gotham-inbox-thumbnail";
import { subscriptionInput } from "./gotham-subscriptions";
import { writeDocx } from "./notepad-export";
import { consumeRateLimit, rateLimitResponse } from "./rate-limit";
import { byRid, childrenOf, type Resource, resources, scheduleFlush } from "./store";

export const stateKinds = ["maps", "graphs", "dossiers", "boards", "documents", "lists", "sheets", "decks", "channels", "messages", "notifications", "subscriptions", "inboxmessages", "rooms", "shipments", "detections", "clips", "videodetections", "simulations", "sources", "explorations", "settings"] as const;
type Kind = (typeof stateKinds)[number];
type Item = { id: string; createdAt: string; updatedAt: string; createdBy?: string; updatedBy?: string } & Record<string, unknown>;
type Row = { id: string; data: Record<string, unknown>; created_at: Date; updated_at: Date; created_by: string | null; updated_by: string | null };
type Entry = Record<string, unknown>;

export const HOME_RID = "ri.compass.main.folder.home";


export type Person = { id: string; username: string; displayName: string; email: string; initials: string; avatar: string | null };

const initialsOf = (name: string) =>
	name
		.split(/[\s._@-]+/)
		.filter(Boolean)
		.map((w) => w[0])
		.join("")
		.slice(0, 2)
		.toUpperCase();

const person = (u: Pick<User, "id" | "username" | "displayName" | "email">): Person => {
	const displayName = u.displayName || u.username;
	return { id: u.id, username: u.username, displayName, email: u.email, initials: initialsOf(displayName), avatar: avatarUrl(u.id) };
};

const error = (status: number, errorCode: string, errorName: string, parameters: Record<string, unknown> = {}) => json({ errorCode, errorName, parameters }, status);
const notAllowed = () => error(405, "INVALID_ARGUMENT", "Gotham:MethodNotAllowed");
const denied = (reason: string) => error(403, "PERMISSION_DENIED", "Gotham:PermissionDenied", { reason });

const activeUsers = async () => (await listUsers()).filter((u) => u.status === "active");

const rank = (u: Person, needle: string) => {
	const fields = [u.username, u.displayName, u.email].map((f) => f.toLowerCase());
	if (fields.some((f) => f === needle)) return 0;
	if (fields.some((f) => f.startsWith(needle))) return 1;
	if (fields.some((f) => f.split(/[\s._@-]+/).some((w) => w.startsWith(needle)))) return 2;
	if (fields.some((f) => f.includes(needle))) return 3;
	return -1;
};

export const searchPeople = async (query: string, limit: number) => {
	const needle = query.trim().toLowerCase();
	const people = (await activeUsers()).map(person);
	if (!needle) return people.sort((a, b) => a.displayName.localeCompare(b.displayName)).slice(0, limit);
	return people
		.map((p) => ({ p, r: rank(p, needle) }))
		.filter((x) => x.r >= 0)
		.sort((a, b) => a.r - b.r || a.p.displayName.localeCompare(b.p.displayName))
		.slice(0, limit)
		.map((x) => x.p);
};

export const searchGroups = async (query: string, limit: number) => {
	const needle = query.trim().toLowerCase();
	const [groups, users] = await Promise.all([listGroups(), activeUsers()]);
	const byId = new Map(users.map((u) => [u.id, person(u)]));
	const matches = (g: Group) => !needle || g.name.toLowerCase().includes(needle) || g.description.toLowerCase().includes(needle);
	return groups
		.filter(matches)
		.slice(0, limit)
		.map((g) => ({ id: g.id, name: g.name, description: g.description, members: g.members.flatMap((id) => byId.get(id) ?? []) }));
};

export const resolvePeople = async (keys: string[]) => {
	const users = (await listUsers()).map((u) => ({ ...person(u), status: u.status }));
	const lookup = new Map<string, Person & { status: string }>();
	for (const u of users) {
		lookup.set(u.id, u);
		lookup.set(u.username.toLowerCase(), u);
		if (u.email) lookup.set(u.email.toLowerCase(), u);
	}
	const out: Record<string, Person & { status: string }> = {};
	for (const key of keys) {
		const hit = lookup.get(key) ?? lookup.get(key.toLowerCase());
		if (hit) out[key] = hit;
	}
	return out;
};

const row = (r: Row): Item => ({
	...r.data,
	id: r.id,
	createdAt: r.created_at.toISOString(),
	updatedAt: r.updated_at.toISOString(),
	...(r.created_by ? { createdBy: r.created_by } : {}),
	...(r.updated_by ? { updatedBy: r.updated_by } : {}),
});

const nameFrom = (kind: FileKind, data: Entry) => {
	const raw = data[fileKinds[kind].field] ?? (kind === "sheets" && data.type ? `${data.type} sheet` : undefined) ?? (kind === "dossiers" ? data.object : undefined);
	const text = typeof raw === "string" ? raw.trim().replaceAll("/", "-").slice(0, 200) : "";
	return text || fileKinds[kind].untitled;
};

const freeName = (parent: string, name: string, except?: string) => {
	const taken = new Set(
		childrenOf(parent)
			.filter((c) => c.rid !== except && !isTrashed(c))
			.map((c) => c.name),
	);
	if (!taken.has(name)) return name;
	let n = 2;
	while (taken.has(`${name} (${n})`)) n++;
	return `${name} (${n})`;
};

const isContainer = (r: Resource | undefined): r is Resource => (r?.type === "compass-folder" || r?.type === "compass-project") && !isTrashed(r);

const allowed = async (rid: string, operation: string, me: CurrentUser) => (await authorize(rid, operation, me)).allowed;

const addResource = (kind: FileKind, rid: string, name: string, parent: string, createdBy: string, createdAt = new Date().toISOString(), updatedAt = createdAt) => {
	if (byRid(rid)) return;
	resources.push({ rid, name: freeName(parent, name), type: fileKinds[kind].type, parent, createdBy, createdAt, updatedAt });
	scheduleFlush();
};

const fileView = (kind: FileKind, r: Row): Item => {
	const base = { ...row(r), ...(kind === "decks" ? { revision: r.data.revision ?? 0 } : {}) };
	const res = byRid(r.id);
	if (!res) return base;
	return { ...base, rid: r.id, [fileKinds[kind].field]: res.name, parentRid: res.parent, inTrash: isTrashed(res) };
};

const view = (kind: Kind, r: Row) => (isFileKind(kind) ? fileView(kind, r) : row(r));

let imported: Promise<void> | undefined;

const importFiles = () => {
	imported ??= (async () => {
		await migrate();
		for (const kind of stateKinds) {
			const path = join(gothamStateDir, `${kind}.json`);
			if (!existsSync(path)) continue;
			const items = JSON.parse(readFileSync(path, "utf8")) as Item[];
			for (const { id, createdAt, updatedAt, ...stored } of items) {
				const data = kind === "dossiers" ? upgradeDossier(stored) : kind === "messages" ? await inlineFilesToBlobs(stored, null) : stored;
				const key = isFileKind(kind) && !id.startsWith("ri.") ? artifactRid(kind, id) : id;
				if (kind === "sheets" && !data.objectType && data.type) data.objectType = data.type;
				await pg`insert into gotham_items (kind, id, data, created_at, updated_at) values (${kind}, ${key}, ${data}, ${createdAt}, ${updatedAt}) on conflict do nothing`;
				if (isFileKind(kind)) addResource(kind, key, nameFrom(kind, stored), HOME_RID, LEGACY_USER_ID, createdAt, updatedAt);
			}
			renameSync(path, `${path}.imported`);
		}
	})().catch((e) => {
		imported = undefined;
		throw e;
	});
	return imported;
};

const selectKind = async (kind: string) => (await pg`select id, data, created_at, updated_at, created_by, updated_by from gotham_items where kind = ${kind} order by created_at, id`) as Row[];

const selectOne = async (kind: string, id: string) => {
	const [found] = (await pg`select id, data, created_at, updated_at, created_by, updated_by from gotham_items where kind = ${kind} and id = ${id}`) as Row[];
	return found;
};

const isMember = (data: Entry, me: CurrentUser) => {
	const members = Array.isArray(data.members) ? (data.members as unknown[]).map(String) : [];
	return members.includes(me.id) || members.includes(me.username);
};

const channelVisible = (r: Row, me: CurrentUser) => {
	if (r.created_by === me.id || isMember(r.data, me)) return true;
	if (r.data.kind === "dm") return false;
	if (!r.data.private) return true;
	const members = Array.isArray(r.data.members) ? r.data.members : [];
	return !r.created_by && members.length === 0;
};

const visibleRows = async (kind: Kind, me: CurrentUser) => {
	if (kind === "subscriptions" || kind === "inboxmessages") return (await pg`select * from gotham_items where kind = ${kind} and created_by = ${me.id} order by created_at, id`) as Row[];
	const rows = await selectKind(kind);
	if (isFileKind(kind)) {
		const out: Row[] = [];
		for (const r of rows) {
			const res = byRid(r.id);
			if (res && !isTrashed(res) && (await allowed(r.id, READ, me))) out.push(r);
		}
		return out;
	}
	if (kind === "notifications" || kind === "lists") return rows.filter((r) => r.created_by === me.id);
	if (kind === "channels") return rows.filter((r) => channelVisible(r, me));
	if (kind !== "messages") return rows;
	const channels = new Set((await selectKind("channels")).filter((r) => channelVisible(r, me)).map((r) => r.id));
	return rows.filter((r) => channels.has(String(r.data.channel)));
};

const canSee = async (kind: Kind, r: Row, me: CurrentUser) => {
	if (isFileKind(kind)) {
		const res = byRid(r.id);
		return Boolean(res && !isTrashed(res)) && (await allowed(r.id, READ, me));
	}
	if (kind === "notifications" || kind === "lists" || kind === "subscriptions" || kind === "inboxmessages") return r.created_by === me.id;
	if (kind === "channels") return channelVisible(r, me);
	if (kind !== "messages") return true;
	const channel = await selectOne("channels", String(r.data.channel));
	return Boolean(channel && channelVisible(channel, me));
};

const canChange = async (kind: Kind, r: Row, me: CurrentUser) => {
	if (isFileKind(kind)) return allowed(r.id, WRITE, me);
	if (kind === "messages") return r.data.author === me.id || me.isAdmin;
	if (kind === "notifications" || kind === "lists" || kind === "subscriptions") return r.created_by === me.id;
	if (kind === "inboxmessages") return false;
	if (kind === "settings") return r.created_by === me.id || me.isAdmin;
	return true;
};

const canDelete = async (kind: Kind, r: Row, me: CurrentUser) => {
	if (isFileKind(kind)) return allowed(r.id, "compass:delete", me);
	if (kind === "messages") return r.data.author === me.id || me.isAdmin;
	if (kind === "notifications" || kind === "subscriptions") return r.created_by === me.id;
	if (kind === "inboxmessages") return false;
	return !r.created_by || r.created_by === me.id || me.isAdmin;
};

const clean = (input: unknown) => {
	const { id, rid, parentRid, moveTo, inTrash, createdAt, updatedAt, createdBy, updatedBy, ...rest } = (input && typeof input === "object" && !Array.isArray(input) ? input : {}) as Entry;
	return rest;
};

const stampEntries = (incoming: unknown, existing: unknown, me: CurrentUser, field: string, keyOf: (e: Entry, i: number) => string) => {
	if (!Array.isArray(incoming)) return incoming;
	const old = Array.isArray(existing) ? (existing as Entry[]) : [];
	const known = new Map(old.map((e, i) => [keyOf(e, i), e]));
	return (incoming as Entry[]).map((e, i) => {
		const prior = known.get(keyOf(e, i));
		if (prior) return { ...e, [field]: prior[field] };
		return { ...e, [field]: me.id };
	});
};

const byId = (e: Entry, i: number) => String(e.id ?? `#${i}`);
const byIndex = (_e: Entry, i: number) => `#${i}`;

const stamp = (kind: Kind, input: Entry, existing: Entry | undefined, me: CurrentUser) => {
	const { author, owner, ...out } = input;
	if (!existing) {
		if (kind === "messages") out.author = me.id;
		else if (kind !== "notifications") out.owner = me.id;
		if (kind === "rooms") out.revision = 0;
	}
	const prior = existing ?? {};
	if (kind === "rooms" && "log" in out) out.log = stampEntries(out.log, prior.log, me, "author", byId);
	if (kind === "documents" && Array.isArray(out.annotations)) out.annotations = stampEntries(out.annotations, prior.annotations, me, "by", byId);
	if (kind === "boards" && Array.isArray(out.cards)) {
		const oldCards = new Map((Array.isArray(prior.cards) ? (prior.cards as Entry[]) : []).map((c) => [String(c.id), c]));
		out.cards = (out.cards as Entry[]).map((c) => {
			const prior = oldCards.get(String(c.id));
			const logged = Array.isArray(c.log) ? { ...c, log: stampEntries(c.log, prior?.log, me, "by", byIndex) } : c;
			if (!("events" in c) && !Array.isArray(prior?.events)) return logged;
			return { ...logged, events: cleanEvents(c.events, prior?.events, me.id) };
		});
	}
	return out;
};

const parentOf = (raw: unknown, key = "parentRid") => {
	const value = (raw as Entry | undefined)?.[key];
	return typeof value === "string" && value ? value : undefined;
};

const createFile = async (me: CurrentUser, kind: FileKind, input: Entry, parentRid: string) => {
	const parent = byRid(parentRid);
	if (!isContainer(parent)) return error(400, "INVALID_ARGUMENT", "Gotham:InvalidParent", { parentRid });
	if (!(await allowed(parent.rid, WRITE, me))) return denied("you need edit access to save into this folder");
	const rid = artifactRid(kind);
	if (kind === "decks") input.revision = 0;
	addResource(kind, rid, nameFrom(kind, input), parent.rid, me.id);
	const [created] = (await pg`insert into gotham_items (kind, id, data, created_by, updated_by) values (${kind}, ${rid}, ${input}, ${me.id}, ${me.id}) returning id, data, created_at, updated_at, created_by, updated_by`) as Row[];
	return json(fileView(kind, created));
};

const updateFile = async (me: CurrentUser, kind: FileKind, rid: string, input: Entry, parentRid?: string, deferFlush = false) => {
	const res = byRid(rid);
	if (!res) return error(404, "NOT_FOUND", "Gotham:ItemNotFound", { id: rid });
	if (parentRid && parentRid !== res.parent) {
		const parent = byRid(parentRid);
		if (!isContainer(parent)) return error(400, "INVALID_ARGUMENT", "Gotham:InvalidParent", { parentRid });
		if (!(await allowed(parent.rid, WRITE, me))) return denied("you need edit access to move into this folder");
		res.parent = parent.rid;
		res.name = freeName(parent.rid, res.name, rid);
	}
	if (fileKinds[kind].field in input) {
		const name = nameFrom(kind, input);
		if (name !== res.name) res.name = freeName(res.parent ?? HOME_RID, name, rid);
	}
	res.updatedAt = new Date().toISOString();
	if (!deferFlush) scheduleFlush();
	return undefined;
};

const writeLimit = (me: CurrentUser) => {
	const decision = consumeRateLimit("pgWrite", `user:${me.id}`);
	return decision.allowed ? undefined : rateLimitResponse(decision);
};

const isKind = (value: string): value is Kind => (stateKinds as readonly string[]).includes(value);

export const readState = async (kind: Kind): Promise<Item[]> => {
	await importFiles();
	return (await selectKind(kind)).map((r) => view(kind, r));
};

const MAX_VIDEO_DETECTION_COUNT = 1_000_000_000;

const cleanVideoDetection = (input: Entry) => {
	const sourceId = typeof input.sourceId === "string" ? input.sourceId.trim() : "";
	const timestamp = typeof input.timestamp === "string" ? input.timestamp : "";
	const count = input.count;
	if (!sourceId || !Number.isFinite(Date.parse(timestamp)) || typeof count !== "number" || !Number.isSafeInteger(count) || count < 1 || count > MAX_VIDEO_DETECTION_COUNT) return undefined;
	return { sourceId: sourceId.slice(0, 240), timestamp: new Date(timestamp).toISOString(), count, ...(typeof input.label === "string" && input.label.trim() ? { label: input.label.trim().slice(0, 120) } : {}) };
};

const cleanFor = (kind: Kind, input: Entry, existing: Entry | undefined, me: CurrentUser) => {
	if (kind === "videodetections") return cleanVideoDetection(input) ?? error(400, "INVALID_ARGUMENT", "Gotham:InvalidVideoDetection");
	if (kind === "dossiers") return cleanDossier(input);
	if (kind === "sources") return cleanSource(input, existing, me.isAdmin);
	if (kind === "explorations") return cleanExploration(input, existing);
	return input;
};

const stateRoute = async (me: CurrentUser, method: string, kind: Kind, id: string | undefined, body: () => Promise<unknown>) => {
	await importFiles();
	if (kind === "inboxmessages" && method !== "GET") return notAllowed();
	if (!id) {
		if (method === "GET") return json({ data: (await visibleRows(kind, me)).map((r) => view(kind, r)) });
		if (method !== "POST") return notAllowed();
		const limited = writeLimit(me);
		if (limited) return limited;
		const raw = await body();
		const input: Entry | Response = kind === "subscriptions" ? await subscriptionInput(clean(raw), me) : cleanFor(kind, stamp(kind, clean(raw), undefined, me), undefined, me);
		if (input instanceof Response) return input;
		if (isFileKind(kind)) return createFile(me, kind, input, parentOf(raw) ?? HOME_RID);
		if (kind === "messages") {
			const channel = await selectOne("channels", String(input.channel));
			if (!channel || !channelVisible(channel, me)) return denied("not a member of this channel");
		}
		if (kind === "channels" && input.kind === "dm") {
			const members = Array.isArray(input.members) ? (input.members as unknown[]).map(String) : [];
			input.members = [...new Set([me.id, ...members])];
		}
		const [created] = (await pg`insert into gotham_items (kind, id, data, created_by, updated_by) values (${kind}, ${crypto.randomUUID()}, ${input}, ${me.id}, ${me.id}) returning id, data, created_at, updated_at, created_by, updated_by`) as Row[];
		if (kind === "channels") publishChannel(created);
		return json(row(created));
	}
	const existing = await selectOne(kind, id);
	if (!existing || !(await canSee(kind, existing, me))) return error(404, "NOT_FOUND", "Gotham:ItemNotFound", { id });
	if (method === "GET") return json(view(kind, existing));
	if (method === "DELETE") {
		if (!(await canDelete(kind, existing, me))) return denied(isFileKind(kind) ? "you need edit access to move this to the trash" : "only the creator or an admin can delete this");
		const limited = writeLimit(me);
		if (limited) return limited;
		if (isFileKind(kind)) {
			trashedRids.add(id);
			await kvSet("compass", "trash", [...trashedRids]);
			return new Response(null, { status: 204 });
		}
		await pg`delete from gotham_items where kind = ${kind} and id = ${id}`;
		if (kind === "channels") {
			await pg`delete from gotham_chat_files where channel = ${id}`;
			publishChannelRemoved(existing);
		}
		return new Response(null, { status: 204 });
	}
	if (method !== "PUT") return notAllowed();
	if (!(await canChange(kind, existing, me))) return denied(isFileKind(kind) ? "you need edit access to change this" : "only the author can change this");
	const limited = writeLimit(me);
	if (limited) return limited;
	const raw = await body();
	const input: Entry | Response = kind === "subscriptions" ? await subscriptionInput({ ...existing.data, ...clean(raw) }, me) : cleanFor(kind, stamp(kind, clean(raw), existing.data, me), existing.data, me);
	if (input instanceof Response) return input;
	if (kind === "decks") {
		if (!Number.isSafeInteger(input.revision) || Number(input.revision) < 0) return error(428, "INVALID_ARGUMENT", "Gotham:DeckRevisionRequired");
		const response = await transaction(async () => {
			const [current] = (await pg`select * from gotham_items where kind = 'decks' and id = ${id} for update`) as Row[];
			if (!current || !(await canSee(kind, current, me))) return error(404, "NOT_FOUND", "Gotham:ItemNotFound", { id });
			if (!(await canChange(kind, current, me))) return denied("you need edit access to change this");
			if ((current.data.revision ?? 0) !== input.revision) return error(409, "CONFLICT", "Gotham:DeckRevisionConflict");
			const failed = await updateFile(me, kind, id, input, parentOf(raw, "moveTo"), true);
			if (failed) return failed;
			const patch = { ...input, revision: Number(input.revision) + 1 };
			const [updated] = (await pg`update gotham_items set data = data || ${patch}::jsonb, updated_at = now(), updated_by = ${me.id} where kind = 'decks' and id = ${id} returning *`) as Row[];
			return json(view(kind, updated));
		});
		if (response.ok) scheduleFlush();
		return response;
	}
	if (kind === "rooms") {
		const wanted = input.revision;
		if (wanted !== undefined && (!Number.isSafeInteger(wanted) || Number(wanted) < 0)) return error(400, "INVALID_ARGUMENT", "Gotham:InvalidRoomRevision");
		const response = await transaction(async () => {
			const [current] = (await pg`select * from gotham_items where kind = 'rooms' and id = ${id} for update`) as Row[];
			if (!current || !(await canSee(kind, current, me))) return error(404, "NOT_FOUND", "Gotham:ItemNotFound", { id });
			if (!(await canChange(kind, current, me))) return denied("you need edit access to change this");
			const held = Number(current.data.revision ?? 0);
			if (wanted !== undefined && held !== Number(wanted)) return error(409, "CONFLICT", "Gotham:RoomRevisionConflict", { id, revision: held });
			const failed = await updateFile(me, kind, id, input, parentOf(raw, "moveTo"), true);
			if (failed) return failed;
			const patch = { ...input, revision: held + 1 };
			const [updated] = (await pg`update gotham_items set data = data || ${patch}::jsonb, updated_at = now(), updated_by = ${me.id} where kind = 'rooms' and id = ${id} returning id, data, created_at, updated_at, created_by, updated_by`) as Row[];
			return json(view(kind, updated));
		});
		if (response.ok) scheduleFlush();
		return response;
	}
	if (isFileKind(kind)) {
		const failed = await updateFile(me, kind, id, input, parentOf(raw, "moveTo"));
		if (failed) return failed;
	}
	if (kind === "channels") {
		if ("kind" in input && (input.kind ?? null) !== (existing.data.kind ?? null)) return denied("a channel's kind can't change");
		const owner = existing.created_by === me.id || me.isAdmin;
		if (!owner && ["private", "archived"].some((key) => key in input && Boolean(input[key]) !== Boolean(existing.data[key]))) return denied("only the creator or an admin can change this");
		const before = Array.isArray(existing.data.members) ? (existing.data.members as unknown[]).map(String) : [];
		const after = Array.isArray(input.members) ? (input.members as unknown[]).map(String) : [];
		if (!owner && "members" in input && before.some((member) => !after.includes(member) && member !== me.id && member !== me.username)) return denied("only the creator or an admin can remove members");
	}
	if (kind === "channels" && existing.data.kind === "dm" && Array.isArray(input.members) && !(input.members as unknown[]).map(String).includes(me.id)) input.members = [...(input.members as unknown[]).map(String), me.id];
	const [updated] = (await pg`update gotham_items set data = data || ${input}::jsonb, updated_at = now(), updated_by = ${me.id} where kind = ${kind} and id = ${id} returning id, data, created_at, updated_at, created_by, updated_by`) as Row[];
	if (kind === "channels") {
		publishChannel(updated, existing);
		await announceMembers(updated, existing, me);
	}
	return json(view(kind, updated));
};

const prefKeys = ["trackIds", "stars", "favorites", "channelFavorites", "muted", "seen", "emoji", "feedChannels"] as const;

const cleanFeedChannels = (value: unknown) => {
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};
	return Object.fromEntries(
		Object.entries(value as Record<string, unknown>)
			.filter(([feed, channel]) => typeof channel === "string" && feed.length <= 120 && channel.trim() && channel.length <= 60)
			.slice(0, 200)
			.map(([feed, channel]) => [feed, (channel as string).trim()]),
	);
};

const prefsRoute = async (me: CurrentUser, method: string, body: () => Promise<unknown>) => {
	await importFiles();
	const current = (await selectOne("prefs", me.id))?.data ?? {};
	if (method === "GET") return json({ stars: [], favorites: [], muted: [], seen: {}, ...current });
	if (method !== "PUT") return notAllowed();
	const limited = writeLimit(me);
	if (limited) return limited;
	const input = clean(await body());
	const patch = Object.fromEntries(prefKeys.filter((k) => k in input).map((k) => [k, k === "feedChannels" ? cleanFeedChannels(input[k]) : input[k]]));
	const [saved] = (await pg`insert into gotham_items (kind, id, data, created_by, updated_by) values ('prefs', ${me.id}, ${patch}, ${me.id}, ${me.id})
		on conflict (kind, id) do update set data = gotham_items.data || ${patch}::jsonb, updated_at = now(), updated_by = ${me.id}
		returning data`) as { data: Entry }[];
	return json({ stars: [], favorites: [], muted: [], seen: {}, ...saved.data });
};

const presence = new Map<string, Map<string, number>>();
const PRESENCE_MS = 45_000;

const presenceRoute = async (me: CurrentUser, method: string, url: URL, body: () => Promise<unknown>) => {
	const room = method === "POST" ? String(clean(await body()).room ?? "") : (url.searchParams.get("room") ?? "");
	if (!room || room.length > 200) return error(400, "INVALID_ARGUMENT", "Gotham:InvalidRoom");
	const now = Date.now();
	const seen = presence.get(room) ?? new Map<string, number>();
	if (method === "POST") seen.set(me.id, now);
	pruneLeases(seen, (at) => now - at > PRESENCE_MS);
	if (seen.size) presence.set(room, seen);
	else presence.delete(room);
	const people = await resolvePeople([...seen.keys()]);
	return json({ data: Object.values(people).map(({ status, ...p }) => p) });
};

const clampLimit = (raw: string | null, fallback: number) => {
	const n = Number(raw ?? fallback);
	return Number.isNaN(n) ? fallback : Math.min(200, Math.max(1, Math.floor(n)));
};

export const gothamApi = async (path: string, method: string, url: URL, body: () => Promise<unknown>, req?: Request) => {
	if (!path.startsWith("/gotham/api/")) return undefined;
	const me = userContext.getStore();
	if (!me) return error(401, "UNAUTHENTICATED", "Gotham:Unauthenticated");
	const followAlong = await followAlongApi(me, path, method, url, body, {
		canReadMap: async (id) => {
			await importFiles();
			const map = await selectOne("maps", id);
			return Boolean(map && (await canSee("maps", map, me)));
		},
		canReadSelection: async ({ type, key, sourceId }) => {
			if (sourceId?.startsWith("ri.") && !(await allowed(sourceId, READ, me))) return false;
			if (key.startsWith("ri.") && !(await allowed(key, READ, me))) return false;
			return allowed(`ri.ontology.main.object-type.${type}`, READ, me);
		},
		limitAdmission: () => {
			const decision = consumeRateLimit("share", `follow-along:${me.id}`);
			return decision.allowed ? undefined : rateLimitResponse(decision);
		},
	});
	if (followAlong) return followAlong;
	const chat = await chatApi(me, path, method, url, body, req);
	if (chat) return chat;
	const live = await liveApi(me, path, method, url, {
		list: async () => {
			await importFiles();
			return (await visibleRows("sources", me)).map((r) => view("sources", r) as SavedSource);
		},
		get: async (id) => {
			await importFiles();
			const found = await selectOne("sources", id);
			return found && (await canSee("sources", found, me)) ? (view("sources", found) as SavedSource) : undefined;
		},
	});
	if (live) return live;
	if (path === "/gotham/api/users/me") {
		if (method !== "GET") return notAllowed();
		return json({ ...person(me), isAdmin: me.isAdmin });
	}
	if (path === "/gotham/api/users/me/prefs/track-membership") {
		if (method !== "POST") return notAllowed();
		const limited = writeLimit(me);
		if (limited) return limited;
		const input = clean(await body());
		const key = typeof input.key === "string" ? input.key : "";
		if (!key || key.length > 2048 || typeof input.member !== "boolean") return error(400, "INVALID_ARGUMENT", "Gotham:InvalidTrackMembership");
		await importFiles();
		const member = input.member === true;
		const [saved] = (await pg`insert into gotham_items (kind, id, data, created_by, updated_by)
			values ('prefs', ${me.id}, ${member ? { trackIds: [key] } : { trackIds: [] }}, ${me.id}, ${me.id})
			on conflict (kind, id) do update set
				data = jsonb_set(
					coalesce(gotham_items.data, '{}'::jsonb),
					'{trackIds}',
					(select case when ${member}
						then to_jsonb(array(select distinct value from (select jsonb_array_elements_text((case when jsonb_typeof(gotham_items.data->'trackIds') = 'array' then gotham_items.data->'trackIds' else '[]'::jsonb end)) as value union all select ${key}) all_keys order by value))
						else to_jsonb(array(select value from jsonb_array_elements_text((case when jsonb_typeof(gotham_items.data->'trackIds') = 'array' then gotham_items.data->'trackIds' else '[]'::jsonb end)) as value where value <> ${key}))
					end)
				),
				updated_at = now(), updated_by = ${me.id}
			returning data`) as { data: Entry }[];
		return json({ trackIds: ((saved.data.trackIds as string[]) ?? []).filter((id) => typeof id === "string") });
	}
	if (path === "/gotham/api/users/me/prefs") return prefsRoute(me, method, body);
	if (path === "/gotham/api/users/resolve") {
		if (method !== "POST") return notAllowed();
		const input = clean(await body());
		const keys = Array.isArray(input.keys) ? [...new Set((input.keys as unknown[]).map(String))].slice(0, 500) : [];
		const people = await resolvePeople(keys);
		return json({ data: Object.fromEntries(Object.entries(people).map(([k, { status, ...p }]) => [k, { ...p, active: status === "active" }])) });
	}
	if (path === "/gotham/api/users") {
		if (method !== "GET") return notAllowed();
		return json({ data: await searchPeople(url.searchParams.get("q") ?? "", clampLimit(url.searchParams.get("limit"), 20)) });
	}
	if (path === "/gotham/api/groups") {
		if (method !== "GET") return notAllowed();
		return json({ data: await searchGroups(url.searchParams.get("q") ?? "", clampLimit(url.searchParams.get("limit"), 20)) });
	}
	if (path === "/gotham/api/browser/export/docx") {
		if (method !== "POST") return notAllowed();
		const input = clean(await body());
		if (!Array.isArray(input.documents) || !input.documents.length || input.documents.length > 10_000) return error(400, "INVALID_ARGUMENT", "Gotham:InvalidExportDocuments");
		const blocks: Parameters<typeof writeDocx>[1] = [];
		let size = 0;
		for (const doc of input.documents) {
			const row = clean(doc);
			if (typeof row.title !== "string" || typeof row.body !== "string") return error(400, "INVALID_ARGUMENT", "Gotham:InvalidExportDocuments");
			size += row.title.length + row.body.length;
			if (size > 1_000_000) return error(413, "INVALID_ARGUMENT", "Gotham:ExportTooLarge");
			blocks.push({ level: 2, runs: [{ text: row.title }] });
			for (const line of row.body.split(/\n+/)) {
				if (line.trim()) blocks.push({ level: 0, runs: [{ text: line }] });
			}
		}
		return new Response(writeDocx("Browser results", blocks), { headers: { "content-type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document" } });
	}
	if (path === "/gotham/api/presence") {
		if (method !== "GET" && method !== "POST") return notAllowed();
		return presenceRoute(me, method, url, body);
	}
	const deckExport = path.match(/^\/gotham\/api\/v1\/decks\/([^/]+)\/export\/(pptx|pdf)$/);
	if (deckExport) {
		if (method !== "GET") return notAllowed();
		await importFiles();
		const [, id, format] = deckExport;
		const existing = await selectOne("decks", id);
		if (!existing || !(await canSee("decks", existing, me))) return error(404, "NOT_FOUND", "Gotham:ItemNotFound", { id });
		const item = view("decks", existing);
		if (!Array.isArray(item.slides) || !item.slides.length) return error(400, "INVALID_ARGUMENT", "Gotham:EmptyDeck", {});
		if (exportSize(item.slides, String(item.title ?? ""))) return error(413, "INVALID_ARGUMENT", "Gotham:ExportTooLarge", {});
		const title = String(item.title ?? "Untitled deck");
		const filename = `${title.replace(/[^\w .-]+/g, "_").trim().slice(0, 180) || "deck"}.${format}`;
		const bytes = format === "pptx" ? slidesPptx(title, item.slides) : await slidesPdf(title, item.slides);
		if (!bytes) return error(429, "CUSTOM_CLIENT", "Gotham:ExportBusy", {});
		return new Response(bytes, { headers: { "content-type": format === "pptx" ? "application/vnd.openxmlformats-officedocument.presentationml.presentation" : "application/pdf", "content-disposition": `attachment; filename="${filename}"` } });
	}
	const dossierExport = path.match(/^\/gotham\/api\/v1\/dossiers\/([^/]+)\/export\/(word|pdf)$/);
	if (dossierExport) {
		if (method !== "GET") return notAllowed();
		await importFiles();
		const [, id, requested] = dossierExport;
		const existing = await selectOne("dossiers", id);
		if (!existing || !(await canSee("dossiers", existing, me))) return error(404, "NOT_FOUND", "Gotham:ItemNotFound", { id });
		const item = view("dossiers", existing);
		const title = String(item.title ?? "Untitled dossier");
		const format = requested as "word" | "pdf";
		const filename = `${title.replace(/[^\w .-]+/g, "_").trim() || "dossier"}.${format === "word" ? "docx" : "pdf"}`;
		return new Response(exportDossier(title, item.content, format), { headers: { "content-type": format === "word" ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : "application/pdf", "content-disposition": `attachment; filename="${filename}"` } });
	}
	const thumbnail = path.match(/^\/gotham\/api\/v1\/inboxmessages\/([^/]+)\/thumbnail$/);
	if (thumbnail) return method === "GET" ? inboxThumbnail(me, decodeURIComponent(thumbnail[1])) : notAllowed();
	if (path === "/gotham/api/v1/videodetections") {
		if (method === "GET") {
			await importFiles();
			const sourceId = url.searchParams.get("sourceId");
			const start = url.searchParams.get("start");
			const end = url.searchParams.get("end");
			const startTime = start ? Date.parse(start) : undefined;
			const endTime = end ? Date.parse(end) : undefined;
			if ((start && !Number.isFinite(startTime)) || (end && !Number.isFinite(endTime)) || (startTime !== undefined && endTime !== undefined && startTime > endTime)) return error(400, "INVALID_ARGUMENT", "Gotham:InvalidVideoDetectionRange");
			const rows = await visibleRows("videodetections", me);
			return json({ data: rows.map(row).filter((item) => {
				if (sourceId && item.sourceId !== sourceId) return false;
				const at = Date.parse(String(item.timestamp));
				return (startTime === undefined || at >= startTime) && (endTime === undefined || at <= endTime);
			}) });
		}
		if (method !== "POST") return notAllowed();
		const limited = writeLimit(me);
		if (limited) return limited;
		const input = cleanVideoDetection(clean(await body()));
		if (!input) return error(400, "INVALID_ARGUMENT", "Gotham:InvalidVideoDetection");
		const [created] = (await pg`insert into gotham_items (kind, id, data, created_by, updated_by) values ('videodetections', ${crypto.randomUUID()}, ${input}, ${me.id}, ${me.id}) returning id, data, created_at, updated_at, created_by, updated_by`) as Row[];
		return json(row(created));
	}
	const state = path.match(/^\/gotham\/api\/v1\/([a-z]+)(?:\/([^/]+))?$/);
	if (!state) return undefined;
	const [, kind, id] = state;
	if (!isKind(kind)) return error(404, "NOT_FOUND", "Gotham:UnknownKind", { kind });
	return stateRoute(me, method, kind, id, body);
};
