import { closeSync, fstatSync, lstatSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import type { PNG } from "pngjs";

const require = createRequire(import.meta.url);
const comparisonPackages = () => {
	try {
		const { PNG } = require("pngjs") as typeof import("pngjs");
		const imported = require("pixelmatch");
		const pixelmatch = (imported.default ?? imported) as typeof import("pixelmatch").default;
		return { PNG, pixelmatch };
	} catch {
		throw new Error("Install optional comparison packages with: bun add --no-save pixelmatch pngjs");
	}
};

export const regions = [
	{ name: "full", x: 0, y: 0, width: 1161, height: 653 },
	{ name: "header", x: 237, y: 74, width: 715, height: 60 },
	{ name: "left", x: 0, y: 74, width: 237, height: 556 },
	{ name: "canvas", x: 237, y: 134, width: 715, height: 496 },
	{ name: "path", x: 969, y: 134, width: 192, height: 496 },
	{ name: "right", x: 969, y: 74, width: 192, height: 576 },
	{ name: "footer", x: 969, y: 530, width: 192, height: 120 },
	{ name: "seam", x: 952, y: 300, width: 18, height: 200 },
	{ name: "canvas-flat", x: 500, y: 300, width: 200, height: 200 },
	{ name: "canvas-bottom", x: 237, y: 637, width: 715, height: 16 },
] as const;

export const chromeSurfaces = [
	{ name: "tree-pane", reference: { x: 42, y: 134 }, actual: { x: 1, y: 134 }, width: 192, height: 496 },
	{ name: "canvas-pane", reference: { x: 237, y: 134 }, actual: { x: 195, y: 134 }, width: 715, height: 496 },
	{ name: "path-pane", reference: { x: 969, y: 134 }, actual: { x: 969, y: 134 }, width: 192, height: 496 },
	{ name: "results-footer", reference: { x: 969, y: 530 }, actual: { x: 969, y: 530 }, width: 192, height: 120 },
] as const;

const lumaAt = (image: PNG, x: number, y: number) => {
	const offset = (y * image.width + x) * 4;
	return 0.3 * image.data[offset] + 0.59 * image.data[offset + 1] + 0.11 * image.data[offset + 2];
};

const paneBackground = (image: PNG, origin: { x: number; y: number }, width: number, height: number) => {
	const samples: number[] = [];
	for (let y = 3; y < height; y += 8) {
		for (let x = 3; x < width; x += 8) samples.push(lumaAt(image, origin.x + x, origin.y + y));
	}
	samples.sort((a, b) => a - b);
	return samples[Math.floor(samples.length / 2)];
};

export const compareExplorerChrome = (reference: PNG, actual: PNG) => {
	const { pixelmatch } = comparisonPackages();
	return chromeSurfaces.map(({ name, reference: from, actual: to, width, height }) => {
		const referenceBackground = paneBackground(reference, from, width, height);
		const actualBackground = paneBackground(actual, to, width, height);
		const inked = (x: number, y: number) => {
			for (let dy = -2; dy <= 2; dy++) {
				for (let dx = -2; dx <= 2; dx++) {
					const px = x + dx;
					const py = y + dy;
					if (px < 0 || py < 0 || px >= width || py >= height) continue;
					if (Math.abs(lumaAt(reference, from.x + px, from.y + py) - referenceBackground) > 10) return true;
					if (Math.abs(lumaAt(actual, to.x + px, to.y + py) - actualBackground) > 10) return true;
				}
			}
			return false;
		};
		const before = Buffer.alloc(width * height * 4, 255);
		const after = Buffer.alloc(width * height * 4, 255);
		let kept = 0;
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				if (inked(x, y)) continue;
				const source = ((from.y + y) * reference.width + from.x + x) * 4;
				const candidate = ((to.y + y) * actual.width + to.x + x) * 4;
				const target = (y * width + x) * 4;
				for (let channel = 0; channel < 4; channel++) {
					before[target + channel] = reference.data[source + channel];
					after[target + channel] = actual.data[candidate + channel];
				}
				kept++;
			}
		}
		const pixels = pixelmatch(before, after, undefined, width, height, { threshold: 0.1, includeAA: true });
		return { name, width, height, kept, pixels, percent: kept ? (pixels * 100) / kept : 0 };
	});
};

export const compareExplorerFrame = (reference: PNG, actual: PNG) => {
	for (const image of [reference, actual]) {
		if (image.width !== 1161 || image.height !== 653) throw new Error("Expected native 1161x653 Explorer frames; do not resize or silently register images");
		if (image.data.length !== image.width * image.height * 4) throw new Error("Expected complete RGBA Explorer frames");
	}
	const { PNG, pixelmatch } = comparisonPackages();
	return regions.map(({ name, x, y, width, height }) => {
		const before = new PNG({ width, height });
		const after = new PNG({ width, height });
		const diff = new PNG({ width, height });
		PNG.bitblt(reference, before, x, y, width, height, 0, 0);
		PNG.bitblt(actual, after, x, y, width, height, 0, 0);
		const pixels = pixelmatch(before.data, after.data, diff.data, width, height, { threshold: 0.1 });
		return { name, x, y, width, height, pixels, percent: (pixels * 100) / (width * height), diff };
	});
};

export const writeExplorerDiffs = (outputs: string[], images: Buffer[], write: (fd: number, data: Buffer) => void = (fd, data) => writeFileSync(fd, data)) => {
	if (outputs.length !== images.length) throw new Error("Explorer diff outputs and images must have equal length");
	const normalized = outputs.map((path) => resolve(path));
	if (new Set(normalized).size !== normalized.length) throw new Error("Explorer diff output paths must be unique");
	for (const path of normalized) {
		if (lstatSync(path, { throwIfNoEntry: false })) throw new Error(`Refusing to overwrite input or existing output: ${path}`);
	}
	const created: Array<{ path: string; dev: number; ino: number }> = [];
	try {
		for (const [index, path] of normalized.entries()) {
			const fd = openSync(path, "wx");
			try {
				const { dev, ino } = fstatSync(fd);
				created.push({ path, dev, ino });
				write(fd, images[index]);
			} finally {
				closeSync(fd);
			}
		}
	} catch (error) {
		const cleanupErrors: unknown[] = [];
		for (const { path, dev, ino } of created.reverse()) {
			try {
				const current = lstatSync(path, { throwIfNoEntry: false });
				if (current && current.dev === dev && current.ino === ino) unlinkSync(path);
			} catch (cleanupError) {
				cleanupErrors.push(cleanupError);
			}
		}
		if (cleanupErrors.length) throw new AggregateError([error, ...cleanupErrors], "Explorer diff write and rollback failed");
		throw error;
	}
};

if (import.meta.main) {
	const [referencePath, actualPath, outputPrefix] = process.argv.slice(2);
	if (!referencePath || !actualPath) throw new Error("Usage: bun scripts/footage/explorer-frame-compare.ts reference.png actual.png [diff-prefix]");
	const { PNG } = comparisonPackages();
	const result = compareExplorerFrame(PNG.sync.read(readFileSync(referencePath)), PNG.sync.read(readFileSync(actualPath)));
	if (outputPrefix) {
		writeExplorerDiffs(
			result.map(({ name }) => `${outputPrefix}-${name}.png`),
			result.map(({ diff }) => PNG.sync.write(diff)),
		);
	}
	console.log(JSON.stringify(result.map(({ diff: _, ...row }) => row), null, 2));
}
