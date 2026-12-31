import { afterAll, beforeAll, expect, test } from "bun:test";
import type { ServerWebSocket } from "bun";
import {
	connectedAgents,
	handleTunnelClose,
	handleTunnelMessage,
	requestThroughTunnel,
	type TunnelSocketData,
	tunnelSocketData,
} from "../services/on-prem-proxy";
import { login, startServer } from "./auth-server";

const fakeSocket = () => {
	const sent: Record<string, unknown>[] = [];
	const closed: unknown[] = [];
	const socket = {
		data: tunnelSocketData(),
		send: (message: string) => sent.push(JSON.parse(message)),
		close: (code: number, reason: string) => closed.push([code, reason]),
	};
	return {
		socket: socket as unknown as ServerWebSocket<TunnelSocketData>,
		sent,
		closed,
	};
};

const hello = (agentId: string) => JSON.stringify({ type: "hello", agentId });

test("hello registers the agent and a second hello is rejected", () => {
	const { socket, sent, closed } = fakeSocket();
	handleTunnelMessage(socket, hello("agent-a"));
	expect(sent).toEqual([{ type: "ready", agentId: "agent-a" }]);
	expect(connectedAgents().map((a) => a.agentId)).toContain("agent-a");
	handleTunnelMessage(socket, hello("agent-a"));
	expect(closed).toEqual([[4429, "Already registered"]]);
	handleTunnelClose(socket);
	expect(connectedAgents().map((a) => a.agentId)).not.toContain("agent-a");
});

test("messages before hello and malformed messages close the socket", () => {
	const first = fakeSocket();
	handleTunnelMessage(first.socket, JSON.stringify({ type: "response", id: "x" }));
	expect(first.closed).toEqual([[4401, "Unauthorized"]]);
	const second = fakeSocket();
	handleTunnelMessage(second.socket, "not json");
	expect(second.closed).toEqual([[4400, "Invalid message"]]);
	const third = fakeSocket();
	handleTunnelMessage(third.socket, JSON.stringify({ type: "hello" }));
	expect(third.closed).toEqual([[4400, "agentId required"]]);
});

test("ping is answered with pong before registration", () => {
	const { socket, sent } = fakeSocket();
	handleTunnelMessage(socket, JSON.stringify({ type: "ping", payload: 7 }));
	expect(sent).toEqual([{ type: "pong", payload: 7 }]);
});

test("requests are relayed to the agent and resolved by its response", async () => {
	const { socket, sent } = fakeSocket();
	handleTunnelMessage(socket, hello("agent-b"));
	const pending = requestThroughTunnel("agent-b", {
		method: "GET",
		url: "http://db.internal/health",
	});
	const request = sent[1] as { id: string; type: string; url: string };
	expect(request.type).toBe("request");
	expect(request.url).toBe("http://db.internal/health");
	handleTunnelMessage(
		socket,
		JSON.stringify({ type: "response", id: request.id, status: 204, body: "ok" }),
	);
	expect(await pending).toEqual({ status: 204, headers: {}, body: "ok" });
	handleTunnelClose(socket);
});

test("agent errors, disconnects and unknown agents reject the request", async () => {
	const { socket, sent } = fakeSocket();
	handleTunnelMessage(socket, hello("agent-c"));
	const failed = requestThroughTunnel("agent-c", { method: "GET", url: "x" });
	handleTunnelMessage(
		socket,
		JSON.stringify({ type: "error", id: (sent[1] as { id: string }).id, message: "refused" }),
	);
	expect(failed).rejects.toThrow("refused");
	const dropped = requestThroughTunnel("agent-c", { method: "GET", url: "y" });
	handleTunnelClose(socket);
	expect(dropped).rejects.toThrow("tunnel closed");
	expect(requestThroughTunnel("agent-c", { method: "GET", url: "z" })).rejects.toThrow(
		"not connected",
	);
});

test("a newer connection for the same agent replaces the old one", () => {
	const old = fakeSocket();
	const fresh = fakeSocket();
	handleTunnelMessage(old.socket, hello("agent-d"));
	handleTunnelMessage(fresh.socket, hello("agent-d"));
	expect(old.closed).toEqual([[4409, "Replaced by a newer connection"]]);
	handleTunnelClose(old.socket);
	expect(connectedAgents().map((a) => a.agentId)).toContain("agent-d");
	handleTunnelClose(fresh.socket);
});

let server: Awaited<ReturnType<typeof startServer>>;
let session = { cookie: "", jwt: "" };

beforeAll(async () => {
	server = await startServer("fossantir_test_onprem", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "onprem test password",
	});
	session = await login(server.origin, "admin", "onprem test password");
}, 180_000);

afterAll(() => server.stop());

const exchange = (url: string, headers: Record<string, string>) =>
	new Promise<unknown[]>((resolve, reject) => {
		const received: unknown[] = [];
		const ws = new WebSocket(url, { headers } as never);
		ws.onopen = () => ws.send(hello("agent-e2e"));
		ws.onmessage = (event) => {
			received.push(JSON.parse(String(event.data)));
			if (received.length === 1) ws.send(JSON.stringify({ type: "ping", payload: 1 }));
			if (received.length === 2) ws.close();
		};
		ws.onclose = () => resolve(received);
		ws.onerror = () => reject(new Error("socket error"));
	});

test("the real server upgrades /on-prem-proxy/ws/tunnel for signed-in agents only", async () => {
	const wsUrl = `${server.origin.replace("http", "ws")}/on-prem-proxy/ws/tunnel`;
	expect(await exchange(wsUrl, { cookie: session.cookie })).toEqual([
		{ type: "ready", agentId: "agent-e2e" },
		{ type: "pong", payload: 1 },
	]);
	expect(await exchange(wsUrl, { authorization: `Bearer ${session.jwt}` })).toHaveLength(2);
	expect((await fetch(`${server.origin}/on-prem-proxy/ws/tunnel`)).status).toBe(401);
	expect(exchange(wsUrl, {})).rejects.toThrow();
});
