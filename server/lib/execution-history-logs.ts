import { currentUser } from "./current-user";
import { persistentMap } from "./persistent-state";
import { json } from "../router";
import { receivedLogs } from "../services/log-receiver";

type Log = Record<string, any>;
type Search = { userId: string; request: Log; status: string; logs: Log[] };
const { map: searches, save } = await persistentMap<string, Search>("execution-history-query", "searches");
export const deleteCachedLogsForOwner = async (owningRid: string) => {
	for (const search of searches.values()) {
		search.logs = search.logs.filter((log) => log.traceOwningRid !== owningRid && log.owningRid !== owningRid);
	}
	await save();
};
export const logRetentionMs = 30 * 24 * 3600_000;
const millis = (value: unknown) => typeof value === "number" ? value : Date.parse(String(value));
const error = (status: number, message: string) => json({ errorCode: status === 404 ? "NOT_FOUND" : "INVALID_ARGUMENT", errorName: status === 404 ? "Default:NotFound" : "Default:InvalidArgument", parameters: { message } }, { status });

const matches = (log: Log, filter: Log | undefined): boolean => {
	if (!filter) return true;
	const kind = filter.type;
	const value = filter[kind];
	if (kind === "and" || kind === "or") {
		const filters = value?.filters ?? value;
		if (!Array.isArray(filters)) throw new Error("invalid filter list");
		return kind === "and" ? filters.every((f: Log) => matches(log, f)) : filters.some((f: Log) => matches(log, f));
	}
	if (kind === "not") return !matches(log, value?.filter ?? value);
	if (kind === "level") return log.logLevel === value?.logLevel;
	if (kind === "content" || kind === "search") return String(log.content ?? "").includes(String(value?.query ?? value?.searchString ?? value));
	if (["status", "createdByRequester", "caller", "service"].includes(kind)) {
		const field = kind === "caller" ? "callerRid" : kind;
		const expected = value?.[field] ?? value;
		return log[field] === (expected?.rid ?? expected);
	}
	throw new Error(`unsupported log filter: ${kind}`);
};

export const executionLogs = (body: Log, kind?: string) => {
	for (const field of ["fromInclusive", "toExclusive"]) {
		if (body[field] != null && !Number.isFinite(millis(body[field]))) throw new Error(`invalid ${field}`);
	}
	if (body.fromInclusive != null && body.toExclusive != null && millis(body.fromInclusive) > millis(body.toExclusive)) throw new Error("invalid time range");
	return receivedLogs().flatMap((entry) => {
	const value = entry.value as Log;
	const time = millis(value.time ?? value.timestamp ?? entry.receivedAt);
	if (!Number.isFinite(time) || time < Date.now() - logRetentionMs) return [];
	if (!currentUser().isAdmin && entry.userId !== currentUser().id) return [];
	if (kind && (value.logType ?? "service") !== kind) return [];
	for (const field of ["traceId", "traceOwningRid", "producingRid", "owningRid", "service"]) {
		if (body[field] != null && value[field] !== body[field]) return [];
	}
	if (body.fromInclusive != null && time < millis(body.fromInclusive)) return [];
	if (body.toExclusive != null && time >= millis(body.toExclusive)) return [];
	if (Array.isArray(body.spanIds) && !body.spanIds.includes(value.spanId)) return [];
	if (!matches(value, body.filter)) return [];
	if (typeof body.query === "string" && !JSON.stringify(value).includes(body.query)) return [];
	return [{ ...value, time: new Date(time).toISOString() }];
}).sort((a, b) => millis(a.time) - millis(b.time));
};

export const retentionMetadata = (times: number[]) => {
	const kept = times.filter((time) => Number.isFinite(time) && time >= Date.now() - logRetentionMs);
	return {
		currentLogRetentionDuration: logRetentionMs,
		minLogTime: new Date(kept.length ? Math.min(...kept) : Date.now() - logRetentionMs).toISOString(),
		maxLogTime: new Date(kept.length ? Math.max(...kept) : Date.now()).toISOString(),
	};
};
const page = (logs: Log[], body: Log) => {
	const offset = body.pageToken == null ? 0 : Number(body.pageToken);
	const limit = body.pageSizeLimit ?? body.pageSize ?? 100;
	if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 1000) throw new Error("invalid page size or token");
	return { logs: logs.slice(offset, offset + limit), nextPageToken: offset + limit < logs.length ? String(offset + limit) : null, noLogsReasons: [] };
};

export const handleExecutionLogs = async (path: string, body: Log): Promise<Response | undefined> => {
	try {
		if (path === "/retention/request/load") return json({ requestLogRetentionMetadata: retentionMetadata(executionLogs(body, "request").map((log) => millis(log.time))) });
		const search = path.match(/^\/service\/(global-search|scoped-search)\/(can-search|submit|status|read|cancel)$/);
		if (search) {
			const action = search[2];
			if (action === "can-search") {
				const available = executionLogs(body, "service").length > 0;
				return json(currentUser().isAdmin || available);
			}
			if (action === "submit") {
				const queryId = crypto.randomUUID();
				const request = body.request ?? body;
				const logs = executionLogs(request, "service");
				searches.set(queryId, { userId: currentUser().id, request, status: "SUCCEEDED", logs });
				await save();
				return json({ queryId });
			}
			const found = searches.get(body.queryId);
			if (!found || found.userId !== currentUser().id) return error(404, "search not found");
			if (action === "status") return json({ status: found.status, resultCount: found.logs.length });
			if (action === "cancel") {
				found.status = "CANCELED";
				found.logs = [];
				await save();
				return new Response(null, { status: 204 });
			}
			return json(page(found.logs, body));
		}
		if (!/^\/(service(?:\/for-owning-rid)?(?:\/v[234])?|trace(?:\/overviews)?(?:\/v[23])?|(?:safe|unsafe)-request(?:\/v2)?)$/.test(path)) return;
		const kind = path.startsWith("/trace") ? "trace" : path.includes("request") ? "request" : "service";
		const result = page(executionLogs(body, kind), body);
		if (path.startsWith("/safe-request")) result.logs = result.logs.map(({ unsafe, requestBody, responseBody, ...log }) => log);
		const streamed = /^\/(?:service\/v[234]|trace(?:\/overviews)?\/v[23])$/.test(path);
		if (!streamed) return json(result);
		return new Response(`${[JSON.stringify({ noLogsReasons: result.noLogsReasons, nextPageToken: result.nextPageToken }), ...result.logs.map((log) => JSON.stringify(log))].join("\n")}\n`, { headers: { "content-type": "application/octet-stream" } });
	} catch (cause) {
		return error(400, cause instanceof Error ? cause.message : "invalid log query");
	}
};
