import { expect, test } from "bun:test";
import { PNG } from "pngjs";
import { compareVideoChrome } from "../../scripts/footage/video-frame-chrome-mask";

const flat = (luma: number) => {
	const image = new PNG({ width: 1154, height: 644 });
	for (let i = 0; i < image.data.length; i += 4) {
		image.data[i] = luma;
		image.data[i + 1] = luma;
		image.data[i + 2] = luma;
		image.data[i + 3] = 255;
	}
	return image;
};

const region = [{ name: "box", x: 100, y: 100, width: 60, height: 20 }];

test("chrome mask ignores ink that differs between frames but scores the background", () => {
	const reference = flat(40);
	const actual = flat(40);
	for (let y = 105; y < 112; y++) {
		for (let x = 120; x < 130; x++) {
			const offset = (y * 1154 + x) * 4;
			actual.data[offset] = 220;
			actual.data[offset + 1] = 220;
			actual.data[offset + 2] = 220;
		}
	}
	const [masked] = compareVideoChrome(reference, actual, region);
	expect(masked.kept).toBeLessThan(60 * 20);
	expect(masked.kept).toBeGreaterThan(0);
	expect(masked.pixels).toBe(0);
});

test("chrome mask reports a background fill difference and rejects other sizes", () => {
	const [filled] = compareVideoChrome(flat(40), flat(70), region);
	expect(filled.keptPercent).toBe(100);
	expect(filled.percent).toBe(100);
	expect(() => compareVideoChrome(new PNG({ width: 10, height: 10 }), flat(40), region)).toThrow("1154x644");
});
