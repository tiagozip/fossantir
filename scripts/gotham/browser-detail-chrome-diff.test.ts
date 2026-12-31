import { expect, test } from "bun:test";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";
import { detailChromeDiff } from "./browser-detail-chrome-diff";

test("compares Browser chrome after masking unlike ink and nearby antialiasing", () => {
	const reference = new PNG({ width: 80, height: 40, fill: true });
	const capture = new PNG({ width: 80, height: 40, fill: true });
	for (let i = 0; i < reference.data.length; i += 4) {
		reference.data.set([255, 255, 255, 255], i);
		capture.data.set([255, 255, 255, 255], i);
	}
	const paint = (image: PNG, x: number, y: number, color: [number, number, number, number]) => image.data.set(color, (y * image.width + x) * 4);
	for (let x = 10; x < 20; x++) paint(reference, x, 10, [10, 10, 10, 255]);
	for (let x = 35; x < 50; x++) paint(capture, x, 12, [30, 30, 30, 255]);
	const masked = detailChromeDiff(reference, capture, pixelmatch, [70, 30]);
	expect(masked.mismatched).toBe(0);
	expect(masked.kept).toBeGreaterThan(2500);
	paint(capture, 70, 20, [220, 220, 220, 255]);
	const darkPatch = detailChromeDiff(reference, capture, pixelmatch, [70, 30]);
	expect(darkPatch.mismatched).toBe(0);
	expect(darkPatch.kept).toBeLessThan(masked.kept);
	for (let i = 0; i < capture.data.length; i += 4) capture.data.set([215, 215, 215, 255], i);
	const differentBackground = detailChromeDiff(reference, capture, pixelmatch, [70, 30]);
	expect(differentBackground.mismatched).toBe(differentBackground.kept);
	expect(differentBackground.percent).toBe(100);
});

test("rejects mismatched crops and samples outside the surface", () => {
	const image = new PNG({ width: 2, height: 2 });
	expect(() => detailChromeDiff(image, new PNG({ width: 3, height: 2 }), pixelmatch, [0, 0])).toThrow();
	expect(() => detailChromeDiff(image, image, pixelmatch, [2, 0])).toThrow();
});
