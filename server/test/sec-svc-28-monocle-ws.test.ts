import { afterAll, beforeAll, expect, test } from "bun:test";
import { cookiesOf, login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
const alice = { id: "", cookie: "" };
const bob = { id: "", cookie: "" };

const meOf = (cookie: string) => fetch(`${origin}/multipass/api/me`, { headers: { cookie } }).then((r) => r.json());

beforeAll(async () => {
	server = await startServer("fossantir_r18_sec_svc_28_ws");
	origin = server.origin;
	const setup = await fetch(`${origin}/login/setup`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ username: "alice", displayName: "Alice Admin", password: "alice password 1" }),
	});
	alice.cookie = `FOSSANTIR_SESSION=${cookiesOf(setup).FOSSANTIR_SESSION}`;
	alice.id = (await meOf(alice.cookie)).id;
	await fetch(`${origin}/fossantir/api/admin/users`, {
		method: "POST",
		headers: { "content-type": "application/json", origin, cookie: alice.cookie },
		body: JSON.stringify({ username: "bob", displayName: "Bob Builder", password: "bob password 1" }),
	});
	bob.cookie = (await login(origin, "bob", "bob password 1")).cookie;
	bob.id = (await meOf(bob.cookie)).id;
}, 180_000);

afterAll(async () => {
	await server?.stop();
});

const exchange = (cookie: string, message: unknown) =>
	new Promise<Record<string, any>>((resolve, reject) => {
		const socket = new WebSocket(`${origin.replace("http", "ws")}/monocle/ws/graphql`, { headers: { cookie, origin } } as never);
		const timer = setTimeout(() => reject(new Error("no reply")), 15000);
		socket.onopen = () => socket.send(JSON.stringify(message));
		socket.onmessage = (event) => {
			clearTimeout(timer);
			socket.close();
			resolve(JSON.parse(String(event.data)));
		};
		socket.onerror = () => reject(new Error("socket error"));
	});

test("monocle graphql socket answers as the signed-in user, not the fallback admin", async () => {
	expect(bob.id).not.toBe(alice.id);
	const reply = await exchange(bob.cookie, { id: "1", query: "query Me { me { id } }" });
	expect(reply.data.me.id).toBe(bob.id);
});
