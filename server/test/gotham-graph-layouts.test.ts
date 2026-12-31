import { expect, test } from "bun:test";
import { cartesianLayout, clusterLayout, gridLayout, hierarchyLayout, lineLayout, radialLayout } from "../../web/gotham/graph-layouts";

const node = (id: string, extra: Record<string, unknown> = {}) => ({ id, x: 7, y: 7, ...extra });
const at = <T extends { id: string }>(list: T[], id: string) => list.find((entry) => entry.id === id) as T & { x: number; y: number };

test("hierarchy puts roots first and children one level further, top to bottom or left to right", () => {
	const nodes = [node("a"), node("b"), node("c"), node("d")];
	const edges = [{ from: "a", to: "b" }, { from: "a", to: "c" }, { from: "b", to: "d" }];
	const down = hierarchyLayout(nodes, edges, false, false);
	expect(at(down, "a").y).toBeLessThan(at(down, "b").y);
	expect(at(down, "b").y).toBe(at(down, "c").y);
	expect(at(down, "d").y).toBeGreaterThan(at(down, "b").y);
	expect(at(down, "b").x).not.toBe(at(down, "c").x);
	const across = hierarchyLayout(nodes, edges, true, false);
	expect(at(across, "a").x).toBeLessThan(at(across, "b").x);
	expect(at(across, "b").x).toBe(at(across, "c").x);
	const reversed = hierarchyLayout(nodes, edges, false, true);
	expect(at(reversed, "a").y).toBeGreaterThan(at(reversed, "b").y);
	const rooted = hierarchyLayout(nodes, edges, false, false, "d");
	expect(at(rooted, "d").y).toBeLessThan(at(rooted, "b").y);
	expect(at(rooted, "b").y).toBeLessThan(at(rooted, "a").y);
});

test("hierarchy places nodes with no links on their own level instead of dropping them", () => {
	const placed = hierarchyLayout([node("a"), node("b"), node("lonely")], [{ from: "a", to: "b" }], false, false);
	expect(placed).toHaveLength(3);
	expect(new Set(placed.map((entry) => `${entry.x},${entry.y}`)).size).toBe(3);
});

test("row and column layouts order by a property, with missing values first ascending and last descending", () => {
	const nodes = [node("a", { v: 30 }), node("b", { v: 10 }), node("c"), node("d", { v: 20 })];
	const order = (entry: { v?: number }) => entry.v;
	const row = lineLayout(nodes, false, order, false);
	expect(row.every((entry) => entry.y === 0)).toBe(true);
	expect(row.slice().sort((p, q) => p.x - q.x).map((entry) => entry.id)).toEqual(["c", "b", "d", "a"]);
	const reversed = lineLayout(nodes, true, order, true);
	expect(reversed.every((entry) => entry.x === 0)).toBe(true);
	expect(reversed.slice().sort((p, q) => p.y - q.y).map((entry) => entry.id)).toEqual(["a", "d", "b", "c"]);
	const text = lineLayout([node("x", { v: "pear" }), node("y", { v: "apple" })], false, order as never, false);
	expect(text.slice().sort((p, q) => p.x - q.x).map((entry) => entry.id)).toEqual(["y", "x"]);
});

test("radial centers the chosen node and spaces the rest on one ring", () => {
	const nodes = [node("a"), node("b"), node("c"), node("d")];
	const placed = radialLayout(nodes, "c");
	expect(at(placed, "c")).toMatchObject({ x: 0, y: 0 });
	const radii = ["a", "b", "d"].map((id) => Math.round(Math.hypot(at(placed, id).x, at(placed, id).y)));
	expect(new Set(radii).size).toBe(1);
	expect(radii[0]).toBeGreaterThanOrEqual(140);
	expect(at(radialLayout(nodes, undefined), "a")).toMatchObject({ x: 0, y: 0 });
	expect(radialLayout([], undefined)).toEqual([]);
	const tight = Math.hypot(at(radialLayout(Array.from({ length: 30 }, (_, i) => node(`n${i}`)), "n0", 1), "n1").x, at(radialLayout(Array.from({ length: 30 }, (_, i) => node(`n${i}`)), "n0", 1), "n1").y);
	const loose = Math.hypot(at(radialLayout(Array.from({ length: 30 }, (_, i) => node(`n${i}`)), "n0", 5), "n1").x, at(radialLayout(Array.from({ length: 30 }, (_, i) => node(`n${i}`)), "n0", 5), "n1").y);
	expect(loose).toBeLessThan(tight);
});

