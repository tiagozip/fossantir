import { expect, test } from "bun:test";
import { PNG } from "pngjs";
import { chromeOnly, compareWorkbenchChrome } from "./workbench-frame-chrome-diff";

const flat = (fill: number) => {
	const png = new PNG({ width: 60, height: 20 });
	for (let i = 0; i < png.data.length; i += 4) {
		png.data[i] = fill;
		png.data[i + 1] = fill;
		png.data[i + 2] = fill + 6;
		png.data[i + 3] = 255;
	}
	return png;
};

const paint = (png: PNG, x: number, y: number, value: number) => {
	const offset = (png.width * y + x) << 2;
	png.data[offset] = value;
	png.data[offset + 1] = value;
	png.data[offset + 2] = value;
};

test("workbench chrome comparison masks unlike ink and keeps surface paint", () => {
	const reference = flat(30);
	const candidate = flat(30);
	paint(reference, 10, 10, 250);
	paint(candidate, 30, 10, 250);
	const surface = [{ name: "band", x: 0, y: 0, width: 60, height: 20 }];
	const masked = chromeOnly(reference, candidate, surface[0]);
	expect(masked.kept).toBe(60 * 20 - 2 * 25);
	expect(compareWorkbenchChrome(reference, candidate, surface)[0].percent).toBe(0);
	const other = compareWorkbenchChrome(reference, flat(60), surface)[0];
	expect(other.mismatched).toBeGreaterThan(0);
	expect(other.percent).toBeGreaterThan(90);
});

test("workbench chrome comparison honours an explicit background sample", () => {
	const reference = flat(30);
	const candidate = flat(30);
	paint(reference, 57, 17, 250);
	const sampled = compareWorkbenchChrome(reference, candidate, [{ name: "band", x: 0, y: 0, width: 60, height: 20, sample: [5, 5] }])[0];
	expect(sampled.kept).toBe(60 * 20 - 25);
});
