import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { PNG } from "pngjs";

const require = createRequire(import.meta.url);
const packages = () => {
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
	{ name: "whole-source", x: 0, y: 0, width: 259, height: 42, threshold: 0.1 },
	{ name: "top-stroke", x: 91, y: 0, width: 130, height: 1, threshold: 0.1 },
	{ name: "left-stroke", x: 0, y: 6, width: 1, height: 30, threshold: 0.1 },
	{ name: "right-stroke", x: 258, y: 6, width: 1, height: 30, threshold: 0.1 },
	{ name: "bottom-stroke", x: 31, y: 41, width: 190, height: 1, threshold: 0.1 },
	{ name: "source-fill-right", x: 211, y: 29, width: 30, height: 8, threshold: 0.1 },
	{ name: "source-fill-right-strict", x: 211, y: 29, width: 30, height: 8, threshold: 0.02 },
	{ name: "source-fill-lower", x: 166, y: 31, width: 50, height: 6, threshold: 0.1 },
	{ name: "source-fill-lower-strict", x: 166, y: 31, width: 50, height: 6, threshold: 0.02 },
] as const;

export const compareVideoSourceState = (reference: PNG, actual: PNG) => {
	for (const image of [reference, actual]) {
		if (image.width !== 259 || image.height !== 42) throw new Error("Expected explicitly registered 259x42 source-card images; registration is not performed by this comparator");
		if (image.data.length !== image.width * image.height * 4) throw new Error("Expected complete RGBA source-card images");
	}
	const { PNG, pixelmatch } = packages();
	return regions.map((region) => {
		const { x, y, width, height, threshold } = region;
		const source = new PNG({ width, height });
		const rendered = new PNG({ width, height });
		PNG.bitblt(reference, source, x, y, width, height, 0, 0);
		PNG.bitblt(actual, rendered, x, y, width, height, 0, 0);
		const pixels = pixelmatch(source.data, rendered.data, null, width, height, { threshold });
		return { ...region, pixels, percent: (100 * pixels) / (width * height) };
	});
};

if (import.meta.main) {
	const [referencePath, actualPath] = process.argv.slice(2);
	if (!referencePath || !actualPath) throw new Error("Usage: bun scripts/footage/video-source-state-compare.ts registered-reference.png registered-actual.png");
	const { PNG } = packages();
	console.log(JSON.stringify(compareVideoSourceState(PNG.sync.read(readFileSync(referencePath)), PNG.sync.read(readFileSync(actualPath))), null, 2));
}
