import { expect, test } from "bun:test";
import { collectTracks } from "../../web/gotham/gaia-tracks";
import type { LiveData, LiveSource } from "../../web/gotham/live";

const now = Date.parse("2026-11-26T12:00:00Z");
const source: LiveSource = { id: "fleet", name: "Delivery fleet", kind: "csv", refreshSeconds: 10, color: "blue", icon: "truck", builtin: false };
const feed: LiveData = { id: source.id, kind: "csv", fetchedAt: new Date(now).toISOString(), features: [{ id: "7", name: "Van 7", source: source.id, props: { type: "Van", route: "North", updated_at: "2026-11-26T11:45:00Z" }, geometry: { type: "Point", coordinates: [-71, 42] } }] };

test("follow keeps the source and feature identity as new positions arrive", () => {
	const [first] = collectTracks([source], { fleet: feed }, now);
	const moved = { ...feed, features: feed.features?.map((f) => ({ ...f, geometry: { type: "Point", coordinates: [-72, 43] } })) };
	const [next] = collectTracks([source], { fleet: moved }, now);
	expect(next.key).toBe(first.key);
	expect(next.lon).toBe(-72);
	expect(next.properties).toEqual([{ label: "route", value: "North" }]);
	expect(next.stale).toBe(true);
	expect(collectTracks([{ ...source, id: "other" }], { other: moved }, now)[0].key).not.toBe(first.key);
});

test("track identity keeps source and feature parts unambiguous", () => {
	const firstSource = { ...source, id: "fleet:west" };
	const secondSource = { ...source, id: "fleet" };
	const makeFeed = (id: string, featureId: string) => ({ ...feed, id, features: feed.features?.map((feature) => ({ ...feature, id: featureId, source: id })) });
	const tracks = collectTracks([firstSource, secondSource], { "fleet:west": makeFeed("fleet:west", "van"), fleet: makeFeed("fleet", "west:van") }, now);
	expect(tracks.map((track) => track.key)).toEqual(['["fleet:west","van"]', '["fleet","west:van"]']);
	expect(new Set(tracks.map((track) => track.key)).size).toBe(2);
});

test("future and invalid timestamps use a bounded freshness window",  () => {
	const withTimestamp = (stamp: string) => ({ ...feed, features: feed.features?.map((f) => ({ ...f, props: { ...f.props, updated_at: stamp } })) });
	const at = (stamp: string) => collectTracks([source], { fleet: withTimestamp(stamp) }, now)[0];
	expect(at("2026-11-26T12:00:30Z").stale).toBe(false);
	expect(at("2026-11-26T12:00:31Z").stale).toBe(true);
	expect(at("not-a-date").stale).toBe(false);
	expect(at("2099-01-01T00:00:00Z").stale).toBe(true);
	const brokenFeed = { ...feed, fetchedAt: "not-a-date", features: feed.features?.map((f) => ({ ...f, props: {} })) };
	expect(collectTracks([source], { fleet: brokenFeed }, now)[0].stale).toBe(true);
});

test("omit inactive sources, non-point features and built-in feeds", () => {
	expect(collectTracks([], { fleet: feed }, now)).toEqual([]);
	expect(collectTracks([{ ...source, builtin: true }], { fleet: feed }, now)).toEqual([]);
	expect(collectTracks([source], { fleet: { ...feed, features: feed.features?.map((f) => ({ ...f, geometry: { type: "LineString", coordinates: [] } })) } }, now)).toEqual([]);
	expect(collectTracks([source], { fleet: { ...feed, features: feed.features?.map((f) => ({ ...f, geometry: { type: "Point", coordinates: [181, 42] } })) } }, now)).toEqual([]);
	expect(collectTracks([source], { fleet: { ...feed, features: feed.features?.map((f) => ({ ...f, geometry: { type: "Point", coordinates: [-71, 91] } })) } }, now)).toEqual([]);
});
