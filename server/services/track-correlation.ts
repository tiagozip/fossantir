import { randomUUID } from "node:crypto";
import { assertAccess, READ } from "../lib/access";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { partitionIds, readRecords, streamByView, subscribe } from "../lib/streams";
import {
	type CorrelatorConfig,
	correlate,
	type Observation,
	type Track,
	trackSeries,
	trackSummary,
} from "../lib/track-correlation";
import { json, type Service } from "../router";

type Correlator = CorrelatorConfig & {
	rid: string;
	ownerId: string;
	name: string;
	streamViewRid?: string;
	latField: string;
	lonField: string;
	timeField: string;
	sensorField: string;
	createdAt: string;
	ingested: number;
	rejected: number;
	tracks: Track[];
	unsubscribe?: () => void;
};

const correlators = new Map<string, Correlator>();
const prefix = "/track-correlation/api";

const visible = (correlator: Correlator) =>
	currentUser().isAdmin || correlator.ownerId === currentUser().id;

const num = (value: unknown, fallback: number) =>
	typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;

const str = (value: unknown, fallback: string) => (typeof value === "string" && value ? value : fallback);

const toTime = (value: unknown) => {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value !== "string") return undefined;
	const parsed = Date.parse(value);
	return Number.isNaN(parsed) ? undefined : parsed;
};

const ingest = (correlator: Correlator, record: Record<string, unknown>) => {
	const lat = Number(record[correlator.latField]);
	const lon = Number(record[correlator.lonField]);
	const t = toTime(record[correlator.timeField]);
	const valid =
		t !== undefined && Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
	if (!valid) {
		correlator.rejected++;
		return undefined;
	}
	const sensor = record[correlator.sensorField];
	const obs: Observation = {
		lat,
		lon,
		t,
		id: randomUUID(),
		sensor: typeof sensor === "string" ? sensor : undefined,
	};
	correlator.ingested++;
	return correlate(correlator.tracks, obs, correlator, () => `${correlator.rid}.track.${correlator.tracks.length + 1}`)
		.id;
};

const describe = (correlator: Correlator) => ({
	rid: correlator.rid,
	name: correlator.name,
	streamViewRid: correlator.streamViewRid ?? null,
	maxDistanceMeters: correlator.maxDistanceMeters,
	maxGapSeconds: correlator.maxGapSeconds,
	maxSpeedMps: correlator.maxSpeedMps,
	latField: correlator.latField,
	lonField: correlator.lonField,
	timeField: correlator.timeField,
	sensorField: correlator.sensorField,
	createdAt: correlator.createdAt,
	observationCount: correlator.ingested,
	rejectedCount: correlator.rejected,
	trackCount: correlator.tracks.length,
});

const trackObject = (track: Track) => ({
	__apiName: "Track",
	__primaryKey: track.id,
	__rid: `ri.phonograph2-objects.main.object.${track.id}`,
	...trackSummary(track),
});

const create = async (body: Record<string, unknown>) => {
	const streamViewRid = typeof body.streamViewRid === "string" ? body.streamViewRid : undefined;
	const stream = streamViewRid ? streamByView(streamViewRid) : undefined;
	if (streamViewRid && !stream)
		return resourceNotFound("TrackCorrelation:StreamNotFound", { streamViewRid });
	if (stream) await assertAccess(stream.datasetRid, READ);
	const rid = `ri.track-correlation.main.correlator.${randomUUID()}`;
	const correlator: Correlator = {
		rid,
		ownerId: currentUser().id,
		name: str(body.name, "correlator"),
		streamViewRid,
		maxDistanceMeters: num(body.maxDistanceMeters, 500),
		maxGapSeconds: num(body.maxGapSeconds, 60),
		maxSpeedMps: num(body.maxSpeedMps, 0),
		latField: str(body.latField, "latitude"),
		lonField: str(body.lonField, "longitude"),
		timeField: str(body.timeField, "timestamp"),
		sensorField: str(body.sensorField, "sensor"),
		createdAt: new Date().toISOString(),
		ingested: 0,
		rejected: 0,
		tracks: [],
	};
	if (streamViewRid) {
		for (const partition of partitionIds(streamViewRid)) {
			let offset = 0;
			for (;;) {
				const batch = readRecords(streamViewRid, partition, offset, 1000);
				if (!batch.length) break;
				for (const record of batch) ingest(correlator, record.value);
				offset = batch[batch.length - 1].offset + 1;
			}
		}
		correlator.unsubscribe = subscribe(streamViewRid, (_partition, written) => {
			for (const record of written) ingest(correlator, record.value);
		});
	}
	correlators.set(rid, correlator);
	return json(describe(correlator));
};

const handle: Service["handle"] = async (ctx) => {
	if (!ctx.path.startsWith(prefix)) return undefined;
	const parts = ctx.path.slice(prefix.length).split("/").filter(Boolean).map(decodeURIComponent);
	if (parts[0] !== "correlators") return undefined;
	if (parts.length === 1 && ctx.method === "GET") return json({ data: [...correlators.values()].filter(visible).map(describe) });
	if (parts.length === 1 && ctx.method === "POST") return create(((await ctx.body()) ?? {}) as Record<string, unknown>);
	const found = correlators.get(parts[1]);
	const correlator = found && visible(found) ? found : undefined;
	if (!correlator) return resourceNotFound("TrackCorrelation:CorrelatorNotFound", { rid: parts[1] });
	if (parts.length === 2 && ctx.method === "GET") return json(describe(correlator));
	if (parts.length === 2 && ctx.method === "DELETE") {
		correlator.unsubscribe?.();
		correlators.delete(correlator.rid);
		return new Response(null, { status: 204 });
	}
	if (parts[2] === "observations" && parts.length === 3 && ctx.method === "POST") {
		const body = (await ctx.body()) as { observations?: unknown };
		if (!Array.isArray(body?.observations))
			return invalidArgument("TrackCorrelation:InvalidObservations", { message: "observations must be an array" });
		const trackIds = body.observations.map((item) =>
			typeof item === "object" && item ? (ingest(correlator, item as Record<string, unknown>) ?? null) : null,
		);
		return json({ trackIds, trackCount: correlator.tracks.length });
	}
	if (parts[2] !== "tracks" || ctx.method !== "GET") return undefined;
	if (parts.length === 3) {
		const pageSize = Math.min(1000, Math.max(1, Number(ctx.url.searchParams.get("pageSize")) || 100));
		const start = Number(ctx.url.searchParams.get("pageToken")) || 0;
		const data = correlator.tracks.slice(start, start + pageSize).map(trackObject);
		const next = start + pageSize;
		return json({
			data,
			totalCount: correlator.tracks.length,
			nextPageToken: next < correlator.tracks.length ? String(next) : null,
		});
	}
	const track = correlator.tracks.find((item) => item.id === parts[3]);
	if (!track) return resourceNotFound("TrackCorrelation:TrackNotFound", { trackId: parts[3] });
	if (parts.length === 4) return json(trackObject(track));
	if (parts[4] === "observations" && parts.length === 5)
		return json({
			data: track.points.map((point) => ({
				time: new Date(point.t).toISOString(),
				latitude: point.lat,
				longitude: point.lon,
				sensor: point.sensor ?? null,
			})),
		});
	if (parts[4] !== "timeseries" || parts.length !== 7 || parts[6] !== "points") return undefined;
	const points = trackSeries(track, parts[5]);
	if (!points) return resourceNotFound("TrackCorrelation:SeriesNotFound", { series: parts[5] });
	return json({ data: points });
};

const svc: Service = { name: "track-correlation", prefix, handle };
export default svc;
