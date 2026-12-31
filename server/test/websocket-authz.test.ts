import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let admin = { cookie: "" };
let bob = { cookie: "" };
let notepadRid = "";

const call = async (path: string, cookie: string, method = "GET", data?: unknown) =>
	fetch(`${origin}${path}`, {
		method,
		headers: { "content-type": "application/json", cookie, origin },
		body: data === undefined ? undefined : JSON.stringify(data),
	});

const openSocket = (path: string, cookie: string) =>
	new Promise<{ status: "open" | "refused"; first?: string }>((done) => {
		const socket = new WebSocket(`${origin.replace("http", "ws")}${path}`, { headers: { cookie } } as never);
		const finish = (result: { status: "open" | "refused"; first?: string }) => {
			try {
				socket.close();
			} catch {}
			done(result);
		};
		const timer = setTimeout(() => finish({ status: "refused" }), 4000);
		socket.onmessage = (event) => {
			clearTimeout(timer);
			finish({ status: "open", first: String(event.data) });
		};
		socket.onerror = () => {
			clearTimeout(timer);
			finish({ status: "refused" });
		};
		socket.onclose = () => {
			clearTimeout(timer);
			finish({ status: "refused" });
		};
	});

beforeAll(async () => {
	server = await startServer("fossantir_test_ws_authz", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "websocket authz password",
		FOSSANTIR_ENFORCE_AUTHZ: "1",
	});
	origin = server.origin;
	admin = await login(origin, "admin", "websocket authz password");
	const created = await call("/fossantir/api/admin/users", admin.cookie, "POST", {
		username: "bob",
		password: "bob websocket password",
	});
	expect(created.status).toBe(200);
	bob = await login(origin, "bob", "bob websocket password");
	const notepad = await call("/notepad/api/notepad/createCompassNotepad", admin.cookie, "PUT", {
		notepadName: "private minutes",
		contents: JSON.stringify([{ type: "paragraph", children: [{ text: "board secret salary data" }] }]),
	});
	expect(notepad.status).toBe(200);
	notepadRid = (await notepad.json()).createdNotepadRid;
	expect(notepadRid).toStartWith("ri.notepad.main.notepad.");
}, 180000);

afterAll(() => server.stop());

test("a websocket upgrade is authorized the same way the http route is", async () => {
	const http = await call(`/notepad/api/notepad/${notepadRid}`, bob.cookie);
	expect([403, 404]).toContain(http.status);
	const refused = await openSocket(
		`/notepad/ws/notepad-yjs-collaboration?notepadRid=${notepadRid}`,
		bob.cookie,
	);
	expect(refused.first ?? "").not.toContain("board secret salary data");
	expect(refused.status).toBe("refused");
	const allowed = await openSocket(
		`/notepad/ws/notepad-yjs-collaboration?notepadRid=${notepadRid}`,
		admin.cookie,
	);
	expect(allowed.status).toBe("open");
	expect(allowed.first ?? "").toContain("initialDocument");
}, 60000);
