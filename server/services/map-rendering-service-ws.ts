import type { ServerWebSocket } from "bun";
import {
	conjureError,
	endpointNotFound,
	failedPrecondition,
} from "../lib/conjure";
import { type Ctx, json, type Service } from "../router";

const prefix = "/map-rendering-service/ws";

const parse = (raw: string | Buffer) => {
	try {
		return JSON.parse(String(raw));
	} catch {
		return undefined;
	}
};

export const mapRenderingSocketData = () => ({
	message(socket: ServerWebSocket<unknown>, raw: string | Buffer) {
		if (String(raw) === "ping") {
			socket.send("pong");
			return;
		}
		const event = parse(raw);
		if (event?.type === "ping") {
			socket.send(JSON.stringify({ type: "pong", payload: event.payload }));
			return;
		}
		if (event?.type === "connection_init") {
			socket.send(JSON.stringify({ type: "connection_ack" }));
			return;
		}
		if (event?.type === "subscribe" && event.id !== undefined) {
			socket.send(JSON.stringify({ id: event.id, type: "complete" }));
			return;
		}
		if (event?.type === "connection_terminate") socket.close();
	},
});

export default {
	name: "map-rendering-service-ws",
	prefix,
	handle({ path, method, req }: Ctx) {
		if (path !== prefix && path !== `${prefix}/`) {
			return endpointNotFound("MapRenderingService", method, path);
		}
		if (method !== "GET") {
			return new Response(null, { status: 405, headers: { allow: "GET" } });
		}
		if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") {
			return json(
				conjureError(
					"INVALID_ARGUMENT",
					"MapRenderingService:WebSocketUpgradeRequired",
					{ path },
				),
				{ status: 426, headers: { upgrade: "websocket" } },
			);
		}
		return failedPrecondition(
			"MapRenderingService:WebSocketTransportUnavailable",
			{ path },
		);
	},
} satisfies Service;
