import { expect, test } from "bun:test";
import { kvGet, kvSet, pg } from "../db";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost/magritte-coordinator/api${path}`);
	const result = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: method === "GET" ? undefined : JSON.stringify(value ?? {}),
	}), url, url.pathname);
	if (!result) throw new Error(`Unhandled ${method} ${path}`);
	return result;
};

test("heartbeats update registered agent health and persisted timestamps", async () => {
	const { agentRid } = await (await call("POST", "/agents", { name: "heartbeat-test" })).json();
	const route = `/agent/${agentRid}/healthstatus`;
	expect((await call("GET", "/agent/other-agent/healthstatus")).status).toBe(404);
	expect((await call("GET", "/agent/other-agent/bannedstatus")).status).toBe(404);
	expect((await (await call("GET", route)).json()).status).toBe("UNHEALTHY");
	const configuration = await call("GET", "/agent/configuration");
	expect(configuration.status).toBe(200);
	expect((await configuration.json()).heartbeatTimeoutMs).toBeGreaterThan(0);
	for (const path of ["/agent/heartbeat", "/agent/heartbeat2"]) {
		const heartbeat = await call("POST", path, { agentId: agentRid });
		expect(heartbeat.status).toBe(200);
		expect((await heartbeat.json()).status).toBe("HEALTHY");
	}
	const healthy = await call("GET", route);
	expect(healthy.status).toBe(200);
	expect((await healthy.json()).lastHeartbeat).toBeTruthy();
	const banned = await call("GET", `/agent/${agentRid}/bannedstatus`);
	expect(banned.status).toBe(200);
	expect(await banned.json()).toEqual({ banned: false, bannedInfo: [] });
	const { agentRid: idleId } = await (await call("POST", "/agents", { name: "idle-test" })).json();
	const known = await call("GET", "/batch/agent/healthstatus");
	expect(known.status).toBe(200);
	expect(await known.json()).toMatchObject({
		[agentRid]: { status: "HEALTHY" },
		[idleId]: { status: "UNHEALTHY", lastHeartbeat: null },
	});
	const empty = await call("POST", "/batch/agent/healthstatus", []);
	expect(empty.status).toBe(200);
	expect(await empty.json()).toEqual({});
	expect((await call("POST", "/batch/agent/healthstatus", [agentRid, 123])).status).toBe(400);
	const selected = await call("POST", "/batch/agent/healthstatus", [agentRid, "absent"]);
	expect(selected.status).toBe(200);
	expect(await selected.json()).toEqual({ [agentRid]: expect.objectContaining({ status: "HEALTHY" }) });
	await call("DELETE", `/agent/${idleId}`);
	const stored = await kvGet<Array<{ rid: string; lastHeartbeat: string }>>("magritte-coordinator", "agents");
	expect(stored?.find(agent => agent.rid === agentRid)?.lastHeartbeat).toBeTruthy();
	const blocked = await (await call("POST", "/agents", { banned: true })).json();
	expect(await (await call("GET", `/agent/${blocked.agentRid}/bannedstatus`)).json()).toEqual({ banned: true, bannedInfo: [{ type: "agentBannedViaRuntimeConfig", agentBannedViaRuntimeConfig: {} }] });
	expect((await call("POST", "/agent/heartbeat", { agentId: blocked.agentRid })).status).toBe(403);
	await call("DELETE", `/agent/${agentRid}`);
	await call("DELETE", `/agent/${blocked.agentRid}`);
});

test("health and configuration use the persisted heartbeat timeout", async () => {
	const saved = await kvGet("magritte-coordinator", "agent-health-config");
	const agentId = await (await call("POST", "/agent", { name: "timeout-test" })).json();
	try {
		await kvSet("magritte-coordinator", "agent-health-config", {
			heartbeatIntervalMs: 17,
			heartbeatTimeoutMs: 120000,
		});
		expect(await (await call("GET", "/agent/configuration")).json()).toEqual({
			heartbeatIntervalMs: 17,
			heartbeatTimeoutMs: 120000,
		});
		expect((await (await call("POST", "/agent/heartbeat2", { agentId })).json()).status).toBe("HEALTHY");
		await kvSet("magritte-coordinator", "agent-health-config", {
			heartbeatIntervalMs: 17,
			heartbeatTimeoutMs: 0,
		});
		const route = `/agent/${agentId}/healthstatus`;
		const status = await (await call("GET", route)).json();
		expect(status.status).toBe("UNHEALTHY");
		expect(status.lastHeartbeat).toBeTruthy();
		expect((await (await call("POST", "/batch/agent/healthstatus", [agentId])).json())[agentId]).toEqual(status);
		await kvSet("magritte-coordinator", "agent-health-config", {
			heartbeatIntervalMs: 17,
			heartbeatTimeoutMs: 120000,
		});
		await call("POST", `/agent/${agentId}/disable`);
		expect(await (await call("GET", route)).json()).toMatchObject({ status: "UNHEALTHY", lastHeartbeat: status.lastHeartbeat });
		await call("POST", `/agent/${agentId}/enable`);
		expect(await (await call("GET", route)).json()).toMatchObject({ status: "HEALTHY", lastHeartbeat: status.lastHeartbeat });
	} finally {
		await call("DELETE", `/agent/${agentId}`);
		if (saved !== undefined) await kvSet("magritte-coordinator", "agent-health-config", saved);
		else await pg`delete from kv where namespace = 'magritte-coordinator' and key = 'agent-health-config'`;
	}
});
