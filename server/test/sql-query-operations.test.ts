import { expect, test } from "bun:test";
import { tableFromIPC } from "apache-arrow";
import service from "../services/foundry-sql-server";

const call = async (path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/foundry-sql-server/api${path}`);
	const method = payload === undefined ? "GET" : "POST";
	const response = await service.handle({ path: url.pathname, url, method, req: new Request(url, { method }), body: async () => payload });
	if (!response) throw new Error("unhandled query operation");
	return response;
};

test("explain produces an engine plan without executing or recording a query", async () => {
	const before = await (await call("/sql-endpoint/v1/queries/info")).json();
	const response = await call("/queries/explain", { query: "SELECT origin, count(*) FROM flights GROUP BY origin" });
	expect(response.status).toBe(200);
	const explained = await response.json();
	expect(explained.inputs).toEqual(["ri.foundry.main.dataset.flights"]);
	expect(JSON.stringify(explained.plan).toLowerCase().replaceAll("_", " ")).toContain("group by");
	const other = await (await call("/queries/explain", { query: "SELECT 3" })).json();
	expect(other.plan).not.toEqual(explained.plan);
	expect(other.inputs).toEqual([]);
	const after = await (await call("/sql-endpoint/v1/queries/info")).json();
	expect(after.queryCount).toBe(before.queryCount);
	const bad = await (await call("/queries/explain", { query: "SELECT unknown_column FROM flights" })).json();
	expect(bad.errorType).toBe("SqlSyntaxError");
});

test("info reflects query state and multi-stream combines ticket rows in order", async () => {
	const before = await (await call("/sql-endpoint/v1/queries/info")).json();
	const tickets = [];
	for (const value of [17, 29]) {
		const query = await (await call("/sql-endpoint/v1/queries/query", { query: `SELECT ${value} AS value`, executionParams: { resultMode: "ASYNC" } })).json();
		const status = await (await call("/sql-endpoint/v1/queries/status", query.async.queryHandle)).json();
		tickets.push(status.status.ready.tickets[0]);
	}
	const after = await (await call("/sql-endpoint/v1/queries/info")).json();
	expect(after.queryCount).toBe(before.queryCount + 2);
	expect(after.resultRowCount).toBe(before.resultRowCount + 2);
	const response = await call("/sql-endpoint/v1/queries/multi-stream", tickets);
	expect(response.status).toBe(200);
	expect(response.headers.get("content-type")).toBe("application/octet-stream");
	const table = tableFromIPC(new Uint8Array(await response.arrayBuffer()));
	expect(table.toArray().map((row) => row.toJSON())).toEqual([{ value: 17 }, { value: 29 }]);
	expect((await call("/sql-endpoint/v1/queries/multi-stream", [])).status).toBe(400);
	expect((await call("/sql-endpoint/v1/queries/multi-stream", [{ queryId: "missing" }])).status).toBe(404);
	await call("/sql-endpoint/v1/queries/cancel", tickets[0]);
	expect((await call("/sql-endpoint/v1/queries/multi-stream", tickets)).status).toBe(409);
	expect((await (await call("/sql-endpoint/v1/queries/info")).json()).activeQueryCount).toBe(after.activeQueryCount - 1);
});
