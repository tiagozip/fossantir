import { afterAll, beforeAll, expect, test } from "bun:test";
import { login } from "./auth-server";
import { spawnServer } from "./ops-server";

let server: Awaited<ReturnType<typeof spawnServer>>;
let cookie = "";

beforeAll(async () => {
	server = await spawnServer("fossantir_big_prod_hardening_rl", {
		FOSSANTIR_ADMIN_USERNAME: "root",
		FOSSANTIR_ADMIN_PASSWORD: "root password 1",
		FOSSANTIR_RATE_LIMIT_PUBLIC_RPM: "6",
		FOSSANTIR_RATE_LIMIT_PUBLIC_WINDOW_MS: "4000",
		FOSSANTIR_RATE_LIMIT_READ_RPM: "5",
		FOSSANTIR_RATE_LIMIT_READ_WINDOW_MS: "4000",
	});
	cookie = (await login(server.origin, "root", "root password 1")).cookie;
	await Bun.sleep(4200);
}, 180_000);

afterAll(async () => {
	await server.stop();
});

test("public endpoints are limited per ip", async () => {
	const statuses: number[] = [];
	for (let i = 0; i < 9; i++)
		statuses.push((await fetch(`${server.origin}/healthz`)).status);
	expect(statuses.filter((status) => status === 200).length).toBe(6);
	expect(statuses.filter((status) => status === 429).length).toBe(3);
	const limited = await fetch(`${server.origin}/login/methods`);
	expect(limited.status).toBe(429);
	expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
});

test("authenticated reads are limited per user and static assets are not", async () => {
	await Bun.sleep(4200);
	const statuses: number[] = [];
	for (let i = 0; i < 8; i++)
		statuses.push(
			(await fetch(`${server.origin}/multipass/api/users/current`, { headers: { cookie } })).status,
		);
	expect(statuses.filter((status) => status === 200).length).toBe(5);
	expect(statuses.filter((status) => status === 429).length).toBe(3);
	for (let i = 0; i < 8; i++) {
		const asset = await fetch(`${server.origin}/patches/theme-sync.js`, { headers: { cookie } });
		expect(asset.status).not.toBe(429);
	}
});

test("rate limited requests show up in the metrics", async () => {
	await Bun.sleep(4200);
	const text = await (await fetch(`${server.origin}/metrics`, { headers: { cookie } })).text();
	expect(text).toMatch(/fossantir_rate_limited_total [1-9]\d*/);
});
