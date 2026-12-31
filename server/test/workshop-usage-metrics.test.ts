import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(() => loadServices());

const post = async (path: string, body: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
	const response = await dispatch(req, url, path);
	if (!response) throw new Error(`Unhandled ${path}`);
	return response;
};

test("workshop usage counts matching actions and layouts from received logs", async () => {
	const moduleRid = `ri.workshop.main.module.${crypto.randomUUID()}`;
	const time = "2026-11-10T10:10:00Z";
	const input = { startDate: "2026-11-10", endDate: "2026-11-11", actionRids: ["a"] };
	expect((await post("/log-receiver/api/logs", { logs: [
		{ time, values: { moduleRid, actionRid: "a", success: true, pageId: "overview" } },
		{ time, values: { moduleRid, actionRid: "a", success: true, pageId: "overview", overlayId: "help" } },
		{ time, values: { moduleRid: "another-module", actionRid: "a", success: true, pageId: "ignored" } },
		{ time, values: { moduleRid, actionRid: "b", success: true, tabId: "details" } },
		{ time, values: { moduleRid, actionRid: "a", success: false } },
		{ time: "2026-11-09T12:00:00Z", values: { moduleRid, pageId: "outside" } },
	] })).status).toBe(204);
	const stored = await kvGet<{ entries: Array<[string, { value: { values: { moduleRid: string } } }]> }>("log-receiver", "logs");
	expect(stored?.entries.some(([, entry]) => entry.value.values.moduleRid === moduleRid)).toBe(true);
	const point = { startTimeInclusive: "2026-11-10T00:00:00.000Z", count: 1 };
	const doubled = { ...point, count: 2 };
	const actions = await post(`/carbon-server/api/workshop-usage-metrics/actions/${moduleRid}`, input);
	expect(actions.status).toBe(200);
	expect(await actions.json()).toEqual({ actionUsageMetrics: { a: { successes: [doubled] } } });
	const layouts = await post(`/carbon-server/api/workshop-usage-metrics/layouts/${moduleRid}`, input);
	expect(layouts.status).toBe(200);
	expect(await layouts.json()).toEqual({ pageUsageMetrics: { overview: { views: [doubled] } }, tabUsageMetrics: { details: { views: [point] } }, overlayUsageMetrics: { help: { views: [point] } } });
	const filtered = await post(`/carbon-server/api/workshop-usage-metrics/actions/${moduleRid}`, { ...input, actionRids: ["b"] });
	expect(await filtered.json()).toEqual({ actionUsageMetrics: { b: { successes: [point] } } });
	const outside = await post(`/carbon-server/api/workshop-usage-metrics/layouts/${moduleRid}`, { startDate: "2026-11-12", endDate: "2026-11-13" });
	expect(await outside.json()).toEqual({ pageUsageMetrics: {}, tabUsageMetrics: {}, overlayUsageMetrics: {} });
	expect((await post(`/carbon-server/api/workshop-usage-metrics/actions/${moduleRid}`, { startDate: "invalid" })).status).toBe(400);
});

test("usage reads incorporate new events in chronological UTC buckets", async () => {
	const moduleRid = `ri.workshop.main.module.${crypto.randomUUID()}`;
	const actionsPath = `/carbon-server/api/workshop-usage-metrics/actions/${moduleRid}`;
	const layoutsPath = `/carbon-server/api/workshop-usage-metrics/layouts/${moduleRid}`;
	const range = { startDate: "2026-11-10", endDate: "2026-11-12" };
	expect(await (await post(actionsPath, range)).json()).toEqual({ actionUsageMetrics: {} });
	for (const time of ["2026-11-11T12:00:00Z", "2026-11-10T23:00:00Z", "2026-11-11T01:00:00Z"]) {
		expect((await post("/log-receiver/api/logs", { logs: [{ payload: { time, values: { moduleRid, actionRid: "action", success: true, pageId: "page" } } }] })).status).toBe(204);
	}
	const points = [
		{ startTimeInclusive: "2026-11-10T00:00:00.000Z", count: 1 },
		{ startTimeInclusive: "2026-11-11T00:00:00.000Z", count: 2 },
	];
	expect(await (await post(actionsPath, range)).json()).toEqual({ actionUsageMetrics: { action: { successes: points } } });
	expect(await (await post(layoutsPath, range)).json()).toEqual({ pageUsageMetrics: { page: { views: points } }, overlayUsageMetrics: {}, tabUsageMetrics: {} });
	expect(await (await post(actionsPath, { ...range, actionRids: [] })).json()).toEqual({ actionUsageMetrics: {} });
	expect((await post(layoutsPath, { startDate: "2026-11-12", endDate: "2026-11-10" })).status).toBe(400);
});
