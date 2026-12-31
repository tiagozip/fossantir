import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQL } from "bun";
import { pinnedRequest, publicAddress } from "../lib/gotham-chat";
import { login, startServer } from "./auth-server";

const scratch = mkdtempSync(join(tmpdir(), "fossantir-gotham-chat-"));
let server: Awaited<ReturnType<typeof startServer>>;

const asUser = (session: string) => (path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, {
		...init,
		redirect: "manual",
		headers: { cookie: session, origin: server.origin, "content-type": "application/json", ...(init.headers ?? {}) },
	});

let admin: ReturnType<typeof asUser>;
type Member = { id: string; cookie: string; call: ReturnType<typeof asUser> };
let ana: Member;
let ben: Member;

const json = (r: Response) => r.json();
const send = (call: ReturnType<typeof asUser>, body: Record<string, unknown>) => call("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify(body) });

beforeAll(async () => {
	server = await startServer("fossantir_test_gotham_chat", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "gotham-chat-pass",
		FOSSANTIR_GOTHAM_STATE: scratch,
	});
	admin = asUser((await login(server.origin, "admin", "gotham-chat-pass")).cookie);
	const make = async (username: string) => {
		const created = await admin("/fossantir/api/admin/users", { method: "POST", body: JSON.stringify({ username, displayName: username, email: `${username}@example.com`, password: `${username} password 1` }) }).then(json);
		const { cookie } = await login(server.origin, username, `${username} password 1`);
		return { id: created.id as string, cookie, call: asUser(cookie) };
	};
	ana = await make("ana");
	ben = await make("ben");
}, 180_000);

afterAll(async () => {
	await server?.stop();
	rmSync(scratch, { recursive: true, force: true });
});

