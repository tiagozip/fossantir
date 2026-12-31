import { expect, test } from "bun:test";
import { kvGet, pg } from "../db";
import { currentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const operations = [
	["DELETE", "/secure-tunnels/agent/{agentId}"],
	["GET", "/secure-tunnels/agent/{agentId}"],
	["POST", "/secure-tunnels/agent/{agentId}/connect"],
	["GET", "/secure-tunnels/node/{nodeRid}/agents"],
];
const covered = new Set<string>();
const call = async (method: string, path: string, body?: unknown) => {
 const url = new URL(path, "http://localhost");
 const response = await dispatch(new Request(url, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) }), url, url.pathname);
 if (!response) throw new Error(`Unhandled ${method} ${path}`);
	if (response.ok) {
		const operation = operations.find(([verb, template]) => verb === method && new RegExp(`^/magritte-coordinator/api${template.replace(/\{[^}]+\}/g, "[^/]+")}$`).test(path));
		if (operation) covered.add(operation.join(" "));
	}
 return response;
};
const request = (method: string, path: string, body?: unknown) => call(method, `/magritte-coordinator/api${path}`, body);
const tunnel = (path: string, body: unknown) => call("POST", `/ai-fde/api/secure-tunnels${path}`, body);

test("link a registered agent, move its node association and disconnect it", async () => {
 await loadServices();
	const { rid: agentId } = await (await request("POST", "/agents", { name: "worker" })).json();
	const { rid: clusterRid } = await (await tunnel("/v2/cluster", { name: "test" })).json();
	const { rid: first } = await (await tunnel("/v2/node", { clusterRid })).json();
	const { rid: second } = await (await tunnel("/v2/node", { clusterRid })).json();
	const connect = `/secure-tunnels/agent/${agentId}/connect`;
	const get = `/secure-tunnels/agent/${agentId}`;
	const firstList = `/secure-tunnels/node/${first}/agents`;
	const secondList = `/secure-tunnels/node/${second}/agents`;
	const expected = { agentId, clusterRid, nodeRid: first };
	expect((await request("POST", connect, { ...expected, clusterRid: "wrong" })).status).toBe(404);
	expect(await (await request("POST", connect, expected)).json()).toEqual(expected);
 expect(await kvGet(`secure-tunnel-agent:${currentUser().id}`, agentId)).toEqual(expected);
	expect(await (await request("GET", get)).json()).toEqual(expected);
	for (const invalid of [{ nodeRid: first }, { clusterRid, nodeRid: "missing" }]) {
		expect((await request("POST", connect, invalid)).status).toBe("clusterRid" in invalid ? 404 : 400);
		expect(await (await request("GET", get)).json()).toEqual(expected);
		expect(await kvGet(`secure-tunnel-agent:${currentUser().id}`, agentId)).toEqual(expected);
	}
	expect(await (await request("GET", firstList)).json()).toEqual({ agents: [expected] });
	const { rid: otherAgentId } = await (await request("POST", "/agents", { name: "second worker" })).json();
	const otherLink = { ...expected, agentId: otherAgentId };
	expect(await (await request("POST", `/secure-tunnels/agent/${otherAgentId}/connect`, otherLink)).json()).toEqual(otherLink);
	expect((await (await request("GET", firstList)).json()).agents).toEqual(expect.arrayContaining([expected, otherLink]));
	expect((await (await request("GET", firstList)).json()).agents).toHaveLength(2);
	expect((await request("DELETE", `/secure-tunnels/agent/${otherAgentId}`)).status).toBe(204);
	expect(await (await request("GET", firstList)).json()).toEqual({ agents: [expected] });
	await request("DELETE", `/agents/${otherAgentId}`);
	expect((await userContext.run({ ...currentUser(), id: crypto.randomUUID(), isAdmin: false }, () => request("GET", get))).status).toBe(404);
	const moved = { ...expected, nodeRid: second };
	expect(await (await request("POST", connect, moved)).json()).toEqual(moved);
	expect(await pg`select value from kv where namespace = ${`secure-tunnel-agent:${currentUser().id}`} and key = ${agentId}`).toEqual([{ value: moved }]);
	expect(await (await request("GET", firstList)).json()).toEqual({ agents: [] });
	expect(await (await request("GET", secondList)).json()).toEqual({ agents: [moved] });
	expect((await request("DELETE", `/secure-tunnels/agent/${agentId}`)).status).toBe(204);
	const disconnected = await request("GET", get);
 expect(disconnected.status).toBe(404);
 expect((await disconnected.json()).errorName).toBe("SecureTunnelAgent:AgentNotConnected");
 expect(await kvGet(`secure-tunnel-agent:${currentUser().id}`, agentId)).toBeUndefined();
	expect(await pg`select key from kv where namespace = ${`secure-tunnel-agent:${currentUser().id}`} and key = ${agentId}`).toHaveLength(0);
	expect(await (await request("GET", secondList)).json()).toEqual({ agents: [] });
	expect(await (await request("POST", connect, moved)).json()).toEqual(moved);
	expect((await tunnel("/node/delete", { nodeRid: second })).status).toBe(200);
	const stale = await request("GET", get);
	expect(stale.status).toBe(404);
	expect((await stale.json()).errorName).toBe("SecureTunnelAgent:AgentNotConnected");
	expect((await request("GET", secondList)).status).toBe(404);
	expect(await (await request("POST", connect, expected)).json()).toEqual(expected);
	await request("DELETE", `/agents/${agentId}`);
	expect((await request("GET", get)).status).toBe(404);
	expect(await (await request("GET", firstList)).json()).toEqual({ agents: [] });
	await pg`delete from kv where namespace = ${`secure-tunnel-agent:${currentUser().id}`} and key = ${agentId}`;
	await tunnel("/cluster/delete", { clusterRid });
 for (const [method, path] of [
  ["GET", "/secure-tunnels/agent/missing"],
  ["DELETE", "/secure-tunnels/agent/missing"],
  ["POST", "/secure-tunnels/agent/missing/connect"],
  ["GET", "/secure-tunnels/node/missing/agents"],
 ]) {
  const response = await request(method, path, method === "POST" ? {} : undefined);
  expect(response.status).toBe(404);
  expect((await response.json()).errorName).not.toBe("Default:NotFound");
 }
	expect(covered.size).toBe(operations.length);
});
