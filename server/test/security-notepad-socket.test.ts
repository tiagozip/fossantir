import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let admin = { cookie: "" };
let bob = { cookie: "" };

beforeAll(async () => {
	server = await startServer("fossantir_r18_sec_svc_29_notepad_ws", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "notepad ws admin password",
		FOSSANTIR_ENFORCE_AUTHZ: "1",
	});
	origin = server.origin;
	admin = await login(origin, "admin", "notepad ws admin password");
	const created = await fetch(`${origin}/fossantir/api/admin/users`, {
		method: "POST",
		headers: { "content-type": "application/json", cookie: admin.cookie, origin },
		body: JSON.stringify({ username: "bob", password: "bob password 1" }),
	});
	expect(created.status).toBe(200);
	bob = await login(origin, "bob", "bob password 1");
}, 200_000);

afterAll(() => server.stop());

const firstMessage = (cookie: string, rid: string) =>
	new Promise<{ opened: boolean; data?: string; code?: number }>((resolve) => {
		const socket = new WebSocket(`${origin.replace("http", "ws")}/notepad/ws/notepad-yjs-collaboration?notepadRid=${encodeURIComponent(rid)}`, {
			headers: { cookie, origin },
		} as unknown as string[]);
		let opened = false;
		socket.onopen = () => {
			opened = true;
		};
		socket.onmessage = (event) => {
			resolve({ opened, data: String(event.data) });
			socket.close();
		};
		socket.onerror = () => resolve({ opened });
		socket.onclose = (event) => resolve({ opened, code: event.code });
		setTimeout(() => resolve({ opened }), 5000);
	});

test("another user cannot stream a notepad they have no access to over the collaboration socket", async () => {
	const created = await fetch(`${origin}/notepad/api/notepad/document`, {
		method: "POST",
		headers: { "content-type": "application/json", cookie: admin.cookie, origin },
		body: JSON.stringify({ notepadName: "secret plans", contents: JSON.stringify([{ type: "paragraph", children: [{ text: "launch codes 1234" }] }]) }),
	});
	expect(created.status).toBe(200);
	const { notepadRid } = await created.json();

	const rest = await fetch(`${origin}/notepad/api/notepad/${notepadRid}`, { headers: { cookie: bob.cookie } });
	expect(rest.status).toBe(403);

	const own = await firstMessage(admin.cookie, notepadRid);
	expect(own.data).toContain("initialDocument");

	const stolen = await firstMessage(bob.cookie, notepadRid);
	expect(stolen.data).toBeUndefined();
	expect(stolen.opened).toBe(false);
}, 60_000);
