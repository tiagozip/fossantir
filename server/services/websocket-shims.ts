import type { ServerWebSocket } from "bun";

const parse = (raw: string | Buffer) => {
	try {
		return JSON.parse(String(raw));
	} catch {
		return undefined;
	}
};

const send = (
	socket: Pick<ServerWebSocket<unknown>, "send">,
	message: Record<string, unknown>,
) => socket.send(JSON.stringify(message));

export const websocketShimData = () => ({
	message(socket: ServerWebSocket<unknown>, raw: string | Buffer) {
		if (String(raw) === "ping") {
			socket.send("pong");
			return;
		}
		const event = parse(raw);
		if (event?.type === "ping") {
			send(socket, { type: "pong", payload: event.payload });
			return;
		}
		if (event?.type === "connection_init") {
			send(socket, { type: "connection_ack" });
			return;
		}
		if (event?.type === "connection_terminate") socket.close();
	},
});
