import type { Server, ServerWebSocket } from "bun";
import { currentUser } from "../lib/current-user";
import type { Ctx, Service } from "../router";

type Pending = {
	resolve: (value: TunnelResponse) => void;
	reject: (error: Error) => void;
	timer: ReturnType<typeof setTimeout>;
};

export type TunnelResponse = {
	status: number;
	headers: Record<string, string>;
	body: string | null;
};

export type TunnelRequest = {
	method: string;
	url: string;
	headers?: Record<string, string>;
	body?: string | null;
};

type Socket = Pick<ServerWebSocket<TunnelSocketData>, "data" | "send" | "close">;

export type TunnelSocketData = {
	agentId: string | null;
	userId: string;
	isAdmin: boolean;
	connectedAt: string | null;
	pending: Map<string, Pending>;
	open?: (ws: ServerWebSocket<unknown>) => void;
	message?: (ws: ServerWebSocket<unknown>, message: string | Buffer) => void;
	close?: (ws: ServerWebSocket<unknown>) => void;
};

const tunnels = new Map<string, Socket>();
const agentOwners = new Map<string, string>();

let registeredOwnerOf: (agentId: string) => string | undefined = () => undefined;

export const setTunnelAgentOwnerResolver = (
	resolver: (agentId: string) => string | undefined,
) => {
	registeredOwnerOf = resolver;
};

const ownerOf = (agentId: string) =>
	registeredOwnerOf(agentId) ??
	tunnels.get(agentId)?.data.userId ??
	agentOwners.get(agentId);

const parse = (raw: string | Buffer) => {
	try {
		return JSON.parse(String(raw));
	} catch {
		return undefined;
	}
};

const send = (socket: Socket, message: Record<string, unknown>) =>
	socket.send(JSON.stringify(message));

const failPending = (data: TunnelSocketData, reason: string) => {
	for (const entry of data.pending.values()) {
		clearTimeout(entry.timer);
		entry.reject(new Error(reason));
	}
	data.pending.clear();
};

export const handleTunnelMessage = (socket: Socket, raw: string | Buffer) => {
	const event = parse(raw);
	const type = event?.type;
	if (typeof type !== "string") return socket.close(4400, "Invalid message");
	if (type === "ping")
		return send(socket, { type: "pong", payload: event.payload });
	if (type === "hello") {
		const agentId = event.agentId;
		if (typeof agentId !== "string" || agentId === "")
			return socket.close(4400, "agentId required");
		if (socket.data.agentId) return socket.close(4429, "Already registered");
		const owner = ownerOf(agentId);
		if (owner && owner !== socket.data.userId && !socket.data.isAdmin)
			return socket.close(4403, "Agent belongs to another user");
		const previous = tunnels.get(agentId);
		if (previous) previous.close(4409, "Replaced by a newer connection");
		agentOwners.set(agentId, socket.data.userId);
		socket.data.agentId = agentId;
		socket.data.connectedAt = new Date().toISOString();
		tunnels.set(agentId, socket);
		return send(socket, { type: "ready", agentId });
	}
	if (!socket.data.agentId) return socket.close(4401, "Unauthorized");
	if (type === "response") {
		const entry = socket.data.pending.get(event.id);
		if (!entry) return undefined;
		socket.data.pending.delete(event.id);
		clearTimeout(entry.timer);
		entry.resolve({
			status: Number(event.status) || 200,
			headers: event.headers ?? {},
			body: typeof event.body === "string" ? event.body : null,
		});
		return undefined;
	}
	if (type === "error") {
		const entry = socket.data.pending.get(event.id);
		if (!entry) return undefined;
		socket.data.pending.delete(event.id);
		clearTimeout(entry.timer);
		entry.reject(new Error(String(event.message ?? "agent error")));
		return undefined;
	}
	return undefined;
};

export const handleTunnelClose = (socket: Socket) => {
	const id = socket.data.agentId;
	if (id && tunnels.get(id) === socket) tunnels.delete(id);
	failPending(socket.data, "tunnel closed");
};

export const tunnelSocketData = (): TunnelSocketData => ({
	agentId: null,
	userId: currentUser().id,
	isAdmin: currentUser().isAdmin,
	connectedAt: null,
	pending: new Map(),
	message: handleTunnelMessage as TunnelSocketData["message"],
	close: handleTunnelClose as TunnelSocketData["close"],
});

export const upgradeTunnel = (req: Request, server: Pick<Server<unknown>, "upgrade">) => {
	if (server.upgrade(req, { data: tunnelSocketData() })) return undefined;
	return new Response("expected websocket", { status: 426 });
};

export const connectedAgents = () =>
	[...tunnels.entries()].map(([agentId, socket]) => ({
		agentId,
		connectedAt: socket.data.connectedAt,
		pendingRequests: socket.data.pending.size,
	}));

export const requestThroughTunnel = (
	agentId: string,
	request: TunnelRequest,
	timeoutMs = 30000,
) =>
	new Promise<TunnelResponse>((resolve, reject) => {
		const socket = tunnels.get(agentId);
		if (!socket) return reject(new Error(`agent ${agentId} is not connected`));
		const id = crypto.randomUUID();
		const timer = setTimeout(() => {
			socket.data.pending.delete(id);
			reject(new Error("tunnel request timed out"));
		}, timeoutMs);
		socket.data.pending.set(id, { resolve, reject, timer });
		send(socket, {
			type: "request",
			id,
			method: request.method,
			url: request.url,
			headers: request.headers ?? {},
			body: request.body ?? null,
		});
	});

export default {
	name: "on-prem-proxy",
	prefix: "/on-prem-proxy/ws/tunnel",
	handle(_ctx: Ctx) {
		return new Response("expected websocket", { status: 426 });
	},
} satisfies Service;
