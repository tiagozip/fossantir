import { expect, test } from "bun:test";
import "./setup";
import { pg } from "../db";
import { dispatch, loadServices } from "../router";
import { monitors } from "../services/object-sentinel";

await loadServices();

const request = (method: string, suffix: string, data?: unknown) => {
	const path = `/foundry-telemetry-service/api${suffix}`;
	const url = new URL(path, "http://localhost");
	return dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, ...(method === "GET" ? {} : { body: JSON.stringify(data ?? {}) }) }), url, path);
};
const call = async (method: string, path: string, data?: unknown) => {
	const response = await request(method, path, data);
	expect(response?.status).toBe(200);
	return response?.json();
};

test("producer state supplies templates for versioned monitors", async () => {
	const template = { monitorTemplateRid: "latency", name: "Latency", logic: { condition: "above" } };
	expect(await call("POST", "/monitor-templates/state/producer-a", { monitorTemplates: [template] })).toEqual({ monitorTemplateRids: ["latency"] });
	expect(await call("GET", "/monitor-templates/latency")).toEqual(template);
	const decorated = { monitorTemplate: template, producerId: "producer-a" };
	expect(await call("GET", "/monitor-templates-decorated/latency")).toEqual(decorated);
	const filter = { monitorTemplateRids: ["absent", "latency"] };
	expect(await call("POST", "/monitor-templates/get", filter)).toEqual({ monitorTemplates: { latency: template } });
	expect(await call("POST", "/monitor-templates-decorated/batch", filter)).toEqual({ monitorTemplates: { latency: decorated } });
	const { monitorRid, version } = await call("POST", "/monitor-templates/create-monitor", { monitorTemplateRid: "latency", parameters: { threshold: 120 } });
	expect(version).toBe(1);
	expect(monitors.get(monitorRid)?.versions[0].logic).toEqual(template.logic);
	const batch = await call("POST", "/monitor-templates/create-monitor/batch", { requests: [{ monitorTemplateRid: "latency", name: "First" }, { monitorTemplateRid: "latency", name: "Second" }] });
	expect(batch.monitors.map((monitor: { monitorRid: string }) => monitors.get(monitor.monitorRid)?.versions[0].name)).toEqual(["First", "Second"]);
	expect(await call("POST", `/monitor-templates/update-monitor/${monitorRid}`, { name: "Latency p99" })).toEqual({ monitorRid, version: 2 });
	const updated = monitors.get(monitorRid)?.versions.at(-1);
	expect(updated?.name).toBe("Latency p99");
	expect(updated?.metadata.parameters).toEqual({ threshold: 120 });
	expect((await pg`select template from telemetry_monitor_templates where rid = 'latency'`)[0].template).toEqual(template);
	expect((await request("POST", "/monitor-templates/state/producer-b", { monitorTemplates: [template] }))?.status).toBe(409);
	expect(await call("GET", "/monitor-templates/latency")).toEqual(template);
	const replacement = { ...template, name: "Latency revised", logic: { condition: "below" } };
	await call("POST", "/monitor-templates/state/producer-a", { monitorTemplates: [replacement] });
	expect(await call("GET", "/monitor-templates/latency")).toEqual(replacement);
	expect(await call("POST", "/monitor-templates/get", filter)).toEqual({ monitorTemplates: { latency: replacement } });
	expect(monitors.get(monitorRid)?.versions.at(-1)?.logic).toEqual(template.logic);
	await call("POST", "/monitor-templates/state/producer-a", { monitorTemplates: [] });
	expect((await request("GET", "/monitor-templates/latency"))?.status).toBe(404);
	expect(await call("POST", "/monitor-templates-decorated/batch", filter)).toEqual({ monitorTemplates: {} });
	expect((await request("POST", "/monitor-templates/create-monitor", { monitorTemplateRid: "latency" }))?.status).toBe(404);
});
