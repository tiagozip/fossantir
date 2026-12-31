import { pg } from "../db";
import { assertAccess, WRITE } from "../lib/access";
import { conflict, resourceNotFound } from "../lib/conjure";
import { executionLogs, handleExecutionLogs, retentionMetadata } from "../lib/execution-history-logs";
import { persistentMap } from "../lib/persistent-state";
import { byRid } from "../lib/store";
import {
	appendSamples,
	evaluateQuery,
	filterBySessionTags,
	matchesFilter,
	QueryError,
	type Rings,
	ringSamples,
	type Sample,
	type Series,
	samplesOf,
	seriesWithin,
	tagList,
	toTags,
	wirePoints,
} from "../lib/telemetry-metrics";
import { type Ctx, json, type Service } from "../router";

const prefix = "/foundry-telemetry-service/api";
const SERVER_RID = "fossantir-server";
const REQUEST_BOUNDS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000];
type Metric = {
	metric: string;
	tags?: Record<string, string>;
	update?: Record<string, unknown> & { type?: string };
};
type Batch = { metrics: Metric[]; sessionTags?: unknown[] };
type LegacyEntry = { timestamp: number; batch: Batch };
const { map: updates, save } = await persistentMap<string, Rings>(
	"foundry-telemetry-service",
	"metric-updates",
);
for (const [key, value] of [...updates]) {
	if (!Array.isArray(value)) continue;
	const rings: Rings = {};
	for (const entry of value as LegacyEntry[]) {
		appendSamples(rings, samplesOf(entry.timestamp, entry.batch), entry.timestamp);
	}
	updates.set(key, rings);
}

const invalid = (message: string) =>
	json(
		{
			errorCode: "INVALID_ARGUMENT",
			errorName: "MetricsDataQueryService:UnsupportedQueryExpression",
			parameters: { message },
		},
		{ status: 400 },
	);

const ingest = (key: string, batch: Batch) => {
	const now = Date.now();
	const rings = updates.get(key) ?? {};
	appendSamples(rings, samplesOf(now, batch), now);
	updates.set(key, rings);
};

export const recordMetricBatch = (owningRid: string, batch: Batch, sessionId?: string) => {
	ingest(`owningRid:${owningRid}`, batch);
	if (sessionId) ingest(`sessions:${sessionId}`, batch);
};

export const recordRequest = (service: string, durationMs: number, status = 200) => {
	const now = Date.now();
	const key = `owningRid:${SERVER_RID}`;
	const rings = updates.get(key) ?? {};
	appendSamples(
		rings,
		[
			{
				timestamp: now,
				name: "fossantir.requests",
				tags: { service, status: String(status) },
				sessionTags: {},
				kind: "counter",
				value: 1,
			},
			{
				timestamp: now,
				name: "fossantir.request.duration",
				tags: { service },
				sessionTags: {},
				kind: "histogram",
				value: durationMs,
				bounds: REQUEST_BOUNDS,
			},
		],
		now,
	);
	updates.set(key, rings);
};

export const metricMetadataFor = (owningRid: string) => {
	const rings = updates.get(`owningRid:${owningRid}`) ?? {};
	const metrics = new Map<string, { kind: string; tagKeys: string[] }>();
	for (const sample of ringSamples(rings)) {
		const previous = metrics.get(sample.name);
		const keys = Object.keys(sample.tags);
		const tagKeys = previous?.kind === sample.kind ? [...new Set([...previous.tagKeys, ...keys])].sort() : keys.sort();
		metrics.set(sample.name, { kind: sample.kind, tagKeys });
	}
	return Object.fromEntries(metrics);
};

export const dropMetrics = (owningRid: string) => {
	updates.delete(`owningRid:${owningRid}`);
};

const samplesFor = (key: string): Sample[] => ringSamples(updates.get(key) ?? {});

const seriesId = (item: Series) => ({ name: item.name, tags: tagList(item.tags) });

const handleQuery = (action: string, request: any, samples: Sample[]) => {
	if (action === "search") {
		const matching = seriesWithin(
			samples,
			request.fromInclusive,
			request.toExclusive,
		).filter((item) => matchesFilter(request.query?.filter, item.name));
		return json({
			matchingSeriesIds: matching.map(seriesId),
			nextPageToken: null,
		});
	}
	if (action === "expression" || action === "expression/bulk") {
		return json({
			results: evaluateQuery(samples, request).map((item) => ({
				tags: tagList(item.tags),
				values: wirePoints(item.points),
			})),
		});
	}
	if (action === "aggregated") {
		return json({
			metricSeries: evaluateQuery(samples, request).map((item) => ({
				id: seriesId(item),
				values: wirePoints(item.points),
			})),
		});
	}
	const wanted: { name?: string; tags?: unknown }[] | undefined = Array.isArray(
		request.metricSeriesIds,
	)
		? request.metricSeriesIds
		: undefined;
	const wantedKeys = wanted?.map((id) =>
		JSON.stringify([id.name, tagList(toTags(id.tags))]),
	);
	return json({
		metricSeries: seriesWithin(samples, request.fromInclusive, request.toExclusive)
			.filter(
				(item) =>
					!wantedKeys ||
					wantedKeys.includes(JSON.stringify([item.name, tagList(item.tags)])),
			)
			.map((item) => ({ id: seriesId(item), values: wirePoints(item.points) })),
	});
};

