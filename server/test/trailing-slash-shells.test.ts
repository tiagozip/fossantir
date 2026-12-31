import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_trailing_slash_shells", {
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

for (const app of ["retention-app", "object-view-editor"]) {
	test(`${app} redirects the bare route to its base href`, async () => {
		const bare = await get(`/workspace/${app}?x=1`);
		expect(bare.status).toBe(302);
		expect(bare.headers.get("location")).toBe(
			`${server.origin}/workspace/${app}/?x=1`,
		);
		const shell = await get(`/workspace/${app}/`);
		expect(shell.status).toBe(200);
		expect(await shell.text()).toContain(`<base href="/workspace/${app}/"`);
	});
}

test("object-view-editor keeps object type paths on the shell", async () => {
	const shell = await get("/workspace/object-view-editor/customers");
	expect(shell.status).toBe(200);
});

test("object-view-editor offers the object type picker only on the bare route", async () => {
	const bare = await (await get("/workspace/object-view-editor/")).text();
	expect(bare).toContain("/patches/object-view-editor-picker.js");
	const typed = await (await get("/workspace/object-view-editor/customers")).text();
	expect(typed).not.toContain("/patches/object-view-editor-picker.js");
	const script = await fetch(`${server.origin}/patches/object-view-editor-picker.js`, { headers: { cookie } });
	expect(script.status).toBe(200);
});
