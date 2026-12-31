import { expect, test } from "bun:test";
import { hitAnnotation } from "../../web/gotham/gaia-annotation-hit";
import type { MapAnnotation } from "../../web/gotham/gaia-content";

const point: MapAnnotation = { id: "point", kind: "point", coords: [[20, 20]], label: "Point", color: "orange" };
const line: MapAnnotation = { id: "line", kind: "line", coords: [[0, 0], [100, 0]], label: "Line", color: "orange" };
const polygon: MapAnnotation = { id: "polygon", kind: "polygon", coords: [[0, 0], [100, 0], [100, 100], [0, 100]], label: "Area", color: "orange" };
const project = (x: number, y: number): [number, number] => [x, y];

test("annotation hit testing follows projected geometry and topmost order", () => {
	expect(hitAnnotation([point], [26, 20], project)?.id).toBe("point");
	expect(hitAnnotation([point], [29, 20], project)).toBeUndefined();
	expect(hitAnnotation([line], [50, 5], project)?.id).toBe("line");
	expect(hitAnnotation([line], [50, 7], project)).toBeUndefined();
	expect(hitAnnotation([polygon], [50, 50], project)?.id).toBe("polygon");
	expect(hitAnnotation([polygon], [120, 50], project)).toBeUndefined();
	expect(hitAnnotation([polygon, point], [20, 20], project)?.id).toBe("point");
	expect(hitAnnotation([polygon], [50, 50], () => [Number.NaN, Number.NaN])).toBeUndefined();
});
