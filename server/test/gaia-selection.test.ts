import { expect, test } from "bun:test";
import { liveSelection } from "../../web/gotham/gaia-selection";

const pick = {
	id: "abc123",
	name: "Aircraft 123",
	props: { speed: 410, lat: 0, lon: 0, __apiName: "forged" },
	sourceId: "adsb-lol",
	source: "ADS-B",
	lon: 11.1,
	lat: 60.2,
};

test("live selection keeps stable identity, source, and picked coordinates", () => {
	expect(liveSelection(pick)).toEqual({
		speed: 410,
		lat: 60.2,
		lon: 11.1,
		__apiName: "live-source",
		__primaryKey: "abc123",
		__title: "Aircraft 123",
		__liveSourceId: "adsb-lol",
		__liveSourceName: "ADS-B",
	});
});

test("live selections do not derive identity from duplicate display names", () => {
	const first = liveSelection(pick);
	const second = liveSelection({ ...pick, id: "xyz789", sourceId: "source-b" });
	expect(second.__title).toBe(first.__title);
	expect(second.__primaryKey).not.toBe(first.__primaryKey);
	expect(second.__liveSourceId).not.toBe(first.__liveSourceId);
});
