import { expect, test } from "bun:test";
import { PNG } from "pngjs";
import { frameChromeDiff } from "./compare-browser-frame-chrome";

const paint = (image: PNG, value: number) => {
	for (let i = 0; i < image.data.length; i += 4) image.data.set([value, value, value, 255], i);
};
const pixel = (image: PNG, x: number, y: number, value: number) => image.data.set([value, value, value, 255], (y * image.width + x) * 4);
const region = { name: "fixture", x: 5, y: 4, width: 20, height: 12, sampleX: 8, sampleY: 7 };

test("Browser frame chrome diff masks unlike ink but retains like-for-like chrome", () => {
	const reference = new PNG({ width: 1171, height: 615 });
	const local = new PNG({ width: 1171, height: 647 });
	paint(reference, 240);
	paint(local, 240);
	pixel(reference, 12, 10, 20);
	pixel(local, 15, 42, 20);
	let result = frameChromeDiff(reference, local, region);
	expect(result.raw).toBe(2);
	expect(result.kept).toBe(200);
	expect(result.mismatched).toBe(0);
	paint(local, 190);
	pixel(local, 15, 42, 20);
	result = frameChromeDiff(reference, local, region);
	expect(result.mismatched).toBe(200);
	expect(result.percent).toBe(100);
});

test("Browser frame chrome diff requires an inside-surface sample and valid native dimensions", () => {
	const reference = new PNG({ width: 1171, height: 615 });
	const local = new PNG({ width: 1171, height: 615 });
	paint(reference, 255);
	paint(local, 255);
	expect(() => frameChromeDiff(reference, local, { ...region, sampleX: 4 })).toThrow("Invalid frame region or sample");
	expect(() => frameChromeDiff(new PNG({ width: 1, height: 1 }), local, region)).toThrow("Expected native Browser frame dimensions");
});
