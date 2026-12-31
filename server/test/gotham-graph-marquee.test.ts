import { expect, test } from "bun:test";
import { marqueeBounds, marqueeContains } from "../../web/gotham/graph-marquee";

test("marquee selects the same centers for a forward or backward drag", () => {
	const start = { x: 20, y: 75 };
	const end = { x: 82, y: 10 };
	const box = marqueeBounds(start, end);
	expect(box).toEqual(marqueeBounds(end, start));
	expect([start, end, { x: 60, y: 40 }, { x: 83, y: 40 }, { x: 40, y: 9 }].map((p) => marqueeContains(box, p))).toEqual([true, true, true, false, false]);
});
