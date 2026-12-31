import { randomUUID } from "node:crypto";
import { AccessDeniedError, READ, WRITE } from "../lib/access";
import {
	deleteRange,
	downsample,
	firstPoint,
	getPoints,
	lastPoint,
	putPoints,
	type TsAgg,
	type TsPoint,
} from "../lib/ts-points";
import { json, type Service } from "../router";
import { registerSyncedSeries, seriesAccess } from "./time-series-catalog";

const prefix = "/time-series-catalog/api/points/v1";
const aggNames = new Set(["min", "max", "avg", "count", "first", "last"]);

const invalid = (message: string) =>
	json(
		{
			errorCode: "INVALID_ARGUMENT",
			errorName: "Default:InvalidArgument",
			errorInstanceId: randomUUID(),
			parameters: { message },
		},
		{ status: 400 },
	);

const isPoint = (value: unknown): value is TsPoint => {
	const point = value as TsPoint | null;
	if (typeof point !== "object" || point === null) return false;
	if (typeof point.t !== "number" || !Number.isFinite(point.t)) return false;
	if (typeof point.v === "string") return true;
	return typeof point.v === "number" && Number.isFinite(point.v);
};

const parseNdjson = (text: string) => {
	const points: unknown[] = [];
	for (const line of text.split("\n")) {
		if (!line.trim()) continue;
		try {
			points.push(JSON.parse(line));
		} catch {
			return undefined;
		}
	}
	return points;
};

const numberParam = (url: URL, name: string, fallback?: number) => {
	const raw = url.searchParams.get(name);
	if (raw === null || raw === "") return fallback;
	const value = Number(raw);
	return Number.isFinite(value) ? value : Number.NaN;
};

const range = (url: URL) => {
	const from = numberParam(url, "from", Number.MIN_SAFE_INTEGER) as number;
	const to = numberParam(url, "to", Number.MAX_SAFE_INTEGER) as number;
	if (Number.isNaN(from) || Number.isNaN(to)) return undefined;
	return { from, to };
};

const pointsOf = async (ctx: Parameters<Service["handle"]>[0]) => {
	if ((ctx.req.headers.get("content-type") ?? "").includes("ndjson"))
		return parseNdjson(await ctx.req.text());
	const body = await ctx.body();
	return Array.isArray(body) ? body : body?.points;
};

const svc: Service = {
	name: "timeSeriesPoints",
	prefix,
	handle: async (ctx) => {
		const parts = ctx.path.slice(prefix.length).split("/").filter(Boolean);
		const [action, rawId] = parts;
		if (!action || !rawId || parts.length !== 2) return undefined;
		const seriesId = decodeURIComponent(rawId);
		const write = action === "put" || action === "delete";
		if (["put", "delete", "query", "downsample", "first", "last"].includes(action)) {
			const decision = await seriesAccess(seriesId, write ? WRITE : READ);
			if (!decision.allowed) throw new AccessDeniedError(decision);
		}

		if (action === "put" && ctx.method === "POST") {
			const raw = await pointsOf(ctx);
			if (!Array.isArray(raw)) return invalid("points must be an array");
			if (!raw.every(isPoint)) return invalid("every point needs t and v");
			const written = await putPoints(seriesId, raw);
			if (written) await registerSyncedSeries(seriesId);
			return json({ written });
		}

		if (action === "query" && ctx.method === "GET") {
			const bounds = range(ctx.url);
			const limit = numberParam(ctx.url, "limit");
			if (!bounds || Number.isNaN(limit)) return invalid("invalid range");
			return json({
				points: await getPoints(seriesId, bounds.from, bounds.to, limit),
			});
		}

		if (action === "downsample" && ctx.method === "GET") {
			const bounds = range(ctx.url);
			const bucket = numberParam(ctx.url, "bucketMs");
			if (!bounds || bucket === undefined || !(bucket >= 1))
				return invalid("from, to and bucketMs are required");
			const names = (ctx.url.searchParams.get("aggs") ?? "")
				.split(",")
				.filter(Boolean);
			if (!names.every((name) => aggNames.has(name)))
				return invalid("unknown aggregation");
			const buckets = await downsample(
				seriesId,
				bounds.from,
				bounds.to,
				bucket,
				names.length
					? (names as TsAgg[])
					: ["min", "max", "avg", "count", "first", "last"],
			);
			return json({ buckets });
		}

		if (action === "first" && ctx.method === "GET")
			return json({ point: (await firstPoint(seriesId)) ?? null });

		if (action === "last" && ctx.method === "GET")
			return json({ point: (await lastPoint(seriesId)) ?? null });

		if (action === "delete" && ctx.method === "DELETE") {
			const bounds = range(ctx.url);
			if (!bounds) return invalid("invalid range");
			return json({
				deleted: await deleteRange(seriesId, bounds.from, bounds.to),
			});
		}

		return undefined;
	},
};

export default svc;
