import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { receivedLogs } from "./log-receiver";
import { json, type Service } from "../router";

const prefix = "/foundry-telemetry-service/api/containers";
type Filter = { type: string; [key: string]: unknown };
type Log = Record<string, unknown> & { payload?: { serviceLogV1?: Record<string, unknown> }; params?: Record<string, unknown> };
const fieldValue = (source: unknown, field: string): unknown =>
	field.split(".").reduce<unknown>((value, part) => value && typeof value === "object" ? (value as Record<string, unknown>)[part] : undefined, source);
const matches = (log: Log, filter?: Filter): boolean => {
	if (!filter) return true;
	const value = filter[filter.type] as { filters?: Filter[]; filter?: Filter; field?: string; snippet?: string; value?: string } | undefined;
	if (filter.type === "andLogFilter") return (value?.filters ?? []).every((item) => matches(log, item));
	if (filter.type === "orLogFilter") return (value?.filters ?? []).some((item) => matches(log, item));
	if (filter.type === "notLogFilter") return !matches(log, value?.filter);
	const payload = log.payload?.serviceLogV1 ?? log;
	const field = value?.field;
	const actual = field ? (fieldValue(payload, field) ?? fieldValue(log, field) ?? fieldValue(payload.params, field)) : undefined;
	if (filter.type === "containsInFieldLogFilter") return String(actual ?? "").includes(value.snippet);
	if (filter.type === "exactMatchOnFieldLogFilter") return String(actual ?? "") === String(value.value);
	throw new Error("unsupported log filter");
};
const timeOf = (value: unknown) => {
	const numeric = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value) ? Number(value) : null;
	return numeric !== null ? (numeric > 1e14 ? numeric / 1000 : numeric) : Date.parse(String(value));
};

export default {
	name: "logs-query",
	prefix,
	async handle(ctx) {
		const route = /^\/([^/]+)\/sessions\/([^/]+)\/logs(?:\/(.*))?$/.exec(ctx.path.slice(prefix.length));
		if (!route) return;
		const action = route[3] ?? "";
		const expectedMethod = ["", "download", "read/metadata", "throttle-status"].includes(action) ? "GET" : "POST";
		if (ctx.method !== expectedMethod) return;
		if (!["", "download", "download/v2", "read", "read/v3", "read/v4", "read/metadata", "throttle-status", "blobs/ids"].includes(action) && !/^blobs\/[^/]+\/download$/.test(action)) return;
		const request = ctx.method === "POST" ? await ctx.body() : Object.fromEntries(ctx.url.searchParams);
		try {
			const entries = receivedLogs().filter((entry) =>
				(currentUser().isAdmin || entry.userId === currentUser().id) &&
				entry.value.containerRid === decodeURIComponent(route[1]) && entry.value.sessionId === decodeURIComponent(route[2]),
			).map((entry) => ({ id: entry.id, value: entry.value, time: timeOf((entry.value.payload as { serviceLogV1?: { time?: string } } | undefined)?.serviceLogV1?.time ?? entry.value.time ?? entry.value.timestamp ?? entry.receivedAt) }));
			const filtered = entries.filter((entry) =>
				(request.fromInclusive == null || entry.time >= timeOf(request.fromInclusive)) &&
				(request.toExclusive == null || entry.time < timeOf(request.toExclusive)) && matches(entry.value as Log, request.filter),
			).sort((a, b) => request.chronological === true || request.chronological === "true" ? a.time - b.time : b.time - a.time);
			if (action === "read/metadata") return json({ logCount: entries.length, minLogTime: entries.length ? Math.min(...entries.map((entry) => entry.time)) * 1000 : null, maxLogTime: entries.length ? Math.max(...entries.map((entry) => entry.time)) * 1000 : null });
			if (action === "throttle-status") return json({ throttled: entries.length >= 1000, hasDroppedLogs: entries.length >= 1000, logCount: entries.length });
			if (action === "blobs/ids") return json({ blobIds: filtered.map((entry) => entry.id) });
			const blob = /^blobs\/([^/]+)\/download$/.exec(action);
			const offset = Number(request.pageToken ?? 0);
			const limit = Number(request.pageSizeLimit ?? request.limit ?? 100);
			if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 1000) return invalidArgument(undefined, { message: "invalid log page" });
			const selected = blob ? filtered.filter((entry) => entry.id === decodeURIComponent(blob[1])) : filtered.slice(offset, offset + limit);
			if (blob && !selected.length) return resourceNotFound();
			const logEntries = selected.map((entry) => entry.value);
			if (action.startsWith("download") || blob) return new Response(logEntries.map((entry) => request.format === "TEXT" ? String((entry.payload as { serviceLogV1?: { message?: string } } | undefined)?.serviceLogV1?.message ?? entry.message ?? entry.content ?? "") : JSON.stringify(entry)).join("\n"), { headers: { "content-type": "application/octet-stream" } });
			return json({ logEntries, nextPageToken: offset + limit < filtered.length ? String(offset + limit) : null });
		} catch (error) {
			return invalidArgument(undefined, { message: error instanceof Error ? error.message : "invalid log query" });
		}
	},
} satisfies Service;
