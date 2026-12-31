import { describe, expect, test } from "bun:test";
import { addMapBookmark, readMapBookmarks } from "../../web/gotham/gaia-bookmarks";

describe("Gaia bookmarks", () => {
	test("loads legacy bookmarks with stable distinct identifiers", () => {
		const items = readMapBookmarks(JSON.stringify([{ name: "home", view: { lon: 3, lat: 40, zoom: 6 } }, { name: "home", view: { lon: 4, lat: 41, zoom: 6 } }]));
		expect(items.map((item) => item.id)).toEqual(["legacy-0", "legacy-1"]);
		expect(readMapBookmarks("broken json")).toEqual([]);
		expect(readMapBookmarks(JSON.stringify([{ name: "bad", view: { lon: "NaN", lat: 0, zoom: 5 } }]))).toEqual([]);
	});
	test("does not add the same camera position twice", () => {
		const view = { lon: 5, lat: 50, zoom: 4 };
		const one = addMapBookmark([], view);
		expect(one).toHaveLength(1);
		expect(addMapBookmark(one, view)).toBe(one);
		expect(addMapBookmark(one, { ...view, zoom: 5 })).toHaveLength(2);
	});
});
