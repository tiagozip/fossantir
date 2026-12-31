import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_map_layer_shell", {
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

test("map-layer-app gets its own shell and a trailing slash redirect", async () => {
	const bare = await get("/workspace/map-layer-app?x=1");
	expect(bare.status).toBe(302);
	expect(bare.headers.get("location")).toBe(
		`${server.origin}/workspace/map-layer-app/?x=1`,
	);
	const shell = await get("/workspace/map-layer-app/");
	expect(shell.status).toBe(200);
	const html = await shell.text();
	expect(html).toContain('<base href="/workspace/map-layer-app/"');
	expect(html).toContain("107dcaa9037ff8f1596fa2d27456ef1ad39c3ed5e6e27416ec9409bb7106275d.js");
	expect(html).not.toContain("107dcaa9037ff8f1596fa2d27456ef1ad39c3ed5e6e27416ec9409bb7106275d.jsx");
});
