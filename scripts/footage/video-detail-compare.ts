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
	{ name: "tagging-contents", reference: [0, 88], actual: [0, 88], width: 280, height: 440, threshold: 0.1 },
	{ name: "qc-flat-fill", reference: [226, 375], actual: [229, 350], width: 24, height: 12, threshold: 0.1 },
	{ name: "link-flat-fill", reference: [226, 403], actual: [229, 381], width: 24, height: 12, threshold: 0.1 },
	{ name: "header-flat-fill", reference: [165, 180], actual: [165, 209], width: 60, height: 8, threshold: 0.1 },
	{ name: "header-flat-fill-strict", reference: [165, 180], actual: [165, 209], width: 60, height: 8, threshold: 0.02 },
] as const;

export const chromeRegions = [
	{ name: "source-fill", reference: [190, 119], actual: [190, 119], width: 48, height: 8, threshold: 0.1 },
	{ name: "header-fill", reference: [165, 180], actual: [165, 209], width: 60, height: 8, threshold: 0.02 },
	{ name: "body-fill", reference: [200, 270], actual: [200, 270], width: 48, height: 12, threshold: 0.1 },
	{ name: "qc-fill", reference: [230, 375], actual: [229, 369], width: 20, height: 12, threshold: 0.1 },
	{ name: "link-fill", reference: [240, 405], actual: [240, 398], width: 16, height: 10, threshold: 0.1 },
	{ name: "transport-fill", reference: [390, 522], actual: [390, 522], width: 100, height: 5, threshold: 0.1 },
] as const;

export const compareVideoDetail = (reference: PNG, actual: PNG, selectedRegions: readonly (typeof regions[number] | typeof chromeRegions[number])[] = regions) => {
	for (const image of [reference, actual]) {
		if (image.width !== 1154 || image.height !== 644) throw new Error("Expected native 1154x644 Video detail frames; do not resize or silently register images");
		if (image.data.length !== image.width * image.height * 4) throw new Error("Expected complete RGBA Video frames");
	}
	const { PNG, pixelmatch } = packages();
	return selectedRegions.map((region) => {
		const { width, height, threshold } = region;
		const source = new PNG({ width, height });
		const rendered = new PNG({ width, height });
		PNG.bitblt(reference, source, ...region.reference, width, height, 0, 0);
		PNG.bitblt(actual, rendered, ...region.actual, width, height, 0, 0);
		const pixels = pixelmatch(source.data, rendered.data, null, width, height, { threshold });
		return { ...region, pixels, percent: (100 * pixels) / (width * height) };
	});
};

if (import.meta.main) {
	const args = process.argv.slice(2);
	const chrome = args[0] === "--chrome";
	const [referencePath, actualPath] = chrome ? args.slice(1) : args;
	if (!referencePath || !actualPath) throw new Error("Usage: bun scripts/footage/video-detail-compare.ts [--chrome] reference.png actual.png");
	const { PNG } = packages();
	console.log(JSON.stringify(compareVideoDetail(PNG.sync.read(readFileSync(referencePath)), PNG.sync.read(readFileSync(actualPath)), chrome ? chromeRegions : regions), null, 2));
}
