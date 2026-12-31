import { expect, test } from "bun:test";
import { tableFromIPC } from "apache-arrow";
import service, { sqlQueryActivity } from "../services/sql-query-v2";

const call = async (method: string, path: string, payload?: unknown, activity = false) => {
	const url = new URL(`http://localhost${activity ? "/activity/api" : "/ai-fde/api"}${path}`);
	const response = await (activity ? sqlQueryActivity : service).handle({ req: new Request(url, { method }), method, path: url.pathname, url, body: async () => payload });
	if (!response) throw new Error(`Unhandled ${path}`);
	return response;
};
const data = async (method: string, path: string, payload?: unknown, activity = false) => {
	const response = await call(method, path, payload, activity);
	expect(response.status).toBe(200);
	return response.json();
};

test("SQL v2 executes the engine, streams a slice, records application history, and cancels", async () => {
	const applicationId = crypto.randomUUID();
	const before = await data("GET", `/v2/queries/history?applicationId=${applicationId}`);
	expect(before.history).toEqual([]);
	const result = await data("POST", "/v2/queries/execute", { applicationId, querySpec: { query: "SELECT * FROM (VALUES (17), (29), (42)) t(value) ORDER BY value" } });
	expect(result.type).toBe("ready");
	expect(result.ready.rowCount).toBe(3);
	const id = result.queryId;
	const status = await data("GET", `/v2/queries/status?queryId=${id}`);
	expect(status.ready.columns).toEqual([{ name: "value", type: "INTEGER" }]);
	const stream = await call("POST", "/v2/queries/stream?rowOffset=1&rowLimit=1", status.ready.tickets[0]);
	expect(stream.status).toBe(200);
	expect(stream.headers.get("content-type")).toBe("application/octet-stream");
	expect(tableFromIPC(new Uint8Array(await stream.arrayBuffer())).toArray().map((row) => row.toJSON())).toEqual([{ value: 29 }]);
	const history = await data("GET", `/v2/queries/history?applicationId=${applicationId}&limit=1`);
	expect(history.history[0].queryId).toBe(id);
	expect(history.history[0].query).toContain("VALUES");
	expect((await data("GET", `/v2/queries/history?applicationId=${applicationId}-other`)).history).toEqual([]);
	expect((await call("PUT", `/v2/queries/cancel?queryId=${id}`)).status).toBe(204);
	expect((await data("GET", `/v2/queries/status?queryId=${id}`)).type).toBe("canceled");
	expect((await call("POST", "/v2/queries/stream", { queryId: id })).status).toBe(409);
	expect((await call("GET", "/v2/queries/status?queryId=missing")).status).toBe(404);
});

test("shared queries persist and resolve through the activity endpoint", async () => {
	const sharedQuery = { query: "SELECT 83 AS answer", dialect: "SPARK", fallbackBranchIds: ["master"] };
	const id = await data("POST", "/v2/queries/shares", { sharedQuery });
	expect(typeof id).toBe("string");
	expect(await data("GET", `/v2/queries/shares/${id}`, undefined, true)).toEqual({ sharedQuery });
	const { kvGet } = await import("../db");
	expect(await kvGet("sql-query-v2-shares", id)).toEqual({ sharedQuery });
	expect((await call("POST", "/v2/queries/shares", { sharedQuery: {} })).status).toBe(400);
});

test("SQL generation uses dataset schema and validates the projection", async () => {
	const generated = await data("POST", "/v2/queries/generate", { datasetRid: "ri.foundry.main.dataset.flights", columns: ["origin"], limit: 2 });
	expect(generated.query).toBe("SELECT `origin` FROM `ri.foundry.main.dataset.flights` LIMIT 2");
	const other = await data("POST", "/v2/queries/generate", { datasetRid: "ri.foundry.main.dataset.flights", columns: ["dest"], limit: 1 });
	expect(other.query).not.toBe(generated.query);
	const result = await data("POST", "/v2/queries/execute", { querySpec: generated });
	expect(result.ready.rowCount).toBe(2);
	expect(result.ready.columns[0].name).toBe("origin");
	expect((await call("POST", "/v2/queries/generate", { datasetRid: "ri.foundry.main.dataset.flights", columns: ["nonexistent"] })).status).toBe(400);
});
