export type Observation = {
	lat: number;
	lon: number;
	t: number;
	sensor?: string;
	id: string;
};

export type Track = {
	id: string;
	points: Observation[];
};

export type CorrelatorConfig = {
	maxDistanceMeters: number;
	maxGapSeconds: number;
	maxSpeedMps: number;
};

const EARTH_RADIUS = 6_371_008.8;
const rad = (deg: number) => (deg * Math.PI) / 180;

export const haversine = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
	const dLat = rad(b.lat - a.lat);
	const dLon = rad(b.lon - a.lon);
	const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
	return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
};

const nearestInTime = (track: Track, t: number) => {
	let best = track.points[0];
	for (const point of track.points) if (Math.abs(point.t - t) < Math.abs(best.t - t)) best = point;
	return best;
};

export const correlate = (tracks: Track[], obs: Observation, config: CorrelatorConfig, newId: () => string) => {
	let chosen: Track | undefined;
	let chosenDistance = Number.POSITIVE_INFINITY;
	for (const track of tracks) {
		const anchor = nearestInTime(track, obs.t);
		const dt = Math.abs(obs.t - anchor.t) / 1000;
		if (dt > config.maxGapSeconds) continue;
		const distance = haversine(anchor, obs);
		if (distance > config.maxDistanceMeters + config.maxSpeedMps * dt) continue;
		if (distance >= chosenDistance) continue;
		chosen = track;
		chosenDistance = distance;
	}
	if (!chosen) {
		const track = { id: newId(), points: [obs] };
		tracks.push(track);
		return track;
	}
	const at = chosen.points.findIndex((point) => point.t > obs.t);
	if (at < 0) chosen.points.push(obs);
	else chosen.points.splice(at, 0, obs);
	return chosen;
};

export const trackSummary = (track: Track) => {
	const first = track.points[0];
	const last = track.points[track.points.length - 1];
	let distance = 0;
	for (let i = 1; i < track.points.length; i++) distance += haversine(track.points[i - 1], track.points[i]);
	const seconds = (last.t - first.t) / 1000;
	return {
		trackId: track.id,
		firstSeen: new Date(first.t).toISOString(),
		lastSeen: new Date(last.t).toISOString(),
		pointCount: track.points.length,
		lastLatitude: last.lat,
		lastLongitude: last.lon,
		distanceMeters: Math.round(distance * 100) / 100,
		averageSpeedMps: seconds > 0 ? Math.round((distance / seconds) * 100) / 100 : 0,
		sensors: [...new Set(track.points.flatMap((point) => (point.sensor ? [point.sensor] : [])))].sort(),
	};
};

export const trackSeries = (track: Track, series: string) => {
	if (series === "latitude") return track.points.map((point) => ({ time: new Date(point.t).toISOString(), value: point.lat }));
	if (series === "longitude") return track.points.map((point) => ({ time: new Date(point.t).toISOString(), value: point.lon }));
	if (series !== "speed") return undefined;
	return track.points.slice(1).map((point, i) => {
		const prev = track.points[i];
		const dt = (point.t - prev.t) / 1000;
		return { time: new Date(point.t).toISOString(), value: dt > 0 ? haversine(prev, point) / dt : 0 };
	});
};
