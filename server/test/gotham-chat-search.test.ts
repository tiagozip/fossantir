import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { login, startServer } from "./auth-server";

const scratch = mkdtempSync(join(tmpdir(), "fossantir-gotham-chat-search-"));
let server: Awaited<ReturnType<typeof startServer>>;

const asUser = (session: string) => (path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, { ...init, redirect: "manual", headers: { cookie: session, origin: server.origin, "content-type": "application/json", ...(init.headers ?? {}) } });

type Member = { id: string; call: ReturnType<typeof asUser> };
let admin: ReturnType<typeof asUser>;
let ana: Member;
let ben: Member;

const json = (r: Response) => r.json();
const room = (who: Member, body: Record<string, unknown>) => who.call("/gotham/api/v1/channels", { method: "POST", body: JSON.stringify({ kind: "channel", ...body }) }).then(json);
const say = (who: Member, channel: string, text: string, extra: Record<string, unknown> = {}) => who.call("/gotham/api/v1/messages", { method: "POST", body: JSON.stringify({ channel, text, ...extra }) }).then(json);
const search = (who: Member, q: string, extra = "") => who.call(`/gotham/api/chat/search?q=${encodeURIComponent(q)}${extra}`);

beforeAll(async () => {
	server = await startServer("fossantir_test_gotham_chat_search", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "gotham-search-pass",
		FOSSANTIR_GOTHAM_STATE: scratch,
	});
	admin = asUser((await login(server.origin, "admin", "gotham-search-pass")).cookie);
	const make = async (username: string) => {
		const created = await admin("/fossantir/api/admin/users", { method: "POST", body: JSON.stringify({ username, displayName: username, email: `${username}@example.com`, password: `${username} password 1` }) }).then(json);
		return { id: created.id as string, call: asUser((await login(server.origin, username, `${username} password 1`)).cookie) };
	};
	ana = await make("ana");
	ben = await make("ben");
}, 180_000);

afterAll(async () => {
	await server?.stop();
	rmSync(scratch, { recursive: true, force: true });
});

test("search finds channels by name and messages by text across channels", async () => {
	const alpha = await room(ana, { name: "zebra-ops", private: false });
	const beta = await room(ana, { name: "zebra-logistics", private: false });
	await say(ana, alpha.id, "convoy ZEBRA departs at nine");
	await say(ben, beta.id, "unrelated chatter");
	await say(ben, beta.id, "the zebra convoy is delayed");
	const found = await search(ben, "zebra").then(json);
	expect(found.query).toBe("zebra");
	expect(found.channels.map((c: { name: string }) => c.name)).toEqual(["zebra-logistics", "zebra-ops"]);
	expect(found.messages.map((m: { text: string; channelName: string }) => [m.text, m.channelName])).toEqual([
		["the zebra convoy is delayed", "zebra-logistics"],
		["convoy ZEBRA departs at nine", "zebra-ops"],
	]);
	expect((await search(ben, "zebra", "&limit=1").then(json)).messages).toHaveLength(1);
});

test("search never returns private channels, their messages or direct messages to non-members", async () => {
	const secret = await room(ana, { name: "quokka-secret", private: true, members: [ana.id] });
	await say(ana, secret.id, "quokka launch code 1234");
	const dm = await room(ana, { name: "dm-quokka", kind: "dm", members: [ana.id] });
	await say(ana, dm.id, "quokka private whisper");
	const mine = await search(ana, "quokka").then(json);
	expect(mine.channels.map((c: { name: string }) => c.name).sort()).toEqual(["dm-quokka", "quokka-secret"]);
	expect(mine.messages).toHaveLength(2);
	const theirs = await search(ben, "quokka").then(json);
	expect(theirs.channels).toEqual([]);
	expect(theirs.messages).toEqual([]);
	await ana.call(`/gotham/api/v1/channels/${secret.id}`, { method: "PUT", body: JSON.stringify({ members: [ana.id, ben.id] }) });
	const later = await search(ben, "quokka").then(json);
	expect(later.channels.map((c: { name: string }) => c.name)).toEqual(["quokka-secret"]);
	expect(later.messages.map((m: { text: string }) => m.text)).toEqual(["quokka launch code 1234"]);
});

test("search treats wildcards literally, skips membership events and validates input", async () => {
	const open = await room(ana, { name: "wild", private: false });
	await say(ana, open.id, "progress is 100% done");
	await say(ana, open.id, "progress is 1000 done");
	await say(ana, open.id, "snake_case name");
	await say(ana, open.id, "snakeXcase name");
	expect((await search(ben, "100%").then(json)).messages.map((m: { text: string }) => m.text)).toEqual(["progress is 100% done"]);
	expect((await search(ben, "snake_case").then(json)).messages.map((m: { text: string }) => m.text)).toEqual(["snake_case name"]);
	const priv = await room(ana, { name: "joiners", private: true, members: [ana.id] });
	await ana.call(`/gotham/api/v1/channels/${priv.id}`, { method: "PUT", body: JSON.stringify({ members: [ana.id, ben.id] }) });
	expect((await search(ben, "joined").then(json)).messages.filter((m: { system?: string }) => m.system)).toEqual([]);
	expect((await search(ben, "   ")).status).toBe(400);
	expect((await search(ben, "x".repeat(201))).status).toBe(400);
	expect((await ben.call("/gotham/api/chat/search?q=a", { method: "POST" })).status).toBe(405);
	expect((await fetch(`${server.origin}/gotham/api/chat/search?q=a`, { redirect: "manual" })).status).not.toBe(200);
});
