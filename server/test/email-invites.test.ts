import { afterAll, beforeAll, expect, test } from "bun:test";
import net from "node:net";
import { migrate, pg } from "../db";
import { verifyPassword } from "../lib/accounts";
import { fallbackUser, userContext } from "../lib/current-user";
import { handleLogin } from "../lib/login";
import { capToken } from "../../scripts/cap-token.cjs";
import { dispatch, loadServices } from "../router";

let smtp: net.Server;
let capServer: ReturnType<typeof Bun.serve>;
let message = "";
const oldSmtp = process.env.FOSSANTIR_SMTP_URL;
const oldPublic = process.env.FOSSANTIR_PUBLIC_URL;
beforeAll(async () => {
	await migrate();
	await loadServices();
	capServer = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const url = new URL(request.url);
			return (await handleLogin(request, url, url.pathname)) ?? new Response(null, { status: 404 });
		},
	});
	smtp = net.createServer((socket) => {
		socket.write("220 test smtp\r\n");
		let buffer = "";
		let data = false;
		socket.on("data", (bytes) => {
			buffer += bytes.toString();
			if (data) {
				const end = buffer.indexOf("\r\n.\r\n");
				if (end < 0) return;
				message = buffer.slice(0, end);
				buffer = buffer.slice(end + 5);
				data = false;
				socket.write("250 queued\r\n");
			}
			while (buffer.includes("\r\n")) {
				const index = buffer.indexOf("\r\n");
				const line = buffer.slice(0, index);
				buffer = buffer.slice(index + 2);
				if (line === "DATA") { data = true; socket.write("354 send message\r\n"); break; }
				if (line === "QUIT") socket.end("221 bye\r\n");
				else socket.write("250 ok\r\n");
			}
		});
	});
	await new Promise<void>((resolve) => smtp.listen(0, "127.0.0.1", resolve));
	const address = smtp.address() as net.AddressInfo;
	process.env.FOSSANTIR_SMTP_URL = `smtp://127.0.0.1:${address.port}`;
	process.env.FOSSANTIR_PUBLIC_URL = "http://localhost";
});
afterAll(() => {
	smtp?.close();
	capServer?.stop(true);
	if (oldSmtp === undefined) delete process.env.FOSSANTIR_SMTP_URL; else process.env.FOSSANTIR_SMTP_URL = oldSmtp;
	if (oldPublic === undefined) delete process.env.FOSSANTIR_PUBLIC_URL; else process.env.FOSSANTIR_PUBLIC_URL = oldPublic;
});
const admin = async (method: string, input?: unknown) => {
	const url = new URL("http://localhost/fossantir/api/admin/invitations");
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: input === undefined ? undefined : JSON.stringify(input) }), url, url.pathname);
	if (!response) throw new Error("unhandled invitations");
	return response;
};
const login = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await handleLogin(new Request(url, { method, headers: { "content-type": "application/json", origin: "http://localhost" }, body: input === undefined ? undefined : JSON.stringify(input) }), url, url.pathname);
	if (!response) throw new Error("unhandled invitation acceptance");
	return response;
};

test("email invitation delivers a one-time link and sets a password", async () => {
	const email = `invite-${crypto.randomUUID()}@example.test`;
	expect((await userContext.run({ ...fallbackUser, isAdmin: false }, () => admin("POST", { email }))).status).toBe(403);
	const sent = await admin("POST", { email, displayName: "New colleague" });
	expect(sent.status).toBe(201);
	const invitation = await sent.json();
	expect(invitation.email).toBe(email);
	expect(message).toContain(`To: ${email}`);
	const decoded = Buffer.from(message.split("\r\n\r\n")[1].replaceAll("\r\n", ""), "base64").toString();
	const link = decoded.match(/http:\/\/localhost\/login\/invite\/[\w-]+/)?.[0];
	expect(link).toBeDefined();
	const path = new URL(link!).pathname;
	expect(JSON.stringify(invitation)).not.toContain(path.split("/").at(-1)!);
	expect((await login("GET", path)).status).toBe(200);
	expect((await login("POST", path, { password: "short" })).status).toBe(400);
	expect((await login("POST", path, { password: "invited-password-123", displayName: "Accepted colleague" })).status).toBe(200);
	const user = await verifyPassword(email, "invited-password-123");
	expect(user).toMatchObject({ id: invitation.userId, displayName: "Accepted colleague", status: "active" });
	expect((await login("POST", path, { password: "another-password" })).status).toBe(410);
	const [stored] = await pg`select * from user_invitations where id = ${invitation.id}`;
	expect(stored.accepted_at).not.toBeNull();
	expect(stored.token_hash).not.toBe(path.split("/").at(-1));
	expect((await login("POST", "/login/password", { capToken: await capToken(`http://localhost:${capServer.port}`), username: email, password: "invited-password-123" })).headers.get("set-cookie")).toContain("FOSSANTIR_SESSION");
});
