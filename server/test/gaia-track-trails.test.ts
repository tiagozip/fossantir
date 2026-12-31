import { expect, test } from "bun:test";
import { recordTrails, toggleTrail, trailCoordinates, trailLimit } from "../../web/gotham/gaia-track-trails";
import type { Track } from "../../web/gotham/gaia-tracks";

const track = (id: string, lon: number, lat: number, at = "2026-11-26T12:00:00Z"): Track => ({ key: `["fleet","${id}"]`, id, source: "Fleet", sourceId: "fleet", props: {}, name: `Van ${id}`, type: "Van", lon, lat, updatedAt: at, stale: false, properties: [] });

test("trails grow only for shown tracks and only when the position changes", () => {
	const a = track("1", 5, 50);
	const b = track("2", 6, 51);
	let trails = recordTrails({}, [a, b], [a.key]);
	expect(Object.keys(trails)).toEqual([a.key]);
	expect(trails[a.key]).toHaveLength(1);
	expect(recordTrails(trails, [a, b], [a.key])).toBe(trails);
	trails = recordTrails(trails, [track("1", 5.1, 50.1, "2026-11-26T12:01:00Z"), b], [a.key]);
	expect(trailCoordinates(trails[a.key])).toEqual([[5, 50], [5.1, 50.1]]);
	trails = recordTrails(trails, [track("1", 5.1, 50.1, "2026-11-26T12:02:00Z")], [a.key]);
	expect(trails[a.key]).toHaveLength(2);
});

test("hiding a trail drops its history and clearing all keeps state stable", () => {
	const a = track("1", 5, 50);
	const b = track("2", 6, 51);
	const both = recordTrails({}, [a, b], [a.key, b.key]);
	const only = recordTrails(both, [a, b], [b.key]);
	expect(Object.keys(only)).toEqual([b.key]);
	const none = recordTrails(only, [a, b], []);
	expect(none).toEqual({});
	expect(recordTrails(none, [a, b], [])).toBe(none);
});

test("trail length is capped and invalid points are ignored", () => {
	let trails = {};
	const key = track("1", 0, 0).key;
	for (let i = 0; i < trailLimit + 25; i++) trails = recordTrails(trails, [track("1", i / 10, 1)], [key]);
	expect((trails as Record<string, unknown[]>)[key]).toHaveLength(trailLimit);
	expect(trailCoordinates([{ lon: Number.NaN, lat: 1, at: "" }, { lon: 1, lat: 1, at: "" }, { lon: 1, lat: 1, at: "" }])).toEqual([[1, 1]]);
	expect(trailCoordinates(undefined)).toEqual([]);
});

test("toggleTrail adds and removes a key", () => {
	expect(toggleTrail([], "a")).toEqual(["a"]);
	expect(toggleTrail(["a", "b"], "a")).toEqual(["b"]);
});
