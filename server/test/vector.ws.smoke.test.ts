import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_vector_ws", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "vector ws test password 1",
	});
	cookie = (await login(server.origin, "admin", "vector ws test password 1"))
		.cookie;
}, 180_000);

afterAll(async () => {
	await server.stop();
});

test("vector ws endpoint is not a stub", async () => {
	const res = await fetch(`${server.origin}/vector/ws`, {
		method: "GET",
		headers: {
			cookie,
			upgrade: "websocket",
			connection: "Upgrade",
		},
	});
	expect([101, 400, 401, 426]).toContain(res.status);
});
