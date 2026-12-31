import { expect, test } from "bun:test";
import type { Ctx } from "../router";
import objectSentinel, { monitors, monitorEvents } from "./object-sentinel";

const call = async (method: string, path: string, body: unknown = {}) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method });
	const ctx: Ctx = { path, url, method, req, body: async () => body };
	const res = await objectSentinel.handle(ctx);
	expect(res).toBeDefined();
	if (!res) throw new Error(`missing response for ${method} ${path}`);
	return res;
};

test("publishing a monitor creates runnable status and event state", async () => {
	monitors.clear();
	monitorEvents.clear();
	const created = await call("POST", "/object-sentinel/api/registry/v0/monitors", {
		name: "inventory threshold",
		logic: { type: "objectSet" },
		metadata: { branchRid: "ri.branch.main" },
		publishOnCreate: true,
	});
	const { locator } = await created.json();
	expect(locator.rid).toStartWith("ri.object-sentinel.main.monitor.");

	const status = await call(
		"GET",
		`/object-sentinel/api/registry/v0/monitors-getMonitorStatus/${locator.rid}`,
	);
	const statusBody = await status.json();
	expect(statusBody.status).toBe("RUNNING");
	expect(statusBody.lastEvent.status).toBe("SUCCESS");
	expect(statusBody.nextExecution.nextExecutionTime).toBeString();

	const next = await call("PUT", "/object-sentinel/api/registry/v0/getNextExecution", {
		monitorRids: [locator.rid],
	});
	const nextBody = await next.json();
	expect(nextBody.nextExecutions).toHaveLength(1);
	expect(monitorEvents.get(locator.rid)).toHaveLength(1);

	const latest = await call("POST", "/object-sentinel/api/registry/v0/monitors/latest-events", {
		monitorRids: [locator.rid],
	});
	const latestBody = await latest.json();
	expect(latestBody.values).toHaveLength(1);
	expect(latestBody.values[0].monitorRid).toBe(locator.rid);
});
