import { kvSet } from "../db";
import { currentUser } from "../lib/current-user";
import { persistentMap } from "../lib/persistent-state";
import { type Ctx, json, type Service } from "../router";

const capacity = 1000;

type Entry = {
	id: string;
	userId: string;
	receivedAt: string;
	value: Record<string, unknown>;
};

const { map: logs, save } = await persistentMap<string, Entry>(
	"log-receiver",
	"logs",
);

export const receivedLogs = () => [...logs.values()];

export const deleteLogsForOwner = async (owningRid: string) => {
	const deleted = new Set<string>();
	for (const [id, entry] of logs) {
		if (entry.value.traceOwningRid !== owningRid && entry.value.owningRid !== owningRid) continue;
		logs.delete(id);
		deleted.add(id);
	}
	if (deleted.size) await save();
	return deleted.size;
};

export const resetLogs = async () => {
	logs.clear();
	await kvSet("log-receiver", "logs", { entries: [] });
};

const invalid = (message: string) =>
	json(
		{
			errorCode: "INVALID_ARGUMENT",
			errorName: "LogReceiver:InvalidQuery",
			message,
		},
		{ status: 400 },
	);

const list = (url: URL) => {
	if (!currentUser().isAdmin)
		return json(
			{ errorCode: "PERMISSION_DENIED", errorName: "LogReceiver:Forbidden" },
			{ status: 403 },
		);
	const rawLimit = url.searchParams.get("limit");
	const limit = rawLimit === null ? 100 : Number(rawLimit);
	if (!Number.isInteger(limit) || limit < 1 || limit > capacity)
		return invalid("limit must be an integer from 1 to 1000");
	const userId = url.searchParams.get("userId");
	const since = url.searchParams.get("since");
	const sinceMs = since === null ? undefined : Date.parse(since);
	if (sinceMs !== undefined && Number.isNaN(sinceMs))
		return invalid("since must be an ISO timestamp");
	const entries = [...logs.values()].filter(
		(entry) =>
			(userId === null || entry.userId === userId) &&
			(sinceMs === undefined || Date.parse(entry.receivedAt) >= sinceMs),
	);
	return json({ logs: entries.slice(-limit).reverse(), total: entries.length });
};

export default {
	name: "logReceiverApi",
	prefix: "/log-receiver/api",
	async handle(ctx: Ctx) {
		const path = ctx.path.slice("/log-receiver/api".length);
		if (ctx.method === "GET" && path === "/logs") return list(ctx.url);
		if (ctx.method !== "POST" || !["/logs", "/beacon"].includes(path))
			return undefined;
		const body = await ctx.body();
		if (
			!Array.isArray(body?.logs) ||
			body.logs.some(
				(value: unknown) =>
					value === null || typeof value !== "object" || Array.isArray(value),
			)
		)
			return json(
				{ errorCode: "INVALID_ARGUMENT", errorName: "LogReceiver:InvalidLogs" },
				{ status: 400 },
			);
		const receivedAt = new Date().toISOString();
		for (const value of body.logs.slice(-capacity)) {
			const id = crypto.randomUUID();
			logs.set(id, { id, userId: currentUser().id, receivedAt, value });
		}
		while (logs.size > capacity) {
			const oldest = logs.keys().next().value;
			if (oldest === undefined) break;
			logs.delete(oldest);
		}
		await save();
		return new Response(null, { status: 204 });
	},
} satisfies Service;
