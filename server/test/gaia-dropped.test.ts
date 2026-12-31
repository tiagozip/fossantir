import { describe, expect, test } from "bun:test";
import type { Obj } from "../../web/gotham/api";
import { addDroppedMembers, type DroppedLayer, objectKey, restoreDroppedLayer } from "../../web/gotham/gaia-dropped";

const date = new Date(2026, 10, 21, 13, 24, 56);
const object = (type: string, pk: string, title?: string): Obj => ({ __apiName: type, __primaryKey: pk, __title: title });

const savedLayer: DroppedLayer = { name: "Saved drop", visible: false, members: [{ type: "Place", pk: "1" }] };

describe("Gaia dropped layers", () => {
	test("keys encode the type and string primary key as a tuple", () => {
		const numericKey = { __apiName: "Place", __primaryKey: 1 } as unknown as Obj;
		expect(objectKey(numericKey)).toBe(JSON.stringify(["Place", "1"]));
		expect(objectKey(object("A/B", "C"))).not.toBe(objectKey(object("A", "B/C")));
	});

	test("rejects malformed saved layers", () => {
		for (const value of [undefined, null, [], {}, { ...savedLayer, name: " " }, { ...savedLayer, visible: "false" }, { ...savedLayer, members: {} }]) {
			expect(restoreDroppedLayer(value)).toBeUndefined();
		}
	});

	test("restores only valid distinct references in order and preserves hidden visibility", () => {
		const value = JSON.parse(JSON.stringify({ ...savedLayer, members: [
			{ type: "Places", pk: "C", ignored: true }, null, { type: "Places" }, { type: "Places", pk: "C" },
			{ type: "A", pk: "B/C" }, { type: "A", pk: 7 }, { type: "", pk: "7" },
			{ type: "../invalid", pk: "C" }, { type: "Places", pk: ".." },
		] }));
		expect(restoreDroppedLayer(value)).toEqual({ ...savedLayer, members: [{ type: "Places", pk: "C" }, { type: "A", pk: "B/C" }] });
	});

	test("creates a visible layer with a locale timestamp and one reference per object", () => {
		const result = addDroppedMembers(undefined, [object("Place", "1"), object("Place", "1", "Updated"), object("Road", "1")], date);
		expect(result).toEqual({
			name: `Dropped Object Layer ${date.toLocaleDateString()} ${date.toLocaleTimeString()}`,
			visible: true,
			members: [{ type: "Place", pk: "1" }, { type: "Road", pk: "1" }],
		});
		expect(restoreDroppedLayer(JSON.parse(JSON.stringify(result)))).toEqual(result);
	});

	test("returns the original layer unchanged if there are no new references", () => {
		expect(addDroppedMembers(undefined, [], date)).toBeUndefined();
		expect(addDroppedMembers(savedLayer, [], date)).toBe(savedLayer);
		expect(addDroppedMembers(savedLayer, [object("Place", "1", "Updated")], date)).toBe(savedLayer);
	});

	test("appends new references and shows an existing layer without mutating it", () => {
		const result = addDroppedMembers(savedLayer, [object("Place", "1"), object("Place", "2"), object("Place", "2")], date);
		expect(result).toEqual({
			name: savedLayer.name,
			visible: true,
			members: [{ type: "Place", pk: "1" }, { type: "Place", pk: "2" }],
		});
		expect(savedLayer).toEqual({ name: "Saved drop", visible: false, members: [{ type: "Place", pk: "1" }] });
	});
});
