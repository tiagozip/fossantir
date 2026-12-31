import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_monocle_ws_live", {
		FOSSANTIR_ADMIN_USERNAME: "root",
		FOSSANTIR_ADMIN_PASSWORD: "root password 1",
	});
	cookie = (await login(server.origin, "root", "root password 1")).cookie;
}, 180_000);

afterAll(async () => {
	await server.stop();
});

const open = (messages: string[]) =>
	new Promise<{ closed: { code: number; reason: string } | undefined }>(
		(resolve, reject) => {
			const socket = new WebSocket(
				`${server.origin.replace("http", "ws")}/monocle/ws/graphql`,
				{ headers: { cookie, origin: server.origin } } as never,
			);
			const state = {
				closed: undefined as { code: number; reason: string } | undefined,
			};
			socket.onopen = () => {
				for (const message of messages) socket.send(message);
				setTimeout(() => {
					socket.close();
					resolve(state);
				}, 1500);
			};
			socket.onclose = (event) => {
				state.closed = { code: event.code, reason: event.reason };
				resolve(state);
			};
			socket.onerror = () => reject(new Error("socket error"));
		},
	);

test("the client keepalive ping and a graphql-ws handshake keep the socket open", async () => {
	const result = await open([
		"ping",
		JSON.stringify({ type: "connection_init" }),
		JSON.stringify({ type: "ping" }),
	]);
	expect(result.closed?.code).not.toBe(4400);
	expect(result.closed?.code).not.toBe(4401);
});

test("a malformed frame is closed with 4400", async () => {
	const result = await open(["not json"]);
	expect(result.closed).toEqual({ code: 4400, reason: "Invalid message" });
});
