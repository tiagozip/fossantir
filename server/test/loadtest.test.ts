import { afterAll, beforeAll, expect, test } from "bun:test";
import { login } from "./auth-server";
import { spawnServer } from "./ops-server";

let server: Awaited<ReturnType<typeof spawnServer>>;
let cookie = "";

beforeAll(async () => {
	server = await spawnServer("fossantir_big_prod_hardening_load", {
		FOSSANTIR_ADMIN_USERNAME: "root",
		FOSSANTIR_ADMIN_PASSWORD: "root password 1",
		FOSSANTIR_RATE_LIMIT_READ_RPM: "1000000",
		FOSSANTIR_RATE_LIMIT_PUBLIC_RPM: "1000000",
	});
	cookie = (await login(server.origin, "root", "root password 1")).cookie;
}, 180_000);

afterAll(async () => {
	await server.stop();
});

const run = async (env: Record<string, string>) => {
	const proc = Bun.spawn(["bun", "scripts/loadtest.ts"], {
		cwd: `${import.meta.dir}/../..`,
		env: {
			...process.env,
			LOAD_ORIGIN: server.origin,
			LOAD_COOKIE: cookie,
			LOAD_SECONDS: "3",
			LOAD_CONCURRENCY: "20",
			...env,
		},
		stdout: "pipe",
		stderr: "pipe",
	});
	const stdout = await new Response(proc.stdout).text();
	return { code: await proc.exited, stdout };
};

test("the load test passes its stated thresholds against a healthy server", async () => {
	const result = await run({ LOAD_MIN_RPS: "50", LOAD_MAX_P99_MS: "2000" });
	expect(result.code).toBe(0);
	const summary = JSON.parse(result.stdout);
	expect(summary.errorRate).toBe(0);
	expect(summary.p99Ms).toBeLessThan(2000);
	expect(summary.rps).toBeGreaterThan(50);
}, 60000);

test("the load test exits non-zero when a threshold is missed", async () => {
	const result = await run({ LOAD_MIN_RPS: "100000000" });
	expect(result.code).toBe(1);
}, 60000);
