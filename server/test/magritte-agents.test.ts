import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { resources } from "../lib/store";
import { handleTunnelClose, handleTunnelMessage, tunnelSocketData } from "../services/on-prem-proxy";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path.startsWith("/magritte-coordinator/api/") ? path : `/magritte-coordinator/api${path}`}`);
	const res = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: method === "GET" ? undefined : JSON.stringify(data ?? {}),
	}), url, url.pathname);
	if (!res?.ok) throw new Error(`${method} ${path}: ${await res?.text()}`);
	return res.json();
};

test("agent lifecycle, identity, versions and host heartbeat persist", async () => {
	const first = await call("POST", "/magritte-coordinator/api/agent", { name: "edge-one", host: "edge-1", identity: "key-one" });
	const second = await call("POST", "/agent/v2", { name: "edge-two", host: "edge-2" });
	const unknown = new URL("http://localhost/magritte-coordinator/api/agent/v2/unknown");
	const response = await dispatch(new Request(unknown, { method: "POST", body: "{}" }), unknown, unknown.pathname);
	expect(response?.ok ?? false).toBe(false);
	expect(await call("GET", "/agents/rids")).toEqual(expect.arrayContaining([first, second]));
	expect((await call("POST", "/agents/metadata", [first, "unknown"]))[first].name).toBe("edge-one");
	expect(await call("POST", "/agents/identity", { agentIds: [first] })).toEqual({ [first]: "key-one" });
	expect((await call("PUT", `/agent/${first}`, { name: "renamed", host: "new-host" })).host).toBe("new-host");
	expect((await call("PUT", "/agent/public-key", { agentId: first, publicKey: "ssh-ed25519 test" })).publicKey).toBe("ssh-ed25519 test");
	expect((await call("PUT", "/agent/versions", { agentId: first, version: "2.1", pluginVersions: { csv: "3" } })).plugins.csv).toBe("3");
	expect((await call("PUT", `/agent/${first}/migrate`, { parentRid: "folder-a" })).migration.parentRid).toBe("folder-a");
	expect((await call("GET", "/agent/migration/status"))[first].status).toBe("COMPLETED");
	expect(resources.find((item) => item.rid === first)?.parent).toBe("folder-a");
	expect(await call("GET", "/agent/on-prem-proxy/enabled")).toBe(false);
	const heartbeat = await call("POST", "/magritte-coordinator/api/bootvisor/heartbeat", { agentId: first, hostname: "edge-1" });
	expect(heartbeat).toMatchObject({ hostname: "edge-1", lastHeartbeat: expect.any(String) });
	expect(await call("GET", `/bootvisor/host/${first}`)).toEqual(heartbeat);
	const ping = await call("POST", "/magritte-coordinator/api/bootvisor/ping", { agentId: second, hostname: "edge-2" });
	expect(ping).toMatchObject({ agentId: second, hostname: "edge-2", lastHeartbeat: expect.any(String) });
	expect(await call("GET", `/bootvisor/host/${second}`)).toEqual(ping);
	expect((await call("POST", "/bootvisor/ping", { agentRid: first, hostname: "edge-new" })).hostname).toBe("edge-new");
	expect((await call("GET", `/bootvisor/host/${first}`)).hostname).toBe("edge-new");
	expect(Object.keys(await call("POST", "/bootvisor/host/bulk", { agentIds: [first, second, "missing"] }))).toEqual([first, second]);
	expect(await call("GET", "/agent/on-prem-proxy/enabled")).toBe(false);
	expect((await call("GET", "/agent/on-prem-proxy/remote-config/v2")).hosts).toHaveLength(0);
	const socket = { data: tunnelSocketData(), send: () => 0, close: () => {} };
	handleTunnelMessage(socket, JSON.stringify({ type: "hello", agentId: first }));
	expect(await call("GET", "/agent/on-prem-proxy/enabled")).toBe(true);
	expect(await call("GET", "/agent/on-prem-proxy/remote-config/v2")).toMatchObject({ enabled: true, hosts: [{ agentId: first }] });
	const disabled = await call("POST", `/agent/${first}/disable`, { explanation: "Planned maintenance" });
	expect(disabled.disabled).toEqual({ explanation: "Planned maintenance", disabledAt: expect.any(String), disabledByUserId: expect.any(String) });
	const saved = await kvGet<Array<{ rid: string; disabled?: unknown }>>("magritte-coordinator", "agents");
	expect(saved?.find((item) => item.rid === first)?.disabled).toEqual(disabled.disabled);
	expect(await call("GET", "/agent/on-prem-proxy/enabled")).toBe(false);
	expect(await call("GET", "/agent/on-prem-proxy/remote-config/v2")).toEqual({ enabled: false, hosts: [] });
	await call("POST", `/agent/${first}/enable`);
	expect((await call("POST", "/agents/metadata", [first]))[first].disabled).toBeUndefined();
	expect(await call("GET", "/agent/on-prem-proxy/enabled")).toBe(true);
	handleTunnelClose(socket);
	const stored = await kvGet<Array<{ rid: string }>>("magritte-coordinator", "agents");
	expect(stored?.find((item) => item.rid === first)).toMatchObject({
		name: "renamed",
		host: "new-host",
		publicKey: "ssh-ed25519 test",
		version: "2.1",
		plugins: { csv: "3" },
		migration: { status: "COMPLETED", parentRid: "folder-a" },
	});
	expect(stored?.find((item) => item.rid === second)).toMatchObject({ name: "edge-two", host: "edge-2" });
	expect((await kvGet<Record<string, { hostname: string }>>("magritte-coordinator", "bootvisor-hosts"))?.[first]?.hostname).toBe("edge-new");
	expect((await call("POST", `/agent/${first}/disable`, {})).status).toBe("DISABLED");
	expect(await call("GET", "/agents/rids")).not.toContain(first);
	expect((await call("POST", `/agent/${first}/enable`)).status).toBe("HEALTHY");
	expect(await call("GET", "/agents/rids")).toContain(first);
	await call("DELETE", `/agent/${first}`);
	await call("DELETE", `/agent/${second}`);
	expect(await call("GET", `/bootvisor/host/${first}`)).toBeNull();
	expect((await call("POST", "/bootvisor/host/bulk", { agentIds: [first, second] }))).toEqual({});
	expect((await kvGet<Array<{ rid: string }>>("magritte-coordinator", "agents"))?.some((agent) => agent.rid === first || agent.rid === second)).toBe(false);
	expect(resources.some((resource) => resource.rid === first)).toBe(false);
	expect((await call("GET", "/agent/migration/status"))[first]).toBeUndefined();
	expect(await call("GET", "/agent/on-prem-proxy/enabled")).toBe(false);
});
