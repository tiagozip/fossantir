import type { Projector } from "./map-view";
import type { Track } from "./gaia-tracks";

export type TrailPoint = { lon: number; lat: number; at: string };
export type Trails = Record<string, TrailPoint[]>;

export const trailLimit = 200;

export const recordTrails = (trails: Trails, tracks: Track[], keys: string[]): Trails => {
	if (!keys.length) return Object.keys(trails).length ? {} : trails;
	const kept = new Set(keys);
	let changed = false;
	const next: Trails = {};
	for (const key of Object.keys(trails)) {
		if (!kept.has(key)) {
			changed = true;
			continue;
		}
		next[key] = trails[key];
	}
	for (const track of tracks) {
		if (!kept.has(track.key)) continue;
		const history = next[track.key] ?? [];
		const last = history[history.length - 1];
		if (last && last.lon === track.lon && last.lat === track.lat) continue;
		changed = true;
		next[track.key] = [...history, { lon: track.lon, lat: track.lat, at: track.updatedAt }].slice(-trailLimit);
	}
	return changed ? next : trails;
};

export const trailCoordinates = (points: TrailPoint[] | undefined): [number, number][] => {
	if (!points) return [];
	const line: [number, number][] = [];
	for (const point of points) {
		if (!Number.isFinite(point.lon) || !Number.isFinite(point.lat)) continue;
		const previous = line[line.length - 1];
		if (previous && previous[0] === point.lon && previous[1] === point.lat) continue;
		line.push([point.lon, point.lat]);
	}
	return line;
};

export const toggleTrail = (keys: string[], key: string) => (keys.includes(key) ? keys.filter((item) => item !== key) : [...keys, key]);

export const trailPath = (p: Projector, points: TrailPoint[] | undefined) => {
	const line = trailCoordinates(points);
	if (line.length < 2) return undefined;
	const projected = line.map(([lon, lat]) => p.project(lon, lat));
	if (projected.some(([x, y]) => Number.isNaN(x) || Number.isNaN(y))) return undefined;
	return `M${projected.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join("L")}`;
};
