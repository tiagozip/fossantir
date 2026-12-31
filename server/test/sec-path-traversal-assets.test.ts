import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let jwt = "";

const raw = async (path: string) => {
	const url = new URL(server.origin);
	const socket = await Bun.connect({
		hostname: "127.0.0.1",
		port: Number(url.port),
		socket: { data() {}, open() {}, close() {}, error() {} },
	});
	socket.end();
	return fetch(`${server.origin}${path}`, { headers: { authorization: `Bearer ${jwt}` }, redirect: "manual" });
};

beforeAll(async () => {
	server = await startServer("fossantir_sec_path_assets", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "admin password",
	});
	jwt = (await login(server.origin, "admin", "admin password")).jwt;
}, 180_000);

afterAll(async () => {
	await server?.stop();
});

const probes = [
	"/assets/content-addressable-storage/frontend/..%2f..%2fpackage.json",
	"/assets/content-addressable-storage/frontend/x%2f..",
	"/assets/content-addressable-storage/frontend/%2e%2e%2f%2e%2e%2fpackage.json",
	"/assets/content-addressable-storage/frontend/..%5c..%5cpackage.json",
	"/assets/static/..%2f..%2f..%2fpackage.json",
	"/assets/static/%2e%2e/%2e%2e/package.json",
	"/patches/..%2fpackage.json",
	"/patches/%2e%2e/package.json",
	"/patches/../package.json",
	"/fossantir-app/..%2f..%2fpackage.js",
	"/example-apps/..%2f..%2f..%2fpackage.json",
	"/documentation/api/doc?path=..%2fpackage.json",
	"/documentation/api/docs/..%2fpackage.json",
	"/apps/..%2f..%2fpackage.json/x",
	"/fossantir/apps/..%2fpackage.json/",
];

test("path traversal probes never return repository files", async () => {
	for (const probe of probes) {
		const response = await raw(probe);
		const text = await response.text();
		expect(text, probe).not.toContain('"scripts"');
		expect(text, probe).not.toContain("@biomejs");
	}
});
