import { afterAll, beforeAll, expect, test } from "bun:test";
import { cookiesOf, login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
const admin = { cookie: "" };
const alice = { id: "", cookie: "" };
const bob = { id: "", cookie: "" };

const req = (u: { cookie: string }, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
	fetch(`${origin}${path}`, {
		method,
		headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), origin, cookie: u.cookie, ...headers },
		body: body !== undefined ? JSON.stringify(body) : undefined,
	});

beforeAll(async () => {
	server = await startServer("fossantir_r18_sec_comments_idor");
	origin = server.origin;
	const setup = await fetch(`${origin}/login/setup`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ username: "root", displayName: "Root", password: "root password 1" }),
	});
	admin.cookie = `FOSSANTIR_SESSION=${cookiesOf(setup).FOSSANTIR_SESSION}`;
	for (const [u, name] of [[alice, "alice"], [bob, "bob"]] as const) {
		await req(admin, "POST", "/fossantir/api/admin/users", { username: name, displayName: name, password: `${name} password 1` });
		u.cookie = (await login(origin, name, `${name} password 1`)).cookie;
		u.id = (await req(u, "GET", "/multipass/api/me").then((r) => r.json())).id;
	}
}, 200000);
afterAll(() => server?.stop());

const thread = `ri.foundry.main.dataset.cm-${crypto.randomUUID()}`;
const commentsOf = async () => {
	const page = await req(alice, "POST", "/comments/api/comments/page-v2", { resourceId: thread, pageSize: 50 }).then((r) => r.json());
	return page.comments as Array<{ id: string; content: { text: string }; createdBy: { userId: string } }>;
};

test("a comment cannot be authored as another user", async () => {
	const forged = await req(bob, "POST", `/comments/api/${thread}/comments`, { content: { text: "forged" } }, { "on-behalf-of": alice.id });
	expect(forged.status).toBe(200);
	const stored = (await commentsOf()).find((c) => c.content.text === "forged");
	expect(stored?.createdBy.userId).toBe(bob.id);
});

test("other users cannot edit or delete a comment", async () => {
	const created = await req(alice, "POST", `/comments/api/${thread}/comments`, { content: { text: "alice original" } }).then((r) => r.json());
	const id = created.comment.id as string;
	const edit = await req(bob, "PUT", `/comments/api/${thread}/comments/${id}`, { content: { text: "bob rewrote" } });
	expect(edit.status).toBe(403);
	const asAlice = await req(bob, "PUT", `/comments/api/${thread}/comments/${id}`, { content: { text: "bob rewrote" } }, { "on-behalf-of": alice.id });
	expect(asAlice.status).toBe(403);
	const del = await req(bob, "DELETE", `/comments/api/${thread}/comments/${id}`);
	expect(del.status).toBe(403);
	const kept = (await commentsOf()).find((c) => c.id === id);
	expect(kept?.content.text).toBe("alice original");
	expect((await req(alice, "PUT", `/comments/api/${thread}/comments/${id}`, { content: { text: "alice edited" } })).status).toBe(200);
	expect((await req(alice, "DELETE", `/comments/api/${thread}/comments/${id}`)).status).toBe(204);
	expect((await commentsOf()).some((c) => c.id === id)).toBe(false);
});
