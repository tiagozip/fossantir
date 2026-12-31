import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

const rid = "ri.stemma.main.repository.demo-transforms";
let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let admin = { cookie: "", jwt: "" };
let bob = { cookie: "", jwt: "" };

const advert = (service: string, jwt: string) =>
	fetch(`${origin}/stemma/git/${rid}.git/info/refs?service=${service}`, {
		headers: { authorization: `Bearer ${jwt}` },
	});

beforeAll(async () => {
	server = await startServer("fossantir_test_git_authz", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "git authz password",
		FOSSANTIR_ENFORCE_AUTHZ: "1",
	});
	origin = server.origin;
	admin = await login(origin, "admin", "git authz password");
	const created = await fetch(`${origin}/fossantir/api/admin/users`, {
		method: "POST",
		headers: { "content-type": "application/json", cookie: admin.cookie, origin },
		body: JSON.stringify({ username: "bob", password: "bob git password" }),
	});
	expect(created.status).toBe(200);
	bob = await login(origin, "bob", "bob git password");
}, 180000);

afterAll(() => server.stop());

test("git transport enforces repository roles for clone and push", async () => {
	const http = await fetch(`${origin}/stemma/api/repos/${rid}/branches`, {
		headers: { authorization: `Bearer ${bob.jwt}` },
	});
	expect([403, 404]).toContain(http.status);
	expect((await advert("git-upload-pack", bob.jwt)).status).toBe(403);
	expect((await advert("git-receive-pack", bob.jwt)).status).toBe(403);
	const pack = await fetch(`${origin}/stemma/git/${rid}.git/git-upload-pack`, {
		method: "POST",
		headers: { authorization: `Bearer ${bob.jwt}`, "content-type": "application/x-git-upload-pack-request" },
		body: "0000",
	});
	expect(pack.status).toBe(403);
	expect((await advert("git-upload-pack", admin.jwt)).status).toBe(200);
}, 60000);
