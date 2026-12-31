import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost/magritte-coordinator/api${path}`);
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: method === "GET" ? undefined : JSON.stringify(value ?? {}),
	}), url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("agent telemetry reads registered session and observed metric types", async () => {
	const { agentRid } = await call("POST", "/agents", {});
	const { agentRid: otherAgent } = await call("POST", "/agents", {});
	const containerRid = "ri.telemetry.main.container.test";
	const sessionId = "test-heartbeat-session";
	const detailsPath = `/agent/telemetry/${agentRid}/details`;
	expect(await call("GET", detailsPath)).toEqual({ details: {} });
	await call("POST", "/agent/heartbeat2", { agentId: agentRid, telemetry: { containerRid, sessionId } });
	expect(await call("GET", detailsPath)).toEqual({ details: { containerRid, sessionId } });
	expect(await call("GET", `/agent/telemetry/${otherAgent}/details`)).toEqual({ details: {} });
	const nextSession = "replacement-heartbeat-session";
	await call("POST", "/agent/heartbeat2", { agentId: agentRid, telemetry: { containerRid, sessionId: nextSession } });
	expect(await call("GET", detailsPath)).toEqual({ details: { containerRid, sessionId: nextSession } });
	const stored = await kvGet<Array<{ rid: string; telemetry?: { containerRid: string; sessionId: string } }>>("magritte-coordinator", "agents");
	expect(stored?.find(agent => agent.rid === agentRid)?.telemetry).toEqual({ containerRid, sessionId: nextSession });
	const metric = `agent.queue.${crypto.randomUUID()}`;
	await call("POST", "/agent/heartbeat2", { agentId: agentRid, telemetry: { metrics: [{ metric, tags: { runner: "local" }, update: { type: "gauge", gauge: { update: 3 } } }] } });
	const { metrics } = await call("GET", "/agent/telemetry/metrics-metadata");
	expect(metrics[metric]).toEqual({ kind: "gauge", tagKeys: ["runner"] });
	await call("POST", "/agent/heartbeat2", { agentId: agentRid, telemetry: { metrics: [{ metric, tags: { queue: "ingest" }, update: { type: "gauge", gauge: { update: 4 } } }] } });
	expect((await call("GET", "/agent/telemetry/metrics-metadata")).metrics[metric]).toEqual({ kind: "gauge", tagKeys: ["queue", "runner"] });
	const otherMetric = `agent.worker.${crypto.randomUUID()}`;
	await call("POST", "/agent/heartbeat2", { agentId: otherAgent, telemetry: { metrics: [{ metric: otherMetric, tags: { host: "edge" }, update: { type: "counter", counter: { update: 2 } } }] } });
	const updated = await call("GET", "/agent/telemetry/metrics-metadata");
	expect(updated.metrics[metric]).toEqual({ kind: "gauge", tagKeys: ["queue", "runner"] });
	expect(updated.metrics[otherMetric]).toEqual({ kind: "counter", tagKeys: ["host"] });
	await call("POST", "/agent/heartbeat2", { agentId: otherAgent, telemetry: { metrics: [{ metric, tags: { host: "edge" }, update: { type: "gauge", gauge: { update: 7 } } }] } });
	expect((await call("GET", "/agent/telemetry/metrics-metadata")).metrics[metric]).toEqual({ kind: "gauge", tagKeys: ["host", "queue", "runner"] });
	await call("DELETE", `/agent/${otherAgent}`);
	const afterDelete = await call("GET", "/agent/telemetry/metrics-metadata");
	expect(afterDelete.metrics[otherMetric]).toBeUndefined();
	expect(afterDelete.metrics[metric]).toEqual(updated.metrics[metric]);
	await call("DELETE", `/agent/${agentRid}`);
	const url = new URL(`http://localhost/magritte-coordinator/api${detailsPath}`);
	const missing = await dispatch(new Request(url), url, url.pathname);
	if (!missing) throw new Error("Deleted agent telemetry route was unhandled");
	expect(missing.status).toBe(404);
	expect((await missing.json()).errorName).toBe("Magritte:AgentNotFound");
});
