import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { resetLogs } from "../services/log-receiver";
import { conjureRequest } from "./helpers/conjure-request";

const base = "/foundry-telemetry-service/api";
const call = (path: string, body: unknown = {}) => conjureRequest("POST", `${base}${path}`, body);
const owner = "ri.compass.main.folder.home";
const time = new Date(Date.now() - 1000).toISOString();
const ingest = async (logs: unknown[]) => {
	const response = await conjureRequest("POST", "/log-receiver/api/logs", { logs });
	expect(response.status).toBe(204);
};
beforeAll(async () => {
	await resetLogs();
	await ingest([
		{ logType: "service", traceId: "run-one", traceOwningRid: owner, owningRid: owner, service: "engine", logLevel: "ERROR", content: "alpha failed", spanId: "span-one", time },
		{ logType: "service", traceId: "run-two", traceOwningRid: owner, owningRid: owner, service: "engine", logLevel: "INFO", content: "beta succeeded", spanId: "span-two", time },
		{ logType: "trace", traceId: "run-one", traceOwningRid: owner, spanId: "span-one", service: "engine", durationMilliseconds: 25, time },
		{ logType: "request", traceId: "run-one", producingRid: owner, status: "SUCCESS", durationMilliseconds: 25, createdByRequester: true, requestBody: { secret: "hidden" }, responseBody: "private", unsafe: "secret", time },
		{ logType: "service", traceId: "run-one", content: "expired", time: new Date(Date.now() - 31 * 86400000).toISOString() },
	]);
	expect((await kvGet<{entries: unknown[]}>("log-receiver", "logs"))?.entries).toHaveLength(5);
});

const servicePaths = [
	"/execution-history-query/logs/service",
	"/execution-history-query/logs/service/v2",
	"/execution-history-query/logs/service/v3",
	"/execution-history-query/logs/service/v4",
	"/execution-history-query/logs/service/for-owning-rid",
	"/execution-history-query/logs/service/for-owning-rid/v2",
];
const tracePaths = [
	"/execution-history-query/logs/trace",
	"/execution-history-query/logs/trace/v2",
	"/execution-history-query/logs/trace/v3",
	"/execution-history-query/logs/trace/overviews/v3",
];
const requestPaths = [
	"/execution-history-query/logs/safe-request",
	"/execution-history-query/logs/safe-request/v2",
	"/execution-history-query/logs/unsafe-request",
	"/execution-history-query/logs/unsafe-request/v2",
];
const readLogs = async (response: Response) => {
	expect(response.status).toBe(200);
	if (response.headers.get("content-type")?.includes("json")) return (await response.json()).logs;
	const [header, ...logs] = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
	expect(header.noLogsReasons).toEqual([]);
	return logs;
};
for (const path of servicePaths) test(`filters stored service logs ${path}`, async () => {
	const logs = await readLogs(await call(path, { traceOwningRid: owner, traceId: "run-one", filter: { type: "level", level: { logLevel: "ERROR" } } }));
	expect(logs).toHaveLength(1);
	expect(logs[0].content).toBe("alpha failed");
	expect(await readLogs(await call(path, { traceId: "missing" }))).toEqual([]);
});
for (const path of tracePaths) test(`reads persisted trace spans ${path}`, async () => {
	const logs = await readLogs(await call(path, { traceOwningRid: owner, traceId: "run-one", spanIds: ["span-one"] }));
	expect(logs).toHaveLength(1);
	expect(logs[0].durationMilliseconds).toBe(25);
	expect(await readLogs(await call(path, { traceOwningRid: owner, spanIds: ["missing"] }))).toEqual([]);
});
for (const path of requestPaths) test(`reads request history ${path}`, async () => {
	const logs = await readLogs(await call(path, { producingRid: owner, filter: { type: "status", status: { status: "SUCCESS" } } }));
	expect(logs).toHaveLength(1);
	expect(logs[0].traceId).toBe("run-one");
	expect(await readLogs(await call(path, { producingRid: owner, filter: { type: "status", status: { status: "FAILURE" } } }))).toEqual([]);
	if (path.includes("/unsafe-request")) expect(logs[0].requestBody.secret).toBe("hidden");
	else expect(logs[0].requestBody).toBeUndefined();
});

