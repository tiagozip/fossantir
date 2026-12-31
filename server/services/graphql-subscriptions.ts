import type { ServerWebSocket } from "bun";
import { type CurrentUser, currentUser, userContext } from "../lib/current-user";
import { operationTopLevelFlat } from "../lib/gql-synth";
import { resolveQuery } from "./graphql-gateway";

type Socket = Pick<ServerWebSocket<unknown>, "send" | "close">;

const parse = (raw: string | Buffer) => {
	try {
		return JSON.parse(String(raw));
	} catch {
		return undefined;
	}
};

const send = (socket: Socket, message: Record<string, unknown>) =>
	socket.send(JSON.stringify(message));

const served: Record<string, string> = {
	ReadWriteAppDeploymentStatusSubscription: "containerDeploymentStatusUpdated",
	NotificationSubscription: "userNotifications",
};

const onlySelects = (query: string, field: string) => {
	const names = operationTopLevelFlat("", query).map((selection) => selection.name);
	return names.length > 0 && names.every((name) => name === field);
};

export const handleGraphqlSubscriptionMessage = (
	socket: Socket,
	raw: string | Buffer,
) => {
	const event = parse(raw);
	if (typeof event?.query !== "string")
		return socket.close(4400, "Invalid subscription");
	const field = served[String(event.operationName)];
	if (!field) return undefined;
	if (!onlySelects(event.query, field))
		return socket.close(4400, "Invalid subscription");
	send(socket, { type: "subscribed" });
	if (event.operationName === "NotificationSubscription") {
		activeNotificationSockets.add(socket);
	} else {
		send(socket, { data: resolveQuery(event.query, event.variables) });
	}
	return undefined;
};

export const activeNotificationSockets = new Set<Socket>();
export const notificationSocketUsers = new WeakMap<Socket, string>();

export const graphqlSubscriptionSocketData = () => {
	const user: CurrentUser = currentUser();
	return {
		message: (socket: Socket, raw: string | Buffer) => {
			notificationSocketUsers.set(socket, user.id);
			return userContext.run(user, () =>
				handleGraphqlSubscriptionMessage(socket, raw),
			);
		},
		close: (socket: Socket) => activeNotificationSockets.delete(socket),
	};
};
