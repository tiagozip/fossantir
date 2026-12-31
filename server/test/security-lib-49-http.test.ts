import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let admin = { cookie: "" };
let alice = { cookie: "" };
let probe: ReturnType<typeof Bun.serve>;

const post = (path: string, body: unknown, cookie: string) =>
	fetch(`${origin}${path}`, {
		method: "POST",
		headers: { "content-type": "application/json", origin, cookie },
		body: JSON.stringify(body),
	});

beforeAll(async () => {
	server = await startServer("fossantir_test_sl49");
	origin = server.origin;
	await fetch(`${origin}/login/setup`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ username: "root", password: "root password 1" }),
	});
	admin = await login(origin, "root", "root password 1");
	await post("/fossantir/api/admin/users", { username: "alice", password: "alice password 1" }, admin.cookie);
	alice = await login(origin, "alice", "alice password 1");
	probe = Bun.serve({
		port: 6493,
		hostname: "127.0.0.1",
		fetch: () => new Response("secret,value\ninternal,hunter2\n"),
	});
}, 180000);

afterAll(async () => {
	probe.stop(true);
	await server.stop();
});

test("an ordinary user cannot drive a connector runner through a source they own", async () => {
	const created = await post(
		"/magritte-coordinator/api/source-store/source/v3",
		{
			name: "alice probe",
			sourceType: "directory",
			source: {
				tables: [
					{
						locator: { name: "ssrf", schema: "public" },
						runner: {
							kind: "csv-url",
							mode: "snapshot",
							config: { url: "http://127.0.0.1:6493/internal" },
						},
					},
				],
			},
		},
		alice.cookie,
	);
	expect(created.status).toBe(200);
	const rid = (await created.json()) as string;
	const preview = await post(
		`/magritte-coordinator/api/explore/table-based/${rid}/preview-table`,
		{ locator: { name: "ssrf", schema: "public" }, maxRows: 5 },
		alice.cookie,
	);
	expect(preview.status).toBe(403);
	expect(await preview.text()).not.toContain("hunter2");
});
