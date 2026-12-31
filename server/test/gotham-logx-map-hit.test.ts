import { expect, test } from "bun:test";
import { closestMapHit } from "../../web/gotham/logx-map-hit";

test("closest map hit selects the nearest store or transit marker inside its radius", () => {
	const markers = [
		{ kind: "store", id: "west", x: 100, y: 100, radius: 12 },
		{ kind: "transit", id: "order-7", x: 109, y: 100, radius: 10 },
	];

	expect(closestMapHit(markers, 108, 100)?.id).toBe("order-7");
	expect(closestMapHit(markers, 95, 100)?.id).toBe("west");
	expect(closestMapHit(markers, 130, 100)).toBeUndefined();
});

test("invalid projected points never intercept a map click", () => {
	const markers = [
		{ id: "invalid", x: NaN, y: 100, radius: 12 },
		{ id: "visible", x: 100, y: 100, radius: 12 },
	];
	expect(closestMapHit(markers, 100, 100)?.id).toBe("visible");
	expect(closestMapHit(markers, NaN, 100)).toBeUndefined();
	expect(closestMapHit([{ id: "invalid-radius", x: 100, y: 100, radius: NaN }], 100, 100)).toBeUndefined();
});
