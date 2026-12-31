import type { ServerWebSocket } from "bun";
import { type CurrentUser, currentUser, userContext } from "../lib/current-user";
import { monocleQuery } from "../lib/monocle-query";
import { resolveQuery } from "./graphql-gateway";

type GraphqlSocketData = { initialized: boolean; user?: CurrentUser };
type Socket = Pick<
	ServerWebSocket<GraphqlSocketData>,
	"data" | "send" | "close"
>;

const parse = (raw: string | Buffer) => {
	try {
		return JSON.parse(String(raw));
	} catch {
		return undefined;
	}
};

const send = (socket: Socket, message: Record<string, unknown>) =>
	socket.send(JSON.stringify(message));

export const handleMonocleGraphqlMessage = async (
	socket: Socket,
	raw: string | Buffer,
	user: CurrentUser = socket.data.user ?? currentUser(),
) => userContext.run(user, async () => {
	if (String(raw) === "ping") return undefined;
	const event = parse(raw);
	if (typeof event?.query === "string" && event.id !== undefined) {
		const monocleResult = await monocleQuery(event);
		if (monocleResult) return send(socket, { id: event.id, ...monocleResult });
		return send(socket, {
			id: event.id,
			data: resolveQuery(event.query, event.variables),
		});
	}
	const type = event?.type;
	if (typeof type !== "string") return socket.close(4400, "Invalid message");
	if (type === "connection_init") {
		if (socket.data.initialized)
			return socket.close(4429, "Too many initialisation requests");
		socket.data.initialized = true;
		return send(socket, { type: "connection_ack" });
	}
	if (type === "ping")
		return send(socket, { type: "pong", payload: event.payload });
	if (!socket.data.initialized) return socket.close(4401, "Unauthorized");
	if (type === "subscribe")
		return send(socket, { id: event.id, type: "complete" });
	return undefined;
});

export const monocleGraphqlSocketData = (user: CurrentUser = currentUser()) => ({
	user,
	initialized: false,
	message: (socket: Socket, raw: string | Buffer) =>
		handleMonocleGraphqlMessage(socket, raw, user),
});
