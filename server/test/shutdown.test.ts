import { expect, test } from "bun:test";
import { spawnServer } from "./ops-server";

test("sigterm drains an in-flight request, flushes, and exits zero", async () => {
	const server = await spawnServer("fossantir_big_prod_hardening_shutdown", {
		FOSSANTIR_LOG_FORMAT: "json",
		FOSSANTIR_SHUTDOWN_GRACE_MS: "8000",
	});
	try {
		const encoder = new TextEncoder();
		const body = new ReadableStream({
			async start(controller) {
				controller.enqueue(encoder.encode('{"a":'));
				await Bun.sleep(600);
				controller.enqueue(encoder.encode('"b"}'));
				controller.close();
			},
		});
		const pending = fetch(`${server.origin}/fossantir/api/health`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body,
			duplex: "half",
		} as RequestInit);
		await Bun.sleep(200);
		server.proc.kill("SIGTERM");
		const response = await pending;
		expect(response.status).toBeLessThan(500);
		expect(await server.proc.exited).toBe(0);
		expect(server.output()).toContain("shutdown complete");
		const refused = await fetch(`${server.origin}/healthz`).then(
			() => false,
			() => true,
		);
		expect(refused).toBe(true);
	} finally {
		await server.stop();
	}
}, 180_000);

test("sigint also exits zero", async () => {
	const server = await spawnServer("fossantir_big_prod_hardening_sigint", {
		FOSSANTIR_LOG_FORMAT: "json",
	});
	try {
		server.proc.kill("SIGINT");
		expect(await server.proc.exited).toBe(0);
	} finally {
		await server.stop();
	}
}, 180_000);