test("pages, isolates users, and rejects unsupported filters", async () => {
	const path = servicePaths[0];
	const first = await (await call(path, { traceOwningRid: owner, pageSizeLimit: 1 })).json();
	expect(first.nextPageToken).toBe("1");
	const next = await (await call(path, { traceOwningRid: owner, pageSizeLimit: 1, pageToken: first.nextPageToken })).json();
	expect(next.logs[0].traceId).toBe("run-two");
	expect(next.nextPageToken).toBeNull();
	expect((await call(path, { filter: { type: "nonsense" } })).status).toBe(400);
	for (const body of [
		{ fromInclusive: "not-a-time" },
		{ toExclusive: "not-a-time" },
		{ fromInclusive: time, toExclusive: new Date(Date.parse(time) - 1).toISOString() },
	]) {
		expect((await call(path, body)).status).toBe(400);
		expect((await call("/execution-history-query/logs/service/global-search/submit", body)).status).toBe(400);
	}
	expect(await readLogs(await call(path, { owningRid: "missing" }))).toEqual([]);
	expect(await readLogs(await call(path, { fromInclusive: new Date(Date.parse(time) + 1).toISOString() }))).toEqual([]);
	expect(await readLogs(await call(path, { toExclusive: time }))).toEqual([]);
	const filtered = await readLogs(await call(path, { owningRid: owner, filter: { type: "and", and: { filters: [
		{ type: "service", service: { service: "engine" } },
		{ type: "not", not: { filter: { type: "level", level: { logLevel: "INFO" } } } },
	] } } }));
	expect(filtered.map((log: { content: string }) => log.content)).toEqual(["alpha failed"]);
	await userContext.run({ ...fallbackUser, id: "other", isAdmin: false }, async () => expect(await readLogs(await call(path, {}))).toEqual([]));
});

test("retention reads actual stored log and metric bounds; metric expressions evaluate", async () => {
	const request = await (await call("/execution-history-query/logs/retention/request/load", { producingRid: owner })).json();
	expect(request.requestLogRetentionMetadata.minLogTime).toBe(time);
	expect(request.requestLogRetentionMetadata.maxLogTime).toBe(time);
	const execution = await (await call("/execution-history-query/logs/retention/execution/load", { traceOwningRid: owner })).json();
	expect(execution.serviceLogRetentionMetadata.minLogTime).toBe(time);
	expect(execution.traceLogRetentionMetadata.maxLogTime).toBe(time);
	expect((await call(`/remote-metric-registry/owningRid/${owner}/metrics/write`, { metrics: [{ metric: "history.gauge", update: { type: "gauge", gauge: { update: 37 } } }] })).status).toBe(204);
	const metric = await (await call("/execution-history-query/logs/retention/metric/load", { producingRid: owner })).json();
	expect(Date.parse(metric.metricLogRetentionMetadata.minLogTime)).toBeGreaterThan(Date.parse(time));
	const expression = await (await call("/execution-history-query/logs/metrics/expression", { producingRid: owner, queryExpression: { type: "series", series: { metricName: "history.gauge" } } })).json();
	expect(expression.results[0].values[0].value).toBe(37);
});

type StoredSearches = { entries: [string, { status: string; logs: unknown[] }][] };

test("persists global and scoped searches, reads results and cancels", async () => {
	expect(await (await call("/execution-history-query/logs/service/global-search/can-search", {})).json()).toBe(true);
	await userContext.run({ ...fallbackUser, id: "other", isAdmin: false }, async () => expect(await (await call("/execution-history-query/logs/service/global-search/can-search", {})).json()).toBe(false));
	const { queryId } = await (await call("/execution-history-query/logs/service/global-search/submit", { query: "alpha" })).json();
	expect(queryId).toBeString();
	const saved = await kvGet<StoredSearches>("execution-history-query", "searches");
	expect(saved?.entries.find(([id]) => id === queryId)?.[1].logs).toHaveLength(1);
	expect(await (await call("/execution-history-query/logs/service/global-search/status", { queryId })).json()).toEqual({ status: "SUCCEEDED", resultCount: 1 });
	const result = await (await call("/execution-history-query/logs/service/global-search/read", { queryId })).json();
	expect(result.logs[0].content).toBe("alpha failed");
	await ingest([{ logType: "service", traceId: "later", content: "alpha later", time }]);
	const snapshot = await (await call("/execution-history-query/logs/service/global-search/read", { queryId })).json();
	expect(snapshot.logs.map((log: { content: string }) => log.content)).toEqual(["alpha failed"]);
	expect((await call("/execution-history-query/logs/service/global-search/cancel", { queryId })).status).toBe(204);
	expect((await (await call("/execution-history-query/logs/service/global-search/status", { queryId })).json()).status).toBe("CANCELED");
	expect((await (await call("/execution-history-query/logs/service/global-search/read", { queryId })).json()).logs).toEqual([]);
	const scoped = await (await call("/execution-history-query/logs/service/scoped-search/submit", { traceOwningRid: owner, traceId: "run-two" })).json();
	const scopedRead = await (await call("/execution-history-query/logs/service/global-search/read", { queryId: scoped.queryId })).json();
	expect(scopedRead.logs).toHaveLength(1);
	expect(scopedRead.logs[0].content).toBe("beta succeeded");
	await userContext.run({ ...fallbackUser, id: "other", isAdmin: false }, async () => {
		for (const action of ["read", "status", "cancel"])
			expect((await call(`/execution-history-query/logs/service/global-search/${action}`, { queryId: scoped.queryId })).status).toBe(404);
	});
	const persisted = await kvGet<StoredSearches>("execution-history-query", "searches");
	expect(persisted?.entries.find(([id]) => id === queryId)?.[1]).toMatchObject({status: "CANCELED", logs: []});
	expect((await call("/execution-history-query/logs/service/global-search/status", { queryId: "missing" })).status).toBe(404);
});
