import type { LiveData, LiveSource } from "./live";

export type Track = {
	key: string;
	name: string;
	type: string;
	source: string;
	sourceId: string;
	props: Record<string, unknown>;
	id: string;
	lon: number;
	lat: number;
	updatedAt: string;
	stale: boolean;
	staleAt?: number;
	properties: { label: string; value: string }[];
};

export const trackSources = (sources: LiveSource[]) => sources.filter((s) => !s.builtin && (s.kind === "csv" || s.kind === "geojson"));

export const collectTracks = (sources: LiveSource[], data: Record<string, LiveData>, now: number) => trackSources(sources).flatMap((source) => {
	const feed = data[source.id];
	return (feed?.features ?? []).flatMap((f): Track[] => {
		const coords = f.geometry.coordinates;
		if (f.geometry.type !== "Point" || !Array.isArray(coords) || !Number.isFinite(coords[0]) || !Number.isFinite(coords[1]) || Math.abs(coords[0]) > 180 || Math.abs(coords[1]) > 90) return [];
		const props = f.props ?? {};
		const stamp = props.updatedAt ?? props.updated_at ?? props.timestamp;
		const updatedAt = typeof stamp === "string" && Number.isFinite(Date.parse(stamp)) ? stamp : feed.fetchedAt;
		const properties = Object.entries(props).filter(([key, value]) => !/^(id|name|title|type|lat|lon|lng|latitude|longitude|updated_?at|timestamp)$/i.test(key) && ["number", "string", "boolean"].includes(typeof value)).slice(0, 4).map(([label, value]) => ({ label, value: String(value) }));
		return [{ key: JSON.stringify([source.id, f.id]), id: f.id, source: source.name, sourceId: source.id, props, name: f.name || f.id, type: String(props.type ?? source.name), lat: coords[1], lon: coords[0], updatedAt, stale: !!(feed.stale || feed.error) || !Number.isFinite(Date.parse(updatedAt)) || Date.parse(updatedAt) - now > Math.max(30, source.refreshSeconds * 2) * 1000 || now - Date.parse(updatedAt) > Math.max(30, source.refreshSeconds * 2) * 1000, staleAt: Number.isFinite(Date.parse(updatedAt)) ? Date.parse(updatedAt) + Math.max(30, source.refreshSeconds * 2) * 1000 : undefined, properties }];
	});
});
