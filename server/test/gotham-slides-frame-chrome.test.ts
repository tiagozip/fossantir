import { expect, test } from "bun:test";
import { chromeOnly, compareSlidesChrome } from "../../scripts/gotham/slides-frame-chrome";

const flat = (width: number, height: number, value: number) => ({ width, height, data: Buffer.alloc(width * height * 4, value) });

const paint = (image: { width: number; data: Buffer }, x: number, y: number, value: number) => {
	const offset = (y * image.width + x) * 4;
	image.data.fill(value, offset, offset + 3);
	image.data[offset + 3] = 255;
};

test("chrome mask drops pixels within two pixels of unlike content and keeps the rest", () => {
	const reference = flat(40, 40, 240);
	const candidate = flat(40, 40, 240);
	for (let i = 0; i < 4; i++) paint(reference, 10 + i, 10, 0);
	const { kept } = chromeOnly(reference, candidate, { name: "r", x: 0, y: 0, width: 40, height: 40 });
	expect(kept).toBe(40 * 40 - 8 * 5);
});

test("chrome comparison masks unlike content and rejects wrong sizes", async () => {
	const reference = flat(1157, 636, 240);
	const candidate = flat(1157, 636, 240);
	for (let y = 300; y < 310; y++) for (let x = 600; x < 610; x++) paint(candidate, x, y, 225);
	const [outline, , , stage] = await compareSlidesChrome(reference, candidate);
	expect(outline.mismatched).toBe(0);
	expect(stage.mismatched).toBe(0);
	expect(stage.kept).toBe(stage.total - 14 * 14);
	await expect(compareSlidesChrome(flat(10, 10, 0), flat(10, 10, 0))).rejects.toThrow("1157x636");
});
