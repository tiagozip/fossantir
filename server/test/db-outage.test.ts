import { afterAll, beforeAll, expect, test } from "bun:test";
import { isDatabaseUnavailable } from "../lib/ops";
import { login } from "./auth-server";
import { spawnServer } from "./ops-server";
import {
	privatePostgresAvailable,
	startPrivatePostgres,
} from "./private-postgres";

const available = privatePostgresAvailable();
let postgres: Awaited<ReturnType<typeof startPrivatePostgres>>;
let server: Awaited<ReturnType<typeof spawnServer>>;
let cookie = "";

beforeAll(async () => {
	if (!available) return;
	postgres = await startPrivatePostgres();
	server = await spawnServer(
		"fossantir_outage",
		{
			FOSSANTIR_ADMIN_USERNAME: "root",
			FOSSANTIR_ADMIN_PASSWORD: "root password 1",
		},
		postgres.url,
	);
	cookie = (await login(server.origin, "root", "root password 1")).cookie;
}, 480_000);

afterAll(async () => {
	if (!available) return;
	server?.proc.kill();
	await server?.proc.exited;
	await postgres?.stop();
});

test("connection failures are classified as unavailable and other errors are not", () => {
	expect(isDatabaseUnavailable({ code: "ERR_POSTGRES_CONNECTION_CLOSED" })).toBe(true);
	expect(isDatabaseUnavailable({ errno: "57P01" })).toBe(true);
	expect(isDatabaseUnavailable({ code: "23505" })).toBe(false);
	expect(isDatabaseUnavailable(new Error("boom"))).toBe(false);
});

test.skipIf(!available)(
	"readyz turns 503 and api calls answer 503 with a retry hint when postgres stops",
	async () => {
		expect((await fetch(`${server.origin}/readyz`)).status).toBe(200);
		await postgres.kill();
		const ready = await fetch(`${server.origin}/readyz`);
		expect(ready.status).toBe(503);
		expect((await ready.json()).checks.database).toBe(false);
		expect((await fetch(`${server.origin}/healthz`)).status).toBe(200);
		const api = await fetch(`${server.origin}/multipass/api/users/current`, {
			headers: { cookie },
		});
		expect(api.status).toBe(503);
		expect(api.headers.get("retry-after")).toBe("2");
		expect((await api.json()).errorName).toBe("Default:ServiceUnavailable");
	},
	240_000,
);