test("only the author edits, the author or an admin deletes", async () => {
	const channel = await ana.call("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "open", kind: "channel", private: false }) }).then(json);
	const message = await send(ana.call, { channel: channel.id, text: "hello", reactions: { "👍": ["someone"] }, pinned: true, author: ben.id }).then(json);
	expect(message.author).toBe(ana.id);
	expect(message.reactions).toBeUndefined();
	expect(message.pinned).toBeUndefined();
	expect((await ben.call(`/gotham/api/v1/messages/${message.id}`, { method: "PUT", body: JSON.stringify({ text: "hijack" }) })).status).toBe(403);
	expect((await admin(`/gotham/api/v1/messages/${message.id}`, { method: "PUT", body: JSON.stringify({ text: "admin edit" }) })).status).toBe(403);
	const edited = await ana.call(`/gotham/api/v1/messages/${message.id}`, { method: "PUT", body: JSON.stringify({ text: "hello again", author: ben.id }) }).then(json);
	expect(edited.text).toBe("hello again");
	expect(edited.author).toBe(ana.id);
	expect(edited.editedAt).toBeString();
	expect((await ben.call(`/gotham/api/v1/messages/${message.id}`, { method: "DELETE" })).status).toBe(403);
	expect((await admin(`/gotham/api/v1/messages/${message.id}`, { method: "DELETE" })).status).toBe(204);
	const mine = await send(ben.call, { channel: channel.id, text: "mine" }).then(json);
	expect((await ben.call(`/gotham/api/v1/messages/${mine.id}`, { method: "DELETE" })).status).toBe(204);
});

test("reactions are per user and toggle", async () => {
	const channel = await ana.call("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "react", kind: "channel", private: false }) }).then(json);
	const message = await send(ana.call, { channel: channel.id, text: "react to me" }).then(json);
	const react = (who: typeof ana, emoji: string) => who.call(`/gotham/api/chat/messages/${message.id}/reactions`, { method: "POST", body: JSON.stringify({ emoji }) }).then(json);
	await Promise.all([react(ana, "👍"), react(ben, "👍")]);
	expect((await react(ben, "🎉")).reactions).toEqual({ "👍": expect.arrayContaining([ana.id, ben.id]), "🎉": [ben.id] });
	const toggled = await react(ana, "👍");
	expect(toggled.reactions["👍"]).toEqual([ben.id]);
	expect((await react(ben, "🎉")).reactions["🎉"]).toBeUndefined();
	expect((await ana.call(`/gotham/api/chat/messages/${message.id}/reactions`, { method: "POST", body: JSON.stringify({ emoji: "" }) })).status).toBe(400);
	const pinned = await ben.call(`/gotham/api/chat/messages/${message.id}/pin`, { method: "POST", body: JSON.stringify({ pinned: true }) }).then(json);
	expect(pinned).toMatchObject({ pinned: true, pinnedBy: ben.id });
});

test("threads and quoted replies stay in their channel, and deleting a parent removes its thread", async () => {
	const a = await ana.call("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "a", kind: "channel", private: false }) }).then(json);
	const b = await ana.call("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "b", kind: "channel", private: false }) }).then(json);
	const parent = await send(ana.call, { channel: a.id, text: "parent" }).then(json);
	const reply = await send(ben.call, { channel: a.id, text: "reply", parentId: parent.id }).then(json);
	expect(reply.parentId).toBe(parent.id);
	const nested = await send(ben.call, { channel: a.id, text: "nested", parentId: reply.id, replyTo: reply.id }).then(json);
	expect(nested.parentId).toBe(parent.id);
	expect(nested.replyTo).toBe(reply.id);
	expect((await send(ben.call, { channel: b.id, text: "cross", parentId: parent.id })).status).toBe(400);
	expect((await ana.call(`/gotham/api/v1/messages/${parent.id}`, { method: "DELETE" })).status).toBe(204);
	const left = (await ana.call("/gotham/api/v1/messages").then(json)).data.filter((m: { channel: string }) => m.channel === a.id);
	expect(left).toEqual([]);
});

test("private channels hide messages, reactions and typing from non-members", async () => {
	const secret = await ana.call("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "secret", kind: "channel", private: true, members: [ana.id] }) }).then(json);
	const message = await send(ana.call, { channel: secret.id, text: "classified" }).then(json);
	expect((await send(ben.call, { channel: secret.id, text: "let me in" })).status).toBe(403);
	expect((await ben.call(`/gotham/api/chat/messages/${message.id}/reactions`, { method: "POST", body: JSON.stringify({ emoji: "👀" }) })).status).toBe(404);
	expect((await ben.call(`/gotham/api/v1/messages/${message.id}`, { method: "PUT", body: JSON.stringify({ text: "x" }) })).status).toBe(404);
	expect((await ben.call(`/gotham/api/chat/typing?channel=${secret.id}`)).status).toBe(404);
	await ana.call("/gotham/api/chat/typing", { method: "POST", body: JSON.stringify({ channel: secret.id }) });
	expect((await ana.call(`/gotham/api/chat/typing?channel=${secret.id}`).then(json)).data).toEqual([]);
	expect((await admin(`/gotham/api/v1/channels/${secret.id}`, { method: "PUT", body: JSON.stringify({ members: [ben.id] }) })).status).toBe(404);
	await ana.call(`/gotham/api/v1/channels/${secret.id}`, { method: "PUT", body: JSON.stringify({ members: [ana.id, ben.id] }) });
	await ben.call("/gotham/api/chat/typing", { method: "POST", body: JSON.stringify({ channel: secret.id }) });
	expect((await ana.call(`/gotham/api/chat/typing?channel=${secret.id}`).then(json)).data).toEqual([ben.id]);
	await ana.call(`/gotham/api/v1/channels/${secret.id}`, { method: "PUT", body: JSON.stringify({ archived: true }) });
	expect((await send(ana.call, { channel: secret.id, text: "after archive" })).status).toBe(403);
});

test("adding members posts invited and joined events in the room", async () => {
	const room = await ana.call("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "invites", kind: "channel", private: true, members: [ana.id] }) }).then(json);
	await ana.call(`/gotham/api/v1/channels/${room.id}`, { method: "PUT", body: JSON.stringify({ members: [ana.id, ben.id] }) });
	await ana.call(`/gotham/api/v1/channels/${room.id}`, { method: "PUT", body: JSON.stringify({ topic: "no member change" }) });
	const events = (await ben.call("/gotham/api/v1/messages").then(json)).data.filter((m: { channel: string }) => m.channel === room.id);
	expect(events.map((m: { system: string; author: string; subject: string }) => [m.system, m.author, m.subject])).toEqual([
		["invited", ana.id, ben.id],
		["joined", ben.id, ben.id],
	]);
	expect((await ana.call(`/gotham/api/v1/messages/${events[0].id}`, { method: "PUT", body: JSON.stringify({ text: "forged" }) })).status).toBe(403);
	const forged = await send(ana.call, { channel: room.id, text: "hi", system: "joined", subject: ben.id }).then(json);
	expect(forged.system).toBeUndefined();
	await ana.call(`/gotham/api/v1/channels/${room.id}`, { method: "PUT", body: JSON.stringify({ members: [ana.id] }) });
	expect((await ana.call("/gotham/api/v1/messages").then(json)).data.filter((m: { channel: string; system?: string }) => m.channel === room.id && m.system)).toHaveLength(2);
	await ana.call(`/gotham/api/v1/channels/${room.id}`, { method: "PUT", body: JSON.stringify({ members: [ana.id, ben.id] }) });
	await ben.call(`/gotham/api/v1/channels/${room.id}`, { method: "PUT", body: JSON.stringify({ members: [ana.id] }) });
	const last = (await ana.call("/gotham/api/v1/messages").then(json)).data.filter((m: { channel: string; system?: string }) => m.channel === room.id && m.system).at(-1);
	expect([last.system, last.author]).toEqual(["left", ben.id]);
});

test("unfurl refuses private targets and bad schemes", async () => {
	for (const url of ["http://127.0.0.1/", "http://localhost:5173/", "http://10.0.0.1/", "http://[::1]/", "http://169.254.169.254/latest/meta-data/", "file:///etc/passwd", "ftp://example.com/"]) {
		const response = await ana.call(`/gotham/api/unfurl?url=${encodeURIComponent(url)}`);
		if (response.status === 400) continue;
		expect((await response.json()).data).toBeNull();
	}
	expect((await ana.call("/gotham/api/unfurl")).status).toBe(400);
});

test("channel favorites persist per user without replacing explorer favorites", async () => {
	await ana.call("/gotham/api/users/me/prefs", { method: "PUT", body: JSON.stringify({ favorites: ["Airport"], channelFavorites: ["general"] }) });
	await ana.call("/gotham/api/users/me/prefs", { method: "PUT", body: JSON.stringify({ seen: { general: "2025-01-01T00:00:00Z" } }) });
	const own = await ana.call("/gotham/api/users/me/prefs").then(json);
	expect(own.favorites).toEqual(["Airport"]);
	expect(own.channelFavorites).toEqual(["general"]);
	expect((await ben.call("/gotham/api/users/me/prefs").then(json)).channelFavorites ?? []).toEqual([]);
});

test("emoji prefs persist and the dataset is served", async () => {
	await ana.call("/gotham/api/users/me/prefs", { method: "PUT", body: JSON.stringify({ emoji: { recent: ["👍"], skin: 2 } }) });
	expect((await ana.call("/gotham/api/users/me/prefs").then(json)).emoji).toEqual({ recent: ["👍"], skin: 2 });
	const data = await ana.call("/gotham/assets/emoji.json").then(json);
	expect(data.length).toBeGreaterThan(1500);
});

const listen = async (who: Member) => {
	const events: Record<string, unknown>[] = [];
	const socket = new WebSocket(`${server.origin.replace("http", "ws")}/gotham/ws/chat`, { headers: { cookie: who.cookie, origin: server.origin } } as unknown as string[]);
	socket.onmessage = (e) => events.push(JSON.parse(String(e.data)));
	const deadline = Date.now() + 5000;
	while (!events.some((e) => e.type === "ready") && Date.now() < deadline) await Bun.sleep(20);
	const until = async (match: (e: Record<string, unknown>) => boolean) => {
		const end = Date.now() + 3000;
		while (Date.now() < end) {
			const hit = events.find(match);
			if (hit) return hit;
			await Bun.sleep(20);
		}
		return undefined;
	};
	return { socket, events, until };
};

test("the chat socket needs a session", async () => {
	const socket = new WebSocket(`${server.origin.replace("http", "ws")}/gotham/ws/chat`);
	const closed = await new Promise<boolean>((done) => {
		socket.onopen = () => done(false);
		socket.onerror = () => done(true);
		socket.onclose = () => done(true);
	});
	expect(closed).toBe(true);
});

test("messages, edits, reactions, pins, deletes, typing and channel changes are pushed to members only", async () => {
	const a = await listen(ana);
	const b = await listen(ben);
	const open = await ana.call("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "live", kind: "channel", private: false }) }).then(json);
	expect(await b.until((e) => e.type === "channel" && (e.channel as { id: string }).id === open.id)).toBeDefined();
	const message = await send(ana.call, { channel: open.id, text: "push me" }).then(json);
	expect(await b.until((e) => e.type === "message" && (e.message as { id: string }).id === message.id)).toBeDefined();
	await ana.call(`/gotham/api/v1/messages/${message.id}`, { method: "PUT", body: JSON.stringify({ text: "pushed" }) });
	expect(await b.until((e) => e.type === "message" && (e.message as { text: string }).text === "pushed")).toBeDefined();
	await ben.call(`/gotham/api/chat/messages/${message.id}/reactions`, { method: "POST", body: JSON.stringify({ emoji: "🎉" }) });
	expect(await a.until((e) => e.type === "message" && Boolean((e.message as { reactions?: Record<string, string[]> }).reactions?.["🎉"]))).toBeDefined();
	await ben.call(`/gotham/api/chat/messages/${message.id}/pin`, { method: "POST", body: JSON.stringify({ pinned: true }) });
	expect(await a.until((e) => e.type === "message" && (e.message as { pinned?: boolean }).pinned === true)).toBeDefined();
	b.socket.send(JSON.stringify({ type: "typing", channel: open.id }));
	expect(await a.until((e) => e.type === "typing" && e.user === ben.id && e.channel === open.id)).toBeDefined();
	await ana.call(`/gotham/api/v1/messages/${message.id}`, { method: "DELETE" });
	expect(await b.until((e) => e.type === "delete" && (e.ids as string[]).includes(message.id))).toBeDefined();

	const hidden = await ana.call("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "hidden", kind: "channel", private: true, members: [ana.id] }) }).then(json);
	const secret = await send(ana.call, { channel: hidden.id, text: "members only" }).then(json);
	expect(await a.until((e) => e.type === "message" && (e.message as { id: string }).id === secret.id)).toBeDefined();
	a.socket.send(JSON.stringify({ type: "typing", channel: hidden.id }));
	b.socket.send(JSON.stringify({ type: "typing", channel: hidden.id }));
	await Bun.sleep(300);
	expect(b.events.some((e) => JSON.stringify(e).includes(hidden.id))).toBe(false);
	expect(a.events.some((e) => e.type === "typing" && e.channel === hidden.id && e.user === ben.id)).toBe(false);
	await ana.call(`/gotham/api/v1/channels/${hidden.id}`, { method: "PUT", body: JSON.stringify({ members: [ana.id, ben.id] }) });
	expect(await b.until((e) => e.type === "channel" && (e.channel as { id: string }).id === hidden.id)).toBeDefined();
	await ana.call(`/gotham/api/v1/channels/${hidden.id}`, { method: "PUT", body: JSON.stringify({ members: [ana.id] }) });
	expect(await b.until((e) => e.type === "channel-removed" && e.id === hidden.id)).toBeDefined();
	a.socket.close();
	b.socket.close();
});

test("uploads are blobs that only channel members can fetch", async () => {
	const room = await ana.call("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "files", kind: "channel", private: true, members: [ana.id] }) }).then(json);
	const other = await ana.call("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "elsewhere", kind: "channel", private: false }) }).then(json);
	const upload = (who: Member, channel: string, body: BodyInit, type = "text/plain") => who.call(`/gotham/api/chat/files?channel=${channel}&name=${encodeURIComponent("notes/../a.txt")}`, { method: "POST", body, headers: { "content-type": type } });
	expect((await upload(ben, room.id, "nope")).status).toBe(403);
	const file = await upload(ana, room.id, "hello file").then(json);
	expect(file).toMatchObject({ name: "notes..a.txt", type: "text/plain", size: 10 });
	expect(file.data).toBeUndefined();
	const fetched = await ana.call(`/gotham/api/chat/files/${file.id}`);
	expect(fetched.status).toBe(200);
	expect(fetched.headers.get("content-disposition")).toStartWith("attachment");
	expect(fetched.headers.get("x-content-type-options")).toBe("nosniff");
	expect(await fetched.text()).toBe("hello file");
	const part = await ana.call(`/gotham/api/chat/files/${file.id}`, { headers: { range: "bytes=2-5" } });
	expect(part.status).toBe(206);
	expect(part.headers.get("content-range")).toBe("bytes 2-5/10");
	expect(await part.text()).toBe("llo ");
	expect((await ana.call(`/gotham/api/chat/files/${file.id}`, { headers: { range: "bytes=50-" } })).status).toBe(416);
	const clip = await upload(ana, room.id, new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), "video/mp4").then(json);
	expect((await ana.call(`/gotham/api/chat/files/${clip.id}`)).headers.get("content-disposition")).toStartWith("inline");
	expect((await ben.call(`/gotham/api/chat/files/${file.id}`)).status).toBe(404);
	expect((await upload(ana, room.id, new Uint8Array(8 * 1024 * 1024 + 1), "application/octet-stream")).status).toBe(413);
	expect((await send(ana.call, { channel: other.id, text: "steal", files: [{ id: file.id }] })).status).toBe(400);
	expect((await send(ana.call, { channel: room.id, files: [{ name: "x", size: 1, data: "data:text/plain;base64,eA==" }] })).status).toBe(400);
	const message = await send(ana.call, { channel: room.id, text: "see file", files: [{ id: file.id, name: "renamed", size: 1 }] }).then(json);
	expect(message.files).toEqual([{ id: file.id, name: "notes..a.txt", type: "text/plain", size: 10 }]);
	await ana.call(`/gotham/api/v1/messages/${message.id}`, { method: "DELETE" });
	expect((await ana.call(`/gotham/api/chat/files/${file.id}`)).status).toBe(404);
});

test("the migration moves inline data-url attachments into blobs", async () => {
	const sql = new SQL(server.pg);
	const channel = await ana.call("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "legacy", kind: "channel", private: false }) }).then(json);
	const id = crypto.randomUUID();
	const data = { channel: channel.id, author: ana.id, text: "old", files: [{ name: "a.png", size: 3, data: `data:image/png;base64,${Buffer.from("png").toString("base64")}` }, { id: "kept", name: "b", size: 1 }] };
	await sql`insert into gotham_items (kind, id, data, created_by) values ('messages', ${id}, ${data}, ${ana.id})`;
	const text = readFileSync(join(import.meta.dir, "..", "db", "migrations", "231_gotham_chat_files_and_unfurls.sql"), "utf8");
	await sql.begin((tx) => tx.unsafe(text));
	const [row] = await sql`select data from gotham_items where kind = 'messages' and id = ${id}`;
	const [moved, kept] = row.data.files;
	expect(moved).toMatchObject({ name: "a.png", type: "image/png", size: 3 });
	expect(moved.data).toBeUndefined();
	expect(kept).toEqual({ id: "kept", name: "b", size: 1 });
	const response = await ben.call(`/gotham/api/chat/files/${moved.id}`);
	expect(response.headers.get("content-type")).toBe("image/png");
	expect(await response.text()).toBe("png");
	await sql.close();
});

test("unfurl results are cached in postgres", async () => {
	const sql = new SQL(server.pg);
	await ana.call(`/gotham/api/unfurl?url=${encodeURIComponent("http://10.1.2.3/cached")}`);
	const [row] = await sql`select value, expires_at > now() + interval '50 minutes' as fresh from gotham_unfurl_cache where url = 'http://10.1.2.3/cached'`;
	expect(row).toEqual({ value: null, fresh: true });
	await sql.close();
});

test("unfurl connects to the address it validated", async () => {
	let calls = 0;
	const flip = async () => (calls++ === 0 ? ["93.184.215.14"] : ["127.0.0.1"]);
	const target = new URL("https://rebind.example:8443/page?q=1");
	const address = await publicAddress(target, flip);
	expect(address).toBe("93.184.215.14");
	expect(calls).toBe(1);
	const pinned = pinnedRequest(target, address as string);
	expect(pinned.url.href).toBe("https://93.184.215.14:8443/page?q=1");
	expect(pinned.host).toBe("rebind.example:8443");
	expect(pinned.tls).toEqual({ serverName: "rebind.example" });
	expect(pinnedRequest(new URL("http://v6.example/"), "2606:2800::1").url.host).toBe("[2606:2800::1]");
	expect(await publicAddress(new URL("http://mixed.example/"), async () => ["8.8.8.8", "10.0.0.1"])).toBeUndefined();
	expect(await publicAddress(new URL("http://[::ffff:127.0.0.1]/"))).toBeUndefined();
});

test("members may add people but only the creator or an admin changes privacy, archive state or removes others", async () => {
	const room = await ana.call("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "guarded", kind: "channel", private: true, members: [ana.id, ben.id] }) }).then(json);
	const put = (who: Member, body: Record<string, unknown>) => who.call(`/gotham/api/v1/channels/${room.id}`, { method: "PUT", body: JSON.stringify(body) });
	expect((await put(ben, { private: false })).status).toBe(403);
	expect((await put(ben, { archived: true })).status).toBe(403);
	expect((await put(ben, { members: [ben.id] })).status).toBe(403);
	expect((await put(ana, { kind: "dm" })).status).toBe(403);
	expect((await put(ben, { members: [ana.id, ben.id, "carol"] })).status).toBe(200);
	expect((await put(ben, { members: [ana.id, "carol"] })).status).toBe(200);
	expect((await put(ana, { archived: true })).status).toBe(200);
	expect((await put(ana, { archived: false })).status).toBe(200);
});

test("editing a message only drops attachments its author uploaded", async () => {
	const room = await ana.call("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ name: "shared files", kind: "channel", private: false }) }).then(json);
	const upload = (who: Member) => who.call(`/gotham/api/chat/files?channel=${room.id}&name=a.txt`, { method: "POST", body: "content", headers: { "content-type": "text/plain" } }).then(json);
	const anas = await upload(ana);
	await send(ana.call, { channel: room.id, text: "mine", files: [{ id: anas.id }] });
	const message = await send(ben.call, { channel: room.id, text: "borrowed", files: [{ id: anas.id }] }).then(json);
	await ben.call(`/gotham/api/v1/messages/${message.id}`, { method: "PUT", body: JSON.stringify({ text: "borrowed", files: [] }) });
	expect((await ana.call(`/gotham/api/chat/files/${anas.id}`)).status).toBe(200);
});
