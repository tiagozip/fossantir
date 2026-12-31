import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_fforms_shell", {
		FOSSANTIR_ADMIN_USERNAME: "root",
		FOSSANTIR_ADMIN_PASSWORD: "root password 1",
	});
	cookie = (await login(server.origin, "root", "root password 1")).cookie;
}, 180_000);

afterAll(async () => {
	await server.stop();
});

const get = (path: string) =>
	fetch(`${server.origin}${path}`, { redirect: "manual", headers: { cookie } });

test("fforms gets its own shell and is an enabled route everywhere", async () => {
	const shell = await (await get("/workspace/fforms/edit-form/x")).text();
	expect(shell).toContain('<base href="/workspace/fforms/"');
	expect(shell).toContain(
		"2e670b521b13da585ce751cac62d83a0e22aa162276d4d4420f7bed95b614a81.js",
	);
	for (const html of [shell, await (await get("/workspace/compass/")).text()]) {
		expect(html).not.toContain("&quot;/fforms&quot;,");
		expect(html).toContain(
			"&quot;fforms-app&quot;:&quot;/workspace/fforms&quot;",
		);
	}
});
