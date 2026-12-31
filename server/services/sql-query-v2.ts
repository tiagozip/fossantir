import { kvGet, kvSet, migrate } from "../db";
import { AccessDeniedError, assertAccess, deniedResponse } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { schemaOf } from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import { arrowResult, executeSqlQuery } from "./foundry-sql-server";

type Result = Awaited<ReturnType<typeof executeSqlQuery>>;
type Execution = { owner: string; result: Result; canceled: boolean };
type HistoryEntry = { queryId: string; query: string; applicationId: string; timestamp: string };
const executions = new Map<string, Execution>();
const failure = (name: string, status: number) => json({ errorName: `SqlQueryServiceV2:${name}` }, status);
const integer = (raw: string | null, fallback: number) => raw === null ? fallback : /^\d+$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : -1;
const quote = (name: string) => `\`${name.replaceAll("`", "``")}\``;
const statusOf = ({ result, canceled }: Execution) => {
	const { queryId, columns, rowCount } = result;
	if (canceled) return { type: "canceled", queryId, canceled: { queryId } };
	return { type: "ready", queryId, ready: { queryId, columns, rowCount, tickets: [{ queryId }] } };
};
const handle = async ({ path, method, url, body }: Ctx) => {
	const operation = path.split("/v2/queries")[1];
	const user = currentUser().id;
	const params = url.searchParams;
	const share = /^\/shares\/([^/]+)$/.exec(operation);
	if (method === "GET" && share) {
		const value = await kvGet("sql-query-v2-shares", decodeURIComponent(share[1]));
		return value ? json(value) : failure("SharedQueryNotFound", 404);
	}
	if (method === "GET" && operation === "/history") {
		const offset = integer(params.get("pageToken"), 0);
		const limit = Math.min(integer(params.get("limit"), 50), 100);
		if (offset < 0 || limit < 1) return failure("InvalidPagination", 400);
		const applicationId = params.get("applicationId") ?? "";
		const entries = (await kvGet<HistoryEntry[]>("sql-query-v2-history", JSON.stringify([user, applicationId]))) ?? [];
		return json({ history: entries.slice(offset, offset + limit), nextPageToken: offset + limit < entries.length ? String(offset + limit) : null });
	}
	if (method === "GET" && operation === "/status" || method === "PUT" && operation === "/cancel" || method === "POST" && operation === "/stream") {
		const ticket = operation === "/stream" ? await body() : undefined;
		const id = params.get("queryId") ?? ticket?.queryId ?? ticket?.queryHandle?.queryId;
		const entry = executions.get(id);
		if (!entry || entry.owner !== user) return failure("QueryNotFound", 404);
		if (operation === "/status") return json(statusOf(entry));
		if (operation === "/cancel") {
			entry.canceled = true;
			return new Response(null, { status: 204 });
		}
		if (entry.canceled) return failure("QueryCanceled", 409);
		const offset = integer(params.get("rowOffset"), 0);
		const limit = integer(params.get("rowLimit"), entry.result.rowCount);
		if (offset < 0 || limit < 0) return failure("InvalidPagination", 400);
		const rows = entry.result.rows.slice(offset, offset + limit);
		return new Response(arrowResult({ ...entry.result, rows, rowCount: rows.length }), { headers: { "content-type": "application/octet-stream" } });
	}
	if (method !== "POST" || !["/shares", "/execute", "/generate"].includes(operation)) return undefined;
	const input = await body();
	if (operation === "/shares") {
		if (typeof input?.sharedQuery?.query !== "string" || !input.sharedQuery.query.trim()) return failure("InvalidSharedQuery", 400);
		const id = crypto.randomUUID();
		await migrate();
		await kvSet("sql-query-v2-shares", id, { sharedQuery: input.sharedQuery });
		return json(id);
	}
	try {
		if (operation === "/generate") {
			const { datasetRid, columns, limit = 100 } = input ?? {};
			const schema = typeof datasetRid === "string" ? schemaOf(datasetRid) : undefined;
			if (!schema) return failure("DatasetNotFound", 404);
			await assertAccess(datasetRid);
			const names = columns ?? schema.fields.map((field) => field.name);
			if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000 || !Array.isArray(names) || !names.length || !names.every((name) => schema.fields.some((field) => field.name === name))) return failure("InvalidProjection", 400);
			return json({ query: `SELECT ${names.map(quote).join(", ")} FROM ${quote(datasetRid)} LIMIT ${limit}` });
		}
		const query = input?.querySpec?.query ?? input?.query;
		const applicationId = input?.applicationId ?? input?.executionParams?.applicationId ?? "";
		const rowLimit = input?.executionParams?.rowLimit;
		if (typeof query !== "string" || !query.trim() || typeof applicationId !== "string" || (rowLimit !== undefined && (!Number.isSafeInteger(rowLimit) || rowLimit < 1))) return failure("InvalidQuery", 400);
		const result = await executeSqlQuery(query, rowLimit);
		const entry = { owner: user, result, canceled: false };
		executions.set(result.queryId, entry);
		const key = JSON.stringify([user, applicationId]);
		const history = (await kvGet<HistoryEntry[]>("sql-query-v2-history", key)) ?? [];
		await kvSet("sql-query-v2-history", key, [{ query, applicationId, queryId: result.queryId, timestamp: new Date().toISOString() }, ...history].slice(0, 500));
		return json(statusOf(entry));
	} catch (error) {
		if (error instanceof AccessDeniedError) return deniedResponse(error.decision);
		return json({ errorName: "SqlQueryServiceV2:QueryFailed", message: (error as Error).message }, 400);
	}
};

export default { name: "sql-query-v2", prefix: "/ai-fde/api/v2/queries", handle } satisfies Service;
export const sqlQueryActivity = { name: "sql-query-v2-activity", prefix: "/activity/api/v2/queries/shares", handle } satisfies Service;
export const sqlQueryFoundry = { name: "sql-query-v2-foundry", prefix: "/foundry-sql-server/api/v2/queries", handle } satisfies Service;
