import { describe, expect, test } from "bun:test";
import type { Obj } from "../../web/gotham/api";
import { mapWorkspaceObjects, railAfterObjectPick, sameMapObject } from "../../web/gotham/gaia-workspace";

describe("Gaia cross-app map selection", () => {
	test("reveals selection after choosing an object, but keeps other panels when the map is empty", () => {
		const object = { __apiName: "places", __primaryKey: "a" } as Obj;
		expect(railAfterObjectPick(object, "list")).toBe("selection");
		expect(railAfterObjectPick(object, "chat")).toBe("selection");
		expect(railAfterObjectPick(undefined, "list")).toBe("list");
	});
	test("keeps a layer row selected when a duplicate drop reloads its object", () => {
		const row = { __apiName: "cities", __primaryKey: "p1", name: "Paris" };
		expect(sameMapObject({ ...row, name: "Updated title" }, row)).toBe(true);
		expect(sameMapObject({ ...row, __apiName: "districts" }, row)).toBe(false);
		expect(sameMapObject({ ...row, __primaryKey: "p2" }, row)).toBe(false);
		expect(sameMapObject(undefined, row)).toBe(false);
	});
	test("loads geographic objects sent from Graph, preserving reference order", async () => {
		const loaded: string[] = [];
		const objects = await mapWorkspaceObjects(
			[{ type: "locations", pk: "a" }, { type: "locations", pk: "b" }],
			async (type, pk) => {
				loaded.push(`${type}/${pk}`);
				return { __apiName: type, __primaryKey: pk, lat: pk === "a" ? 37 : 38, lon: -122 } as Obj;
			},
		);
		expect(loaded).toEqual(["locations/a", "locations/b"]);
		expect(objects.map((obj) => obj.__primaryKey)).toEqual(["a", "b"]);
	});

	test("accepts a polygon without a separate latitude and longitude", async () => {
		const polygon: Obj = { __apiName: "regions", __primaryKey: "a", geometry: { type: "Polygon", coordinates: [[[4, 50], [6, 50], [5, 52], [4, 50]]] } };
		const objects = await mapWorkspaceObjects([{ type: "regions", pk: "a" }], async () => polygon);
		expect(objects).toEqual([polygon]);
	});

	test("skips inaccessible and ungeocoded objects without blocking the rest", async () => {
		const objects = await mapWorkspaceObjects(
			[{ type: "person", pk: "private" }, { type: "person", pk: "unlocated" }, { type: "places", pk: "valid" }],
			async (type, pk) => {
				if (pk === "private") throw new Error("Access denied");
				return { __apiName: type, __primaryKey: pk, lat: pk === "valid" ? 40 : undefined, lon: pk === "valid" ? 12 : undefined } as Obj;
			},
		);
		expect(objects.map((obj) => obj.__primaryKey)).toEqual(["valid"]);
	});
});
import { objectKey } from "../../web/gotham/gaia-dropped";
import { droppedObjectRefs, MAX_DROPPED_OBJECTS, unlockedMapLayerKeys, visibleLayerMembers } from "../../web/gotham/gaia-workspace";

describe("Gaia locked layer map membership", () => {
	test("blocks map interaction when every visible layer containing an object is locked, and prefers an unlocked duplicate membership", () => {
		const region = { __apiName: "regions", __primaryKey: "r1", name: "Survey boundary" } as Obj;
		const airport = { __apiName: "airports", __primaryKey: "AMS", name: "Amsterdam" } as Obj;
		const regionsLayer = { type: { apiName: "regions" }, visible: true, objects: [region] };
		const airportsLayer = { type: { apiName: "airports" }, visible: true, objects: [airport] };
		const droppedLayer = { type: { apiName: "$dropped" }, visible: true, objects: [airport] };
		const byType = new Map([
			["regions", regionsLayer],
			["airports", airportsLayer],
		]);
		const unlocked = visibleLayerMembers([regionsLayer, airportsLayer], byType, new Set());
		expect(unlockedMapLayerKeys(unlocked, new Set()).get(objectKey(region))).toBe("regions");
		expect(unlockedMapLayerKeys(unlocked, new Set(["regions"])).get(objectKey(region))).toBeUndefined();

		const lockedCatalogOnly = visibleLayerMembers([regionsLayer, airportsLayer, droppedLayer], byType, new Set(["airports"]));
		expect(unlockedMapLayerKeys(lockedCatalogOnly, new Set(["airports"])).get(objectKey(airport))).toBe("$dropped");

		const lockedBoth = visibleLayerMembers([regionsLayer, airportsLayer, droppedLayer], byType, new Set(["airports", "$dropped"]));
		expect(unlockedMapLayerKeys(lockedBoth, new Set(["airports", "$dropped"])).get(objectKey(airport))).toBeUndefined();
	});
});

describe("Gaia dropped object refs", () => {
	test("reads every line, skips duplicates and invalid entries, and caps the count", () => {
		const read = (line: string) => {
			const match = line.match(/^ok:(\w+)\/(\w+)$/);
			return match ? { type: match[1] as string, pk: match[2] as string } : undefined;
		};
		const refs = droppedObjectRefs("ok:a/1\nnot-a-ref\nok:a/1\nok:b/2", "http://x", read);
		expect(refs).toEqual([{ type: "a", pk: "1" }, { type: "b", pk: "2" }]);
		const many = Array.from({ length: MAX_DROPPED_OBJECTS + 10 }, (_, i) => `ok:a/${i}`).join("\n");
		expect(droppedObjectRefs(many, "http://x", read)).toHaveLength(MAX_DROPPED_OBJECTS);
	});
	test("empty input yields no refs", () => {
		expect(droppedObjectRefs("", "http://x", () => undefined)).toEqual([]);
	});
});
