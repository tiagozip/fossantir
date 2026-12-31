import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let admin = { cookie: "", jwt: "" };
let bob = { cookie: "", jwt: "" };

let hits = 0;
const secretServer = Bun.serve({
	port: 0,
	fetch: () => {
		hits++;
		return new Response("secret,value\ntoken,AKIAEXFILTRATED\n", {
			headers: { "content-type": "text/csv" },
		});
	},
});
const secretUrl = `http://127.0.0.1:${secretServer.port}/latest/meta-data`;

beforeAll(async () => {
	server = await startServer("fossantir_test_sec_ssrf", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "ssrf admin password",
	});
	origin = server.origin;
	admin = await login(origin, "admin", "ssrf admin password");
	const created = await fetch(`${origin}/fossantir/api/admin/users`, {
		method: "POST",
		headers: { "content-type": "application/json", cookie: admin.cookie },
		body: JSON.stringify({ username: "bob", password: "bob password 1" }),
	});
	expect(created.status).toBe(200);
	bob = await login(origin, "bob", "bob password 1");
}, 180000);

afterAll(async () => {
	secretServer.stop(true);
	await server.stop();
});

const post = (path: string, body: unknown, cookie: string) =>
	fetch(`${origin}${path}`, {
		method: "POST",
		headers: { "content-type": "application/json", cookie, origin },
		body: JSON.stringify(body),
	});

test("non-admin cannot make the server fetch a loopback target through a magritte extract", async () => {
	const extractRid = `ri.magritte.main.extract.${crypto.randomUUID()}`;
	const runner = await post(
		`/magritte-coordinator/api/extract-store/extract/${encodeURIComponent(extractRid)}/runner`,
		{
			kind: "csv-url",
			name: "ssrf",
			sourceRid: "ri.magritte.main.source.ssrf",
			datasetRid: `ri.foundry.main.dataset.${crypto.randomUUID()}`,
			config: { url: secretUrl },
			mode: "snapshot",
		},
		bob.cookie,
	);
	expect(runner.status).toBeLessThan(500);

	const run = await post(
		`/magritte-coordinator/api/extract-store/extract/${encodeURIComponent(extractRid)}/run`,
		{ wait: true },
		bob.cookie,
	);
	const serialized = JSON.stringify(await run.json());
	expect(serialized).not.toContain("AKIAEXFILTRATED");
	expect(hits).toBe(0);
});
