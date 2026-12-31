import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

const rid = "ri.stemma.main.repository.demo-transforms";
let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let admin = { cookie: "", jwt: "" };
let bob = { cookie: "", jwt: "" };

beforeAll(async () => {
	server = await startServer("fossantir_test_sec_auth_gate", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "gate admin password",
		FOSSANTIR_ENFORCE_AUTHZ: "1",
	});
	origin = server.origin;
	admin = await login(origin, "admin", "gate admin password");
	const created = await fetch(`${origin}/fossantir/api/admin/users`, {
		method: "POST",
		headers: { "content-type": "application/json", origin, cookie: admin.cookie },
		body: JSON.stringify({ username: "bob", password: "bob gate password" }),
	});
	expect(created.status).toBe(200);
	bob = await login(origin, "bob", "bob gate password");
	expect(bob.response.status).toBe(200);
}, 180_000);

afterAll(() => server.stop());

const basic = (jwt: string) => `Basic ${btoa(`x:${jwt}`)}`;

test("the git transport refuses a signed-in user without access to the repository", async () => {
	const repoApi = await fetch(`${origin}/stemma/api/repos/${rid}/branches`, {
		headers: { authorization: `Bearer ${bob.jwt}` },
	});
	expect(repoApi.status).toBe(403);
	const owner = await fetch(`${origin}/stemma/git/${rid}.git/info/refs?service=git-upload-pack`, {
		headers: { authorization: basic(admin.jwt) },
	});
	expect(owner.status).toBe(200);
	for (const service of ["git-upload-pack", "git-receive-pack"]) {
		const advert = await fetch(`${origin}/stemma/git/${rid}.git/info/refs?service=${service}`, {
			headers: { authorization: basic(bob.jwt) },
		});
		expect(advert.status).toBe(403);
		expect(await advert.text()).not.toContain("refs/heads/master");
	}
	const push = await fetch(`${origin}/stemma/git/${rid}.git/git-receive-pack`, {
		method: "POST",
		headers: { authorization: basic(bob.jwt), "content-type": "application/x-git-receive-pack-request" },
		body: "0000",
	});
	expect(push.status).toBe(403);
});

const socketOutcome = (path: string, cookie: string) =>
	new Promise<{ opened: boolean; messages: string[] }>((resolve) => {
		const messages: string[] = [];
		let opened = false;
		const ws = new WebSocket(`${origin.replace("http", "ws")}${path}`, { headers: { cookie } } as never);
		const done = () => {
			ws.close();
			resolve({ opened, messages });
		};
		ws.onopen = () => {
			opened = true;
			setTimeout(done, 800);
		};
		ws.onmessage = (event) => messages.push(String(event.data));
		ws.onerror = () => resolve({ opened, messages });
		ws.onclose = () => resolve({ opened, messages });
	});

test("websocket upgrades check access to the rid they name", async () => {
	const made = await fetch(`${origin}/notepad/api/notepad/createCompassNotepad`, {
		method: "PUT",
		headers: { "content-type": "application/json", origin, cookie: admin.cookie },
		body: JSON.stringify({ notepadName: "private minutes" }),
	});
	expect(made.status).toBe(200);
	const notepad = (await made.json()).createdNotepadRid as string;
	expect(notepad).toContain("ri.notepad");
	const owner = await socketOutcome(`/notepad/ws/notepad-yjs-collaboration?notepadRid=${notepad}`, admin.cookie);
	expect(owner.opened).toBe(true);
	expect(owner.messages.join("")).toContain("initialDocument");
	const outsider = await socketOutcome(`/notepad/ws/notepad-yjs-collaboration?notepadRid=${notepad}`, bob.cookie);
	expect(outsider.messages.join("")).not.toContain("initialDocument");
	expect(outsider.opened).toBe(false);
	const plain = await fetch(`${origin}/notepad/api/notepad/metadata/${notepad}`, { headers: { cookie: bob.cookie } });
	expect(plain.status).toBe(403);
});

test("the anonymous flood limit also covers percent-encoded public paths", async () => {
	const limited = await startServer("fossantir_test_sec_auth_gate_rl", {
		FOSSANTIR_RATE_LIMIT_PUBLIC_RPM: "3",
	});
	try {
		const statuses = async (path: string) => {
			const seen: number[] = [];
			for (let i = 0; i < 8; i++) seen.push((await fetch(`${limited.origin}${path}`)).status);
			return seen;
		};
		expect(await statuses("/%6Cogin/methods")).toContain(429);
	} finally {
		await limited.stop();
	}
}, 240_000);
