import { expect, test } from "bun:test";
import { chromeOnlyMenuDiff } from "../../scripts/gotham/browser-menu-chrome-diff";

const pixel = await import("pixelmatch").catch(() => undefined);

const flatImage = (width: number, height: number, color: [number, number, number]) => {
	const data = Buffer.alloc(width * height * 4);
	for (let i = 0; i < data.length; i += 4) {
		data[i] = color[0];
		data[i + 1] = color[1];
		data[i + 2] = color[2];
		data[i + 3] = 255;
	}
	return { width, height, data };
};

const paintText = (image: { width: number; height: number; data: Buffer }, x: number, y: number, w: number, h: number, color: [number, number, number]) => {
	for (let row = y; row < y + h; row++) {
		for (let col = x; col < x + w; col++) {
			const i = (row * image.width + col) * 4;
			image.data[i] = color[0];
			image.data[i + 1] = color[1];
			image.data[i + 2] = color[2];
		}
	}
};

test.skipIf(!pixel)("the chrome-only menu comparator masks text and matches identical flat fill", async () => {
	if (!pixel) throw new Error("pixelmatch unavailable");
	const reference = flatImage(159, 116, [56, 60, 71]);
	const capture = flatImage(159, 116, [56, 60, 71]);
	paintText(reference, 10, 10, 40, 8, [230, 230, 230]);
	paintText(capture, 90, 50, 30, 8, [230, 230, 230]);
	const result = await chromeOnlyMenuDiff(reference, capture, pixel.default);
	expect(result.mismatched).toBe(0);
	expect(result.percent).toBe(0);
	expect(result.kept).toBeGreaterThan(0);
	expect(result.kept).toBeLessThan(159 * 116);
});

test.skipIf(!pixel)("the chrome-only menu comparator still reports a real chrome mismatch", async () => {
	if (!pixel) throw new Error("pixelmatch unavailable");
	const reference = flatImage(159, 116, [56, 60, 71]);
	const capture = flatImage(159, 116, [120, 60, 71]);
	const result = await chromeOnlyMenuDiff(reference, capture, pixel.default);
	expect(result.mismatched).toBeGreaterThan(0);
	expect(result.percent).toBeGreaterThan(0);
});
