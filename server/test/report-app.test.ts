import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_report_app", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "report app test password 1",
	});
	cookie = (await login(server.origin, "admin", "report app test password 1"))
		.cookie;
}, 180_000);

afterAll(async () => {
	await server.stop();
});

test("report route renders after login", async () => {
	const res = await fetch(`${server.origin}/workspace/report/`, {
		headers: { cookie },
	});
	expect(res.status).toBe(200);
	const html = await res.text();
	expect(html).toContain('<base href="/workspace/report/"');
});
