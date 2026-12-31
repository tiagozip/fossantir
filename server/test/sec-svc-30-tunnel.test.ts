import { expect, test } from "bun:test";
import type { ServerWebSocket } from "bun";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import {
	connectedAgents,
	setTunnelAgentOwnerResolver,
	handleTunnelClose,
	handleTunnelMessage,
	type TunnelSocketData,
	tunnelSocketData,
} from "../services/on-prem-proxy";

const suffix = crypto.randomUUID().slice(0, 8);
const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

const socketFor = (user: CurrentUser) => {
	const sent: Record<string, unknown>[] = [];
	const closed: unknown[] = [];
	const socket = {
		data: userContext.run(user, () => tunnelSocketData()),
		send: (message: string) => sent.push(JSON.parse(message)),
		close: (code: number, reason: string) => closed.push([code, reason]),
	};
	return { socket: socket as unknown as ServerWebSocket<TunnelSocketData>, sent, closed };
};

test("a registered agent only accepts a tunnel from its creator", async () => {
	const creator = as(await createUser({ username: `tun-creator-${suffix}`, isAdmin: false }));
	const stranger = as(await createUser({ username: `tun-stranger-${suffix}`, isAdmin: false }));
	const agentId = `ri.magritte.main.agent.reg-${suffix}`;
	setTunnelAgentOwnerResolver((id) => (id === agentId ? creator.id : undefined));
	const fake = socketFor(stranger);
	handleTunnelMessage(fake.socket, JSON.stringify({ type: "hello", agentId }));
	expect(fake.closed).toEqual([[4403, "Agent belongs to another user"]]);
	expect(connectedAgents().find((a) => a.agentId === agentId)).toBeUndefined();
	const real = socketFor(creator);
	handleTunnelMessage(real.socket, JSON.stringify({ type: "hello", agentId }));
	expect(real.sent).toEqual([{ type: "ready", agentId }]);
	handleTunnelClose(real.socket);
	setTunnelAgentOwnerResolver(() => undefined);
});

test("a signed-in user cannot take over another user's connected agent", async () => {
	const owner = as(await createUser({ username: `tun-owner-${suffix}`, isAdmin: false }));
	const intruder = as(await createUser({ username: `tun-intruder-${suffix}`, isAdmin: false }));
	const agentId = `ri.magritte.main.agent.${suffix}`;
	const real = socketFor(owner);
	handleTunnelMessage(real.socket, JSON.stringify({ type: "hello", agentId }));
	expect(real.sent).toEqual([{ type: "ready", agentId }]);
	const fake = socketFor(intruder);
	handleTunnelMessage(fake.socket, JSON.stringify({ type: "hello", agentId }));
	expect(real.closed).toEqual([]);
	expect(fake.sent).toEqual([]);
	expect(fake.closed).toEqual([[4403, "Agent belongs to another user"]]);
	expect(connectedAgents().find((a) => a.agentId === agentId)).toBeDefined();
	const again = socketFor(owner);
	handleTunnelMessage(again.socket, JSON.stringify({ type: "hello", agentId }));
	expect(real.closed).toEqual([[4409, "Replaced by a newer connection"]]);
	handleTunnelClose(again.socket);
});
