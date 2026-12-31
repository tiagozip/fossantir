import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

const paths = [
	"/eddie/ws",
	"/code-assist-proxy/ws/api",
	"/fusion-file-conversion/ws",
	"/language-model-service/ws",
	"/notifications/ws",
	"/stream-proxy/ws",
	"/solution-design/ws",
	"/vector/ws",
	"/map-rendering-service/ws/subscriptions",
];

let server: Awaited<ReturnType<typeof startServer>>;
let session = { cookie: "", jwt: "" };

beforeAll(async () => {
	server = await startServer("fossantir_test_websocket_shims", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "websocket shim test password",
	});
	session = await login(server.origin, "admin", "websocket shim test password");
}, 180_000);

afterAll(() => server.stop());

const exchange = (path: string) =>
	new Promise<unknown[]>((resolve, reject) => {
		const received: unknown[] = [];
		const url = `${server.origin.replace("http", "ws")}${path}`;
		const ws = new WebSocket(url, { headers: { cookie: session.cookie } } as never);
		ws.onopen = () => ws.send(JSON.stringify({ type: "ping", payload: path }));
		ws.onmessage = (event) => {
			received.push(JSON.parse(String(event.data)));
			ws.close();
		};
		ws.onclose = () => resolve(received);
		ws.onerror = () => reject(new Error(`socket error for ${path}`));
	});

test.each(paths)("%s upgrades and answers ping frames", async (path) => {
	expect(await exchange(path)).toEqual([{ type: "pong", payload: path }]);
});

test("shim websocket paths still require a signed-in session", async () => {
	for (const path of paths) {
		expect((await fetch(`${server.origin}${path}`)).status).toBe(401);
	}
});

test("map rendering subscriptions complete graphql subscribe probes", async () => {
	const received = await new Promise<unknown[]>((resolve, reject) => {
		const frames: unknown[] = [];
		const ws = new WebSocket(
			`${server.origin.replace("http", "ws")}/map-rendering-service/ws/subscriptions`,
			{ headers: { cookie: session.cookie } } as never,
		);
		ws.onopen = () => {
			ws.send(JSON.stringify({ type: "connection_init" }));
			ws.send(JSON.stringify({ id: "sub-1", type: "subscribe", payload: {} }));
		};
		ws.onmessage = (event) => {
			frames.push(JSON.parse(String(event.data)));
			if (frames.length === 2) ws.close();
		};
		ws.onclose = () => resolve(frames);
		ws.onerror = () => reject(new Error("socket error for map rendering"));
	});
	expect(received).toEqual([
		{ type: "connection_ack" },
		{ id: "sub-1", type: "complete" },
	]);
});