const bulk = (body: any) => {
	const results: Record<string, unknown> = {};
	const rids: string[] = Array.isArray(body?.owningRids) ? body.owningRids : [];
	for (const rid of rids) {
		if (typeof rid !== "string") continue;
		if (!byRid(rid)) {
			results[rid] = {
				type: "noMetrics",
				noMetricsReasons: ["UNKNOWN_OWNING_RID"],
			};
			continue;
		}
		const request = body.request ?? {};
		const found = evaluateQuery(
			filterBySessionTags(samplesFor(`owningRid:${rid}`), request.sessionTags),
			request,
		);
		results[rid] =
			found.length === 0
				? { type: "noMetrics", noMetricsReasons: ["NO_METRICS_AVAILABLE"] }
				: {
						type: "results",
						results: {
							results: found.map((item) => ({
								tags: tagList(item.tags),
								values: wirePoints(item.points),
							})),
						},
					};
	}
	return json({ results });
};

export default {
	name: "foundry-telemetry-service",
	prefix,
	async handle(ctx: Ctx) {
		if (ctx.method !== "POST") return;
		const path = ctx.path.slice(prefix.length);
		const write = path.match(
			/^\/remote-metric-registry\/(owningRid|sessions)\/([^/]+)\/metrics\/write$/,
		);
		if (write) {
			const rid = decodeURIComponent(write[2]);
			if (write[1] === "owningRid" && !byRid(rid)) {
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "RemoteMetricRegistryService:OwningRidNotFound",
					},
					{ status: 404 },
				);
			}
			const batch = await ctx.body();
			if (
				!Array.isArray(batch?.metrics) ||
				batch.metrics.some(
					(metric: Metric | null) =>
						!metric ||
						typeof metric.metric !== "string" ||
						!metric.update ||
						typeof metric.update !== "object",
				)
			) {
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "RemoteMetricRegistryService:InvalidMetricUpdates",
					},
					{ status: 400 },
				);
			}
			const tags = toTags(batch.sessionTags);
			const owningRid = batch.owningRid ?? tags.owningRid;
			if (write[1] === "sessions" && typeof owningRid === "string" && byRid(owningRid)) {
				await assertAccess(owningRid, WRITE);
				const runRid = batch.runRid ?? tags.runRid;
				const externalId = batch.externalId ?? tags.externalId;
				const [registered] = await pg`insert into telemetry_sessions (session_id, owning_rid, run_rid, external_id)
					values (${rid}, ${owningRid}, ${typeof runRid === "string" ? runRid : null}, ${typeof externalId === "string" ? externalId : null})
					on conflict (session_id) do update set
						run_rid = coalesce(excluded.run_rid, telemetry_sessions.run_rid),
						external_id = coalesce(excluded.external_id, telemetry_sessions.external_id), last_write = now()
					where telemetry_sessions.owning_rid = excluded.owning_rid returning session_id`;
				if (!registered) return conflict();
			} else if (write[1] === "sessions") {
				const [registered] = await pg`select owning_rid from telemetry_sessions where session_id = ${rid}`;
				if (registered) await assertAccess(registered.owning_rid, WRITE);
			}
			ingest(`${write[1]}:${rid}`, batch);
			await save();
			return new Response(null, { status: 204 });
		}
		const query = path.match(
			/^\/(?:v2\/)?(containers|owning-rid)\/([^/]+)(?:\/sessions\/([^/]+))?\/metrics\/(expression(?:\/bulk)?|read|aggregated|search)$/,
		);
		if (!query) {
			if (path === "/owning-rid/metrics/expression/bulk") {
				try {
					return bulk(await ctx.body());
				} catch (error) {
					if (!(error instanceof QueryError)) throw error;
					return invalid(error.message);
				}
			}
			const executionPrefix = "/execution-history-query/logs";
			if (!path.startsWith(`${executionPrefix}/`)) return;
			const action = path.slice(executionPrefix.length);
			const body = (await ctx.body()) ?? {};
			if (action === "/retention/execution/load") {
				const times = (kind: string) => executionLogs({ traceOwningRid: body.traceOwningRid }, kind).map((log) => Date.parse(log.time));
				return json({ serviceLogRetentionMetadata: retentionMetadata(times("service")), traceLogRetentionMetadata: retentionMetadata(times("trace")) });
			}
			if (action === "/retention/metric/load" || action === "/metrics/expression") {
				const rid = body.producingRid ?? body.owningRid;
				const samples = typeof rid === "string" ? samplesFor(`owningRid:${rid}`) : [];
				if (action === "/retention/metric/load") return json({ metricLogRetentionMetadata: retentionMetadata(samples.map((sample) => sample.timestamp)) });
				const request = body.request ?? body;
				try {
					return handleQuery("expression", request, filterBySessionTags(samples, request.sessionTags));
				} catch (error) {
					if (!(error instanceof QueryError)) throw error;
					return invalid(error.message);
				}
			}
			return handleExecutionLogs(action, body);
		}
		const rid = decodeURIComponent(query[2]);
		const sessionId = query[3] ? decodeURIComponent(query[3]) : undefined;
		if (!byRid(rid) && !updates.has(`owningRid:${rid}`)) {
			return json(
				{
					errorCode: "NOT_FOUND",
					errorName: `MetricsDataQueryService:${query[1] === "containers" ? "Container" : "OwningRid"}NotFound`,
				},
				{ status: 404 },
			);
		}
		if (sessionId) {
			const [registered] = await pg`select owning_rid from telemetry_sessions where session_id = ${sessionId}`;
			if (registered && registered.owning_rid !== rid) return resourceNotFound();
		}
		const request = (await ctx.body()) ?? {};
		const samples = filterBySessionTags(
			samplesFor(sessionId ? `sessions:${sessionId}` : `owningRid:${rid}`),
			request.sessionTags,
		);
		try {
			return handleQuery(query[4], request, samples);
		} catch (error) {
			if (!(error instanceof QueryError)) throw error;
			return invalid(error.message);
		}
	},
} satisfies Service;
