import { expect, test } from "bun:test";
import type { ServerWebSocket } from "bun";
import { userContext } from "../lib/current-user";
import {
	handleMonocleGraphqlMessage,
	monocleGraphqlSocketData,
} from "../services/monocle-ws";

const fakeSocket = () => {
	const sent: unknown[] = [];
	const closed: unknown[] = [];
	const socket = {
		data: { initialized: false, user: { id: "78cdaabc-5f0d-49d8-a4c1-5251f635f027", username: "admin", displayName: "Admin", email: "", isAdmin: true } },
		send: (message: string) => sent.push(JSON.parse(message)),
		close: (code: number, reason: string) => closed.push([code, reason]),
	};
	return {
		socket: socket as unknown as ServerWebSocket<{ initialized: boolean }>,
		sent,
		closed,
	};
};

test("connection_init is acknowledged once and a second init closes the socket", () => {
	const { socket, sent, closed } = fakeSocket();
	handleMonocleGraphqlMessage(
		socket,
		JSON.stringify({ type: "connection_init" }),
	);
	expect(sent).toEqual([{ type: "connection_ack" }]);
	handleMonocleGraphqlMessage(
		socket,
		JSON.stringify({ type: "connection_init" }),
	);
	expect(sent).toHaveLength(1);
	expect(closed).toEqual([[4429, "Too many initialisation requests"]]);
});

test("subscribe after init answers with a complete message for the same id", () => {
	const { socket, sent } = fakeSocket();
	handleMonocleGraphqlMessage(
		socket,
		JSON.stringify({ type: "connection_init" }),
	);
	handleMonocleGraphqlMessage(
		socket,
		JSON.stringify({
			id: "lineage-1",
			type: "subscribe",
			payload: { query: "subscription { ping }" },
		}),
	);
	expect(sent).toEqual([
		{ type: "connection_ack" },
		{ id: "lineage-1", type: "complete" },
	]);
});

test("subscribe before init closes the socket as unauthorized", () => {
	const { socket, sent, closed } = fakeSocket();
	handleMonocleGraphqlMessage(
		socket,
		JSON.stringify({ id: "a", type: "subscribe", payload: {} }),
	);
	expect(sent).toEqual([]);
	expect(closed).toEqual([[4401, "Unauthorized"]]);
});

test("ping is answered with pong and echoes the payload", () => {
	const { socket, sent } = fakeSocket();
	handleMonocleGraphqlMessage(
		socket,
		JSON.stringify({ type: "ping", payload: { n: 1 } }),
	);
	expect(sent).toEqual([{ type: "pong", payload: { n: 1 } }]);
});

test("malformed frames close the socket with 4400", () => {
	const { socket, closed } = fakeSocket();
	handleMonocleGraphqlMessage(socket, "not json");
	handleMonocleGraphqlMessage(socket, "null");
	expect(closed).toEqual([
		[4400, "Invalid message"],
		[4400, "Invalid message"],
	]);
});

test("socket data carries the message handler used by the websocket route", () => {
	const user = { id: "78cdaabc-5f0d-49d8-a4c1-5251f635f027", username: "admin", displayName: "Admin", email: "", isAdmin: true };
	const data = monocleGraphqlSocketData(user);
	expect(data.user).toBe(user);
	expect(data.initialized).toBe(false);
	const { socket, sent } = fakeSocket();
	data.message(socket, JSON.stringify({ type: "connection_init" }));
	expect(sent).toEqual([{ type: "connection_ack" }]);
});

test("socket data carries a message handler bound to the signed-in user", async () => {
	const user = { id: "signed-in-user", username: "alice", displayName: "Alice", email: "", isAdmin: false };
	const data = userContext.run(user, () => monocleGraphqlSocketData());
	expect(data.initialized).toBe(false);
	expect(data.user).toBe(user);
	const { socket, sent } = fakeSocket();
	await data.message(socket, JSON.stringify({ type: "connection_init" }));
	expect(sent).toEqual([{ type: "connection_ack" }]);
	await data.message(socket, JSON.stringify({ id: "me", query: "query { me { id } }" }));
	expect(sent[1]).toMatchObject({ id: "me", data: { me: { id: user.id } } });
});

test("the plain-text keepalive ping is ignored", () => {
	const { socket, sent, closed } = fakeSocket();
	handleMonocleGraphqlMessage(socket, "ping");
	handleMonocleGraphqlMessage(socket, Buffer.from("ping"));
	expect(sent).toEqual([]);
	expect(closed).toEqual([]);
});

test("a bare query message is answered with data under the same id", async () => {
	const { socket, sent, closed } = fakeSocket();
	await handleMonocleGraphqlMessage(
		socket,
		JSON.stringify({ id: 7, query: "query { __typename }", variables: {} }),
	);
	expect(closed).toEqual([]);
	expect(sent).toHaveLength(1);
	expect(sent[0]).toMatchObject({ id: 7, data: { __typename: "Query" } });
});

test("monocle schema and transaction queries are answered on the socket alongside gateway queries", async () => {
	const { socket, sent, closed } = fakeSocket();
	await handleMonocleGraphqlMessage(
		socket,
		JSON.stringify({
			id: "monocle.property.latest-transaction1",
			query:
				"query q($datasets: [RidAndBranch]!, $subscribe: Boolean!) { ret: transactions(ridAndBranches: $datasets, subscribe: $subscribe) { rid, branch, transaction } }",
			variables: {
				datasets: [
					{ rid: "ri.foundry.main.dataset.flights", branch: "master" },
					{ rid: "ri.foundry.main.dataset.nope", branch: "master" },
				],
				subscribe: true,
			},
		}),
	);
	await handleMonocleGraphqlMessage(
		socket,
		JSON.stringify({
			id: "monocle.property.schema2",
			query:
				"query q($datasets: [RidAndBranch]!) { ret: schemasUnsubscribe(ridAndBranches: $datasets) }",
			variables: { datasets: [] },
		}),
	);
	expect(closed).toEqual([]);
	const [latest, unsubscribe] = sent as Array<{
		id: string;
		data?: { ret: unknown };
	}>;
	expect(latest.id).toBe("monocle.property.latest-transaction1");
	const rows = latest.data?.ret as Array<{
		rid: string;
		transaction: { rid: string; closeTime: string } | null;
	}>;
	expect(rows[0].transaction?.rid).toBe(
		"ri.foundry-catalog.main.transaction.flights-1",
	);
	expect(rows[0].transaction?.closeTime).toBeTruthy();
	expect(rows[1].transaction).toBeNull();
	expect(unsubscribe).toEqual({
		id: "monocle.property.schema2",
		data: { ret: true },
	});
});
