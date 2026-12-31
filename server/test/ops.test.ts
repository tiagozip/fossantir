import { afterAll, beforeAll, expect, test } from "bun:test";
import { login } from "./auth-server";
import { spawnServer } from "./ops-server";

const METRICS_TOKEN = "metrics-token-0123456789";
let server: Awaited<ReturnType<typeof spawnServer>>;
let cookie = "";

beforeAll(async () => {
	server = await spawnServer("fossantir_big_prod_hardening_ops", {
		FOSSANTIR_ADMIN_USERNAME: "root",
		FOSSANTIR_ADMIN_PASSWORD: "root password 1",
		FOSSANTIR_LOG_FORMAT: "json",
		FOSSANTIR_METRICS_TOKEN: METRICS_TOKEN,
	});
	cookie = (await login(server.origin, "root", "root password 1")).cookie;
}, 180_000);

afterAll(async () => {
	await server.stop();
});

test("healthz is public and answers ok", async () => {
	const response = await fetch(`${server.origin}/healthz`);
	expect(response.status).toBe(200);
	expect(await response.text()).toBe("ok\n");
});

test("readyz reports database and flush checks", async () => {
	const response = await fetch(`${server.origin}/readyz`);
	expect(response.status).toBe(200);
	expect(await response.json()).toEqual({
		status: "ready",
		checks: { database: true, flush: true, draining: false },
	});
});

test("every response carries a request id and security headers, and a valid inbound id is kept", async () => {
	const fresh = await fetch(`${server.origin}/healthz`);
	expect(fresh.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
	expect(fresh.headers.get("x-content-type-options")).toBe("nosniff");
	expect(fresh.headers.get("referrer-policy")).toBe("same-origin");
	const kept = await fetch(`${server.origin}/healthz`, {
		headers: { "x-request-id": "trace-abc-12345" },
	});
	expect(kept.headers.get("x-request-id")).toBe("trace-abc-12345");
	const rejected = await fetch(`${server.origin}/healthz`, {
		headers: { "x-request-id": "bad id with spaces" },
	});
	expect(rejected.headers.get("x-request-id")).not.toBe("bad id with spaces");
	const authed = await fetch(`${server.origin}/multipass/api/users/current`, {
		headers: { cookie },
	});
	expect(authed.headers.get("x-request-id")).toBeTruthy();
	expect(authed.headers.get("x-content-type-options")).toBe("nosniff");
});

test("request logs are json lines with the request id and no query string", async () => {
	await fetch(`${server.origin}/healthz?secret=hunter2`, {
		headers: { "x-request-id": "log-probe-123456" },
	});
	await Bun.sleep(100);
	const lines = server
		.output()
		.split("\n")
		.filter((line) => line.startsWith("{"))
		.map((line) => JSON.parse(line));
	const entry = lines.find((line) => line.requestId === "log-probe-123456");
	expect(entry).toMatchObject({
		level: "info",
		message: "request",
		method: "GET",
		path: "/healthz",
		status: 200,
	});
	expect(typeof entry.durationMs).toBe("number");
	expect(server.output()).not.toContain("hunter2");
});

test("metrics refuse anonymous callers and serve prometheus text to the token and to admins", async () => {
	expect((await fetch(`${server.origin}/metrics`)).status).toBe(401);
	expect(
		(
			await fetch(`${server.origin}/metrics`, {
				headers: { authorization: "Bearer wrong-token-0123456789" },
			})
		).status,
	).toBe(401);
	const text = await (
		await fetch(`${server.origin}/metrics`, {
			headers: { authorization: `Bearer ${METRICS_TOKEN}` },
		})
	).text();
	expect(text).toContain("# TYPE fossantir_http_requests_total counter");
	expect(text).toMatch(/fossantir_http_requests_total\{method="GET",status="200"\} \d+/);
	expect(text).toContain('fossantir_http_request_duration_seconds_bucket{le="+Inf"}');
	expect(text).toContain("fossantir_http_in_flight");
	expect(text).toContain("fossantir_db_up 1");
	expect(text).toContain("fossantir_store_flush_ok 1");
	expect(text).toContain("fossantir_db_pool_max_connections 8");
	const admin = await fetch(`${server.origin}/metrics`, { headers: { cookie } });
	expect(admin.status).toBe(200);
	expect(admin.headers.get("content-type")).toContain("text/plain");
});

test("histogram buckets are cumulative", async () => {
	const text = await (
		await fetch(`${server.origin}/metrics`, {
			headers: { authorization: `Bearer ${METRICS_TOKEN}` },
		})
	).text();
	const counts = [...text.matchAll(/duration_seconds_bucket\{le="[^"]+"\} (\d+)/g)].map((m) => Number(m[1]));
	expect(counts.length).toBe(12);
	expect(counts).toEqual([...counts].sort((a, b) => a - b));
	const total = Number(text.match(/duration_seconds_count (\d+)/)?.[1]);
	expect(counts.at(-1)).toBe(total);
});
