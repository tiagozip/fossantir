import { describe, expect, test } from "bun:test";
import {
	binarize,
	crop,
	decodeRaster,
	encodePng,
	fitWithin,
	grayscale,
	imageDimensions,
	rasterFormat,
	resample,
	rotate,
} from "../lib/raster";

const solid = (width: number, height: number, color: number[]) => {
	const rgba = new Uint8Array(width * height * 4);
	for (let index = 0; index < width * height; index++) rgba.set(color, index * 4);
	return { width, height, rgba };
};

const corners = (width: number, height: number) => {
	const rgba = new Uint8Array(width * height * 4);
	for (let row = 0; row < height; row++)
		for (let column = 0; column < width; column++) {
			const left = column < width / 2;
			const top = row < height / 2;
			const color = top ? (left ? [255, 0, 0, 255] : [0, 255, 0, 255]) : left ? [0, 0, 255, 255] : [255, 255, 0, 255];
			rgba.set(color, (row * width + column) * 4);
		}
	return { width, height, rgba };
};

const pixelAt = (raster: { width: number; rgba: Uint8Array }, x: number, y: number) =>
	[...raster.rgba.subarray((y * raster.width + x) * 4, (y * raster.width + x) * 4 + 4)];

describe("raster", () => {
	test("round-trips an rgba image through png", () => {
		const source = corners(16, 12);
		const bytes = encodePng(source.rgba, source.width, source.height);
		expect(rasterFormat(bytes)).toBe("png");
		expect(imageDimensions(bytes)).toEqual({ width: 16, height: 12 });
		const decoded = decodeRaster(bytes);
		expect(decoded?.width).toBe(16);
		expect(decoded?.height).toBe(12);
		expect([...(decoded?.rgba ?? [])]).toEqual([...source.rgba]);
	});

	test("decodes jpeg pixels with ffmpeg", () => {
		const source = corners(16, 12);
		const png = encodePng(source.rgba, source.width, source.height);
		const proc = Bun.spawnSync([
			"ffmpeg",
			"-v",
			"error",
			"-i",
			"pipe:0",
			"-frames:v",
			"1",
			"-f",
			"mjpeg",
			"pipe:1",
		], { stdin: png });
		expect(proc.exitCode).toBe(0);
		const jpeg = new Uint8Array(proc.stdout);
		expect(rasterFormat(jpeg)).toBe("jpg");
		expect(imageDimensions(jpeg)).toEqual({ width: 16, height: 12 });
		const decoded = decodeRaster(jpeg);
		expect(decoded?.width).toBe(16);
		expect(decoded?.height).toBe(12);
		const near = (x: number, y: number, color: number[]) => {
			const pixel = pixelAt(decoded as { width: number; rgba: Uint8Array }, x, y);
			for (const [channel, value] of color.entries())
				expect(Math.abs(pixel[channel] - value)).toBeLessThanOrEqual(2);
		};
		near(2, 2, [255, 0, 0]);
		near(13, 2, [0, 255, 0]);
	});

	test("sniffs dimensions of foreign formats without decoding", () => {
		const jpeg = new Uint8Array([
			0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x90, 0x02, 0x80, 0x03, 0x01,
			0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9,
		]);
		expect(rasterFormat(jpeg)).toBe("jpg");
		expect(imageDimensions(jpeg)).toEqual({ width: 640, height: 400 });
		const gif = new Uint8Array([
			0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x20, 0x00, 0x10, 0x00, 0x00, 0x00, 0x00,
		]);
		expect(rasterFormat(gif)).toBe("gif");
		expect(imageDimensions(gif)).toEqual({ width: 32, height: 16 });
	});

	test("returns undefined for non-images", () => {
		const text = new TextEncoder().encode("not an image at all");
		expect(rasterFormat(text)).toBeUndefined();
		expect(imageDimensions(text)).toBeUndefined();
		expect(decodeRaster(text)).toBeUndefined();
	});

	test("resamples to exact dimensions and preserves quadrant colours", () => {
		const scaled = resample(corners(64, 64), 8, 8);
		expect(scaled.width).toBe(8);
		expect(scaled.height).toBe(8);
		expect(pixelAt(scaled, 1, 1)).toEqual([255, 0, 0, 255]);
		expect(pixelAt(scaled, 6, 1)).toEqual([0, 255, 0, 255]);
		expect(pixelAt(scaled, 1, 6)).toEqual([0, 0, 255, 255]);
		expect(pixelAt(scaled, 6, 6)).toEqual([255, 255, 0, 255]);
	});

	test("fits within a bounding box preserving aspect ratio", () => {
		const fitted = fitWithin(solid(800, 200, [1, 2, 3, 255]), 100, 100);
		expect(fitted.width).toBe(100);
		expect(fitted.height).toBe(25);
		expect(fitWithin(solid(10, 10, [0, 0, 0, 255]), 100, 100).width).toBe(10);
	});

	test("crops to a window clamped at the edges", () => {
		const cropped = crop(corners(20, 20), 10, 10, 50, 50);
		expect(cropped.width).toBe(10);
		expect(cropped.height).toBe(10);
		expect(pixelAt(cropped, 0, 0)).toEqual([255, 255, 0, 255]);
	});

	test("rotates clockwise in quarter turns", () => {
		const source = corners(8, 4);
		const turned = rotate(source, 90);
		expect(turned.width).toBe(4);
		expect(turned.height).toBe(8);
		expect(pixelAt(turned, turned.width - 1, 0)).toEqual(pixelAt(source, 0, 0));
		expect(rotate(source, 180).width).toBe(8);
		expect(rotate(source, 270).width).toBe(4);
		expect(rotate(source, 0).width).toBe(8);
	});

	test("grayscales and binarizes", () => {
		const grayed = grayscale(solid(4, 4, [255, 0, 0, 255]));
		expect(pixelAt(grayed, 0, 0)[0]).toBe(pixelAt(grayed, 0, 0)[1]);
		const dark = binarize(solid(4, 4, [10, 10, 10, 255]));
		expect(pixelAt(dark, 0, 0)).toEqual([0, 0, 0, 255]);
		const light = binarize(solid(4, 4, [240, 240, 240, 255]));
		expect(pixelAt(light, 0, 0)).toEqual([255, 255, 255, 255]);
	});
});
