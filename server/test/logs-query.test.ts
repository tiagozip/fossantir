import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(async () => {
	await loadServices();
});

const call = async (method: string, path: string, value: unknown = {}) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(value) });
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

test("container session reads, filters and exports ingested logs", async () => {
	const containerRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const sessionId = crypto.randomUUID();
	const time = Math.floor(Date.now() / 1000) * 1000;
	const entry = (message: string, offset: number, sid = sessionId) => ({ containerRid, sessionId: sid, payload: { type: "serviceLogV1", serviceLogV1: { message, time: new Date(time + offset).toISOString() } } });
	const first = entry("first", 1000);
	const second = { ...entry("second", 2000), payload: { type: "serviceLogV1", serviceLogV1: { message: "second", time: new Date(time + 2000).toISOString(), tags: { executorId: "worker-2" } } } }; 
	const path = `/foundry-telemetry-service/api/containers/${containerRid}/sessions/${sessionId}/logs`;
 const paths: Record<string, string> = {
  "/read": `/foundry-telemetry-service/api/containers/${containerRid}/sessions/${sessionId}/logs/read`,
  "/read/v3": `/foundry-telemetry-service/api/containers/${containerRid}/sessions/${sessionId}/logs/read/v3`,
  "/read/v4": `/foundry-telemetry-service/api/containers/${containerRid}/sessions/${sessionId}/logs/read/v4`,
  "/read/metadata": `/foundry-telemetry-service/api/containers/${containerRid}/sessions/${sessionId}/logs/read/metadata`,
  "/throttle-status": `/foundry-telemetry-service/api/containers/${containerRid}/sessions/${sessionId}/logs/throttle-status`,
  "/download/v2": `/foundry-telemetry-service/api/containers/${containerRid}/sessions/${sessionId}/logs/download/v2`,
  "/download": `/foundry-telemetry-service/api/containers/${containerRid}/sessions/${sessionId}/logs/download`,
  "/blobs/ids": `/foundry-telemetry-service/api/containers/${containerRid}/sessions/${sessionId}/logs/blobs/ids`,
 };
 const view = (method: string, suffix = "", value: unknown = {}) => {
  const [action, query] = suffix.split("?");
  return call(method, `${paths[action] ?? `${path}${action}`}${query ? `?${query}` : ""}`, value);
 };
	const initial = await (await view("GET", "/throttle-status")).json();
	expect((await call("POST", "/log-receiver/api/logs", { logs: [first, second, entry("other session", 1000, "other")] })).status).toBe(204);
	expect((await (await call("GET", `/foundry-telemetry-service/api/containers/${containerRid}/sessions/other/logs`)).json()).logEntries).toEqual([entry("other session", 1000, "other")]);
	const legacy = await (await view("GET", `?fromInclusive=${(time + 1500) * 1000}`)).json();
	expect(legacy.logEntries).toEqual([second]);
	const v2 = await (await view("POST", "/read", { chronological: true, pageSizeLimit: 1 })).json();
	expect(v2.logEntries).toEqual([first]);
	expect(v2.nextPageToken).toBe("1");
	const filter = { type: "containsInFieldLogFilter", containsInFieldLogFilter: { field: "message", snippet: "cond" } };
	const v3 = await (await view("POST", "/read/v3", { filter })).json();
	expect(v3.logEntries).toEqual([second]);
	const v4 = await (await view("POST", "/read/v4", { chronological: true, pageSizeLimit: 1, pageToken: v2.nextPageToken })).json();
	expect(v4.logEntries).toEqual([second]);
	const nestedFilter = { type: "exactMatchOnFieldLogFilter", exactMatchOnFieldLogFilter: { field: "tags.executorId", value: "worker-2" } };
	expect((await (await view("POST", "/read/v3", { filter: nestedFilter })).json()).logEntries).toEqual([second]);
	const meta = await (await view("GET", "/read/metadata")).json();
	expect(meta).toEqual({ logCount: 2, minLogTime: (time + 1000) * 1000, maxLogTime: (time + 2000) * 1000 });
	const throttle = await (await view("GET", "/throttle-status")).json();
	expect(throttle.logCount).toBe(initial.logCount + 2);
	expect(throttle.hasDroppedLogs).toBe(false);
	const download = await view("GET", "/download?format=TEXT&chronological=true");
	expect(download.headers.get("content-type")).toBe("application/octet-stream");
	expect(await download.text()).toBe("first\nsecond");
	expect(await (await view("POST", "/download/v2", { filter, format: "TEXT" })).text()).toBe("second");
	const { blobIds } = await (await view("POST", "/blobs/ids", { filter })).json();
	expect(blobIds).toHaveLength(1);
	expect(await (await call("POST", `/foundry-telemetry-service/api/containers/${containerRid}/sessions/${sessionId}/logs/blobs/${blobIds[0]}/download`, { format: "TEXT" })).text()).toBe("second");
	expect((await view("POST", "/blobs/unknown/download", {})).status).toBe(404);
 expect((await view("POST", "/read/v4", {pageToken: "-1"})).status).toBe(400);
 expect((await view("POST", "/read/v4", {pageSizeLimit: 1001})).status).toBe(400);
 const bounded = await (await view("POST", "/read/v4", {fromInclusive: (time + 1000) * 1000, toExclusive: (time + 2000) * 1000})).json();
 expect(bounded.logEntries).toEqual([first]);
 const empty = await (await view("POST", "/read/v3", {filter: {type: "notLogFilter", notLogFilter: {filter: {type: "orLogFilter", orLogFilter: {filters: [filter, {type: "exactMatchOnFieldLogFilter", exactMatchOnFieldLogFilter: {field: "message", value: "first"}}]}}}}})).json();
 expect(empty.logEntries).toEqual([]);
});
