import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_workflow_edit_shell", {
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

test("workflow-edit serves the write-mode shell with entry scripts and a route", async () => {
	const shell = await get("/workspace/workflow-edit/");
	expect(shell.status).toBe(200);
	const html = await shell.text();
	expect(html).toContain('<base href="/workspace/workflow-edit/"');
	expect(html).toContain("x-workspace-entry-manifests");
	expect(html).toContain("<script");
	expect(html).not.toContain("Permission denied");
	expect(html).toContain("workflow-builder-write-mode&quot;:&quot;/workspace/workflow-edit");
	const scripts = [...html.matchAll(/<script[^>]+src="([^"]+\.js)"/g)].map(
		(m) => m[1],
	);
	expect(scripts.length).toBeGreaterThan(10);
	const res = await get(scripts[0]);
	expect(res.status).toBe(200);
}, 60000);