test("cluster groups nodes by a key and keeps each group together, apart from the others", () => {
	const nodes = [node("a", { g: "X" }), node("b", { g: "Y" }), node("c", { g: "X" }), node("d", { g: "" }), node("e", { g: "Y" })];
	const placed = clusterLayout(nodes, (entry) => (entry as unknown as { g: string }).g);
	const center = (ids: string[]) => ({ x: ids.reduce((sum, id) => sum + at(placed, id).x, 0) / ids.length, y: ids.reduce((sum, id) => sum + at(placed, id).y, 0) / ids.length });
	const spread = (ids: string[]) => Math.max(...ids.flatMap((a) => ids.map((b) => Math.hypot(at(placed, a).x - at(placed, b).x, at(placed, a).y - at(placed, b).y))));
	expect(spread(["a", "c"])).toBeLessThan(200);
	expect(spread(["b", "e"])).toBeLessThan(200);
	const [x, y, other] = [center(["a", "c"]), center(["b", "e"]), center(["d"])];
	expect(Math.hypot(x.x - y.x, x.y - y.y)).toBeGreaterThan(300);
	expect(Math.hypot(x.x - other.x, x.y - other.y)).toBeGreaterThan(300);
	expect(new Set(placed.map((entry) => `${entry.x},${entry.y}`)).size).toBe(5);
	const single = clusterLayout([node("a"), node("b")], () => "same");
	expect(new Set(single.map((entry) => `${entry.x},${entry.y}`)).size).toBe(2);
});

test("cartesian scales numeric x and y properties into the viewport and leaves nodes without them in place", () => {
	const nodes = [node("a", { px: 0, py: 0 }), node("b", { px: 10, py: 100 }), node("c", { px: 5, py: 50 }), node("d")];
	const xOf = (entry: { px?: number }) => entry.px;
	const yOf = (entry: { py?: number }) => entry.py;
	const placed = cartesianLayout(nodes, xOf, yOf, 900, 600);
	expect(at(placed, "a")).toMatchObject({ x: -450, y: 300 });
	expect(at(placed, "b")).toMatchObject({ x: 450, y: -300 });
	expect(at(placed, "c").x).toBeCloseTo(0);
	expect(at(placed, "c").y).toBeCloseTo(0);
	expect(at(placed, "d")).toMatchObject({ x: 7, y: 7 });
	const flipped = cartesianLayout(nodes, xOf, yOf, 900, 600, true);
	expect(at(flipped, "a")).toMatchObject({ x: 450, y: -300 });
	const onlyX = cartesianLayout([node("a", { px: 1 }), node("b", { px: 3 })], xOf, () => undefined, 200, 200);
	expect(onlyX.map((entry) => entry.x)).toEqual([-100, 100]);
	expect(onlyX.map((entry) => entry.y)).toEqual([7, 7]);
	expect(cartesianLayout([node("a")], () => undefined, () => undefined)).toEqual([node("a")]);
});

test("grid staggers odd rows and honours a fixed row or column count", () => {
	const nodes = ["a", "b", "c", "d", "e", "f", "g"].map((id) => node(id));
	const square = gridLayout(nodes, false);
	expect(new Set(square.map((entry) => entry.x)).size).toBe(3);
	expect(new Set(square.map((entry) => entry.y)).size).toBe(3);
	const staggered = gridLayout(nodes, true);
	expect(at(staggered, "a").x).toBe(0);
	expect(at(staggered, "d").x - at(staggered, "a").x).toBe(90);
	expect(at(staggered, "d").y).toBeGreaterThan(at(staggered, "a").y);
	expect(at(staggered, "g").x).toBe(at(staggered, "a").x);
	const columns = gridLayout(nodes, false, { columns: 2 });
	expect(new Set(columns.map((entry) => entry.x)).size).toBe(2);
	expect(new Set(columns.map((entry) => entry.y)).size).toBe(4);
	const rows = gridLayout(nodes, false, { rows: 2 });
	expect(new Set(rows.map((entry) => entry.y)).size).toBe(2);
	expect(new Set(rows.map((entry) => entry.x)).size).toBe(4);
	const single = gridLayout(nodes, false, { rows: 1 });
	expect(new Set(single.map((entry) => entry.y))).toEqual(new Set([0]));
});
