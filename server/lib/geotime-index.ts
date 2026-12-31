import { pg } from "../db";
import { execute } from "../query/executor";
import { limit, scan } from "../query/plan";

export type Data = Record<string, unknown>;
export const record = (value: unknown): Data =>
	value && typeof value === "object" && !Array.isArray(value) ? value as Data : {};
export const text = (value: unknown) => typeof value === "string" ? value : "";
export type Observation = { trackId: string; latitude: number; longitude: number; timestamp: number };

export const readObservations = async (datasetRid: string, branch: string, config: Data = {}) => {
	const result = await execute(limit(scan(datasetRid), 100_001), { branchId: branch, maxRows: 0 });
	if (result.rows.length > 100_000) throw new RangeError("Geotime indexes support at most 100,000 rows");
	const index = (field: string, fallback: string) => result.columns.findIndex(({ name }) => name === (text(config[field]) || fallback));
	const track = index("trackIdColumn", "trackId");
	const lat = index("latitudeColumn", "latitude");
	const lon = index("longitudeColumn", "longitude");
	const time = index("timestampColumn", "timestamp");
	return result.rows.flatMap((row): Observation[] => {
		const trackId = String(row[track] ?? "");
		const latitude = Number(row[lat]);
		const longitude = Number(row[lon]);
		const raw = row[time];
		const timestamp = typeof raw === "number" ? raw : Date.parse(String(raw));
		return trackId && row[lat] != null && row[lon] != null && Number.isFinite(latitude) && Math.abs(latitude) <= 90 && Number.isFinite(longitude) && Math.abs(longitude) <= 180 && Number.isFinite(timestamp)
			? [{ trackId, latitude, longitude, timestamp }] : [];
	}).sort((a, b) => a.timestamp - b.timestamp || a.trackId.localeCompare(b.trackId));
};

export const buildGeotimeIndex = async (row: Data) => {
	const observations = await readObservations(text(row.dataset_rid), text(row.branch), record(row.configuration));
	await pg`update geotime_datasources set observations = ${observations}, built_at = now() where datasource_rid = ${text(row.datasource_rid)}`;
	return { observations, trackCount: new Set(observations.map(({ trackId }) => trackId)).size };
};
