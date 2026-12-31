import { randomUUID } from "node:crypto";
import { json, type Service } from "../router";
import { objectTypes, rowsOfAsync } from "./phonograph2-objects";

export type TsPoint = { t: number; v: number | string };

export type PointStore = {
	getPoints: (
		seriesId: string,
		fromMs: number,
		toMs: number,
		limit?: number,
	) => Promise<TsPoint[]>;
	firstPoint: (seriesId: string) => Promise<TsPoint | undefined>;
	lastPoint: (seriesId: string) => Promise<TsPoint | undefined>;
};

export type ObjectReader = (
	type: string,
	pk: string,
) => Promise<Record<string, unknown> | undefined>;

export type TimeseriesDeps = {
	points: () => Promise<PointStore>;
	readObject: ObjectReader;
	now: () => number;
};

type Range = { fromMs: number; toMs: number };

const PREFIX = "/api/v2/ontologies";
const route =
	/^\/([^/]+)\/objects\/([^/]+)\/([^/]+)\/timeseries\/([^/]+)\/(firstPoint|lastPoint|latestValue|streamPoints|streamValues)$/;
const fixedUnitMs: Record<string, number> = {
	MILLISECONDS: 1,
	SECONDS: 1_000,
	MINUTES: 60_000,
	HOURS: 3_600_000,
	DAYS: 86_400_000,
	WEEKS: 604_800_000,
};
const maxMs = Number.MAX_SAFE_INTEGER;

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const error = (
	status: number,
	errorCode: string,
	errorName: string,
	parameters: Record<string, unknown>,
) =>
	json(
		{ errorCode, errorName, errorInstanceId: randomUUID(), parameters },
		{ status },
	);

const notFound = (errorName: string, parameters: Record<string, unknown>) =>
	error(404, "NOT_FOUND", errorName, parameters);

const invalid = (message: string) =>
	error(400, "INVALID_ARGUMENT", "Default:InvalidArgument", { message });

const shift = (ms: number, amount: number, unit: string) => {
	if (unit === "MONTHS" || unit === "YEARS") {
		const date = new Date(ms);
		if (unit === "MONTHS") date.setUTCMonth(date.getUTCMonth() + amount);
		else date.setUTCFullYear(date.getUTCFullYear() + amount);
		return date.getTime();
	}
	const unitMs = fixedUnitMs[unit];
	return unitMs === undefined ? undefined : ms + amount * unitMs;
};

const relativeBound = (bound: unknown, now: number) => {
	if (!isRecord(bound)) return undefined;
	const value = Number(bound.value);
	if (!Number.isFinite(value)) return undefined;
	if (bound.when === "BEFORE") return shift(now, -value, String(bound.unit));
	if (bound.when === "AFTER") return shift(now, value, String(bound.unit));
	return undefined;
};

const absoluteBound = (bound: unknown, fallback: number) => {
	if (bound === undefined) return fallback;
	if (typeof bound !== "string") return undefined;
	const ms = Date.parse(bound);
	return Number.isFinite(ms) ? ms : undefined;
};

const rangeOf = (range: unknown, now: number): Range | undefined => {
	if (range === undefined) return { fromMs: 0, toMs: maxMs };
	if (!isRecord(range)) return undefined;
	if (range.type === "absolute") {
		const fromMs = absoluteBound(range.startTime, 0);
		const toMs = absoluteBound(range.endTime, maxMs);
		return fromMs === undefined || toMs === undefined
			? undefined
			: { fromMs, toMs };
	}
	if (range.type === "relative") {
		const fromMs =
			range.startTime === undefined
				? now
				: relativeBound(range.startTime, now);
		const toMs =
			range.endTime === undefined ? now : relativeBound(range.endTime, now);
		return fromMs === undefined || toMs === undefined
			? undefined
			: { fromMs, toMs };
	}
	return undefined;
};

const pointJson = (point: TsPoint) => ({
	time: new Date(point.t).toISOString(),
	value: point.v,
});

export const createOntologyTimeseries = (deps: TimeseriesDeps): Service => ({
	name: "ontology-v2-timeseries",
	prefix: PREFIX,
	handle: async (ctx) => {
		const match = route.exec(ctx.path.slice(PREFIX.length));
		if (!match) return undefined;
		const [, , type, pk, prop, op] = match;
		const wanted = op.startsWith("stream") ? "POST" : "GET";
		if (ctx.method !== wanted) return undefined;

		const typeId = decodeURIComponent(type);
		const primaryKey = decodeURIComponent(pk);
		const property = decodeURIComponent(prop);

		const row = await deps.readObject(typeId, primaryKey);
		if (!row)
			return notFound("Ontology:ObjectNotFound", {
				objectType: typeId,
				primaryKey,
			});
		const backing = row[property];
		if (backing === undefined || backing === null || backing === "")
			return notFound("Ontology:PropertyNotFound", { property });
		const seriesId = String(backing);
		const store = await deps.points();

		if (op === "firstPoint" || op === "lastPoint" || op === "latestValue") {
			const point =
				op === "firstPoint"
					? await store.firstPoint(seriesId)
					: await store.lastPoint(seriesId);
			return point
				? json(pointJson(point))
				: new Response(null, { status: 204 });
		}

		const body = await ctx.body();
		const range = rangeOf(body?.range, deps.now());
		if (!range) return invalid("range is malformed");
		const points = await store.getPoints(
			seriesId,
			range.fromMs,
			range.toMs,
		);
		return new Response(
			points.map((point) => `${JSON.stringify(pointJson(point))}\n`).join(""),
			{ headers: { "content-type": "application/x-ndjson; charset=utf-8" } },
		);
	},
});

const lazyPoints = (): Promise<PointStore> => import("../lib/ts-points");

const readObject: ObjectReader = async (type, pk) => {
	const target = objectTypes().find(
		(candidate) => candidate.id === type || candidate.rid === type,
	);
	if (!target) return undefined;
	return (await rowsOfAsync(target)).find(
		(row) => row[target.primaryKey] === pk,
	);
};

const service = createOntologyTimeseries({
	points: lazyPoints,
	readObject,
	now: () => Date.now(),
});

export default service;
