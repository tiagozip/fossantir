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
	{ name: "full", x: 0, y: 0, width: 1154, height: 644 },
	{ name: "panel", x: 0, y: 32, width: 280, height: 612 },
	{ name: "panel-toolbar", x: 0, y: 32, width: 279, height: 32 },
	{ name: "context-boundary", x: 0, y: 60, width: 279, height: 28 },
	{ name: "stage-heading", x: 280, y: 32, width: 874, height: 32 },
	{ name: "picture", x: 280, y: 64, width: 874, height: 457 },
	{ name: "transport", x: 280, y: 521, width: 874, height: 28 },
	{ name: "timeline", x: 280, y: 549, width: 874, height: 95 },
	{ name: "ruler", x: 280, y: 549, width: 874, height: 27 },
	{ name: "markers", x: 280, y: 576, width: 874, height: 16 },
	{ name: "histogram", x: 280, y: 592, width: 874, height: 52 },
] as const;

export const chromeRegions = [
	{ name: "toolbar-fill", x: 70, y: 34, width: 19, height: 25 },
	{ name: "context-fill", x: 182, y: 65, width: 25, height: 17 },
	{ name: "panel-interior", x: 113, y: 474, width: 120, height: 90 },
	{ name: "panel-divider", x: 279, y: 330, width: 1, height: 170 },
	{ name: "transport-top", x: 280, y: 521, width: 874, height: 1 },
	{ name: "transport-fill", x: 395, y: 526, width: 85, height: 19 },
	{ name: "marker-fill", x: 460, y: 578, width: 54, height: 12 },
	{ name: "histogram-open-lane", x: 300, y: 594, width: 150, height: 10 },
	{ name: "histogram-footer", x: 360, y: 627, width: 160, height: 14 },
	{ name: "ruler-residual", x: 460, y: 561, width: 54, height: 13 },
] as const;

export const compareVideoFrame = (reference: PNG, actual: PNG, selected: readonly { name: string; x: number; y: number; width: number; height: number }[] = regions) => {
	for (const image of [reference, actual]) {
		if (image.width !== 1154 || image.height !== 644) throw new Error("Expected native 1154x644 Video frames; do not resize or silently register images");
		if (image.data.length !== image.width * image.height * 4) throw new Error("Expected complete RGBA Video frames");
	}
	const { PNG, pixelmatch } = packages();
	return selected.map(({ name, x, y, width, height }) => {
		const source = new PNG({ width, height });
		const rendered = new PNG({ width, height });
		PNG.bitblt(reference, source, x, y, width, height, 0, 0);
		PNG.bitblt(actual, rendered, x, y, width, height, 0, 0);
		const pixels = pixelmatch(source.data, rendered.data, null, width, height, { threshold: 0.1 });
		return { name, x, y, width, height, pixels, percent: (100 * pixels) / (width * height) };
	});
};

if (import.meta.main) {
	const args = process.argv.slice(2);
	const chrome = args[0] === "--chrome";
	const [referencePath, actualPath, extra] = chrome ? args.slice(1) : args;
	if (!referencePath || !actualPath || extra) throw new Error("Usage: bun scripts/footage/video-frame-compare.ts [--chrome] reference.png actual.png");
	const { PNG } = packages();
	console.log(JSON.stringify(compareVideoFrame(PNG.sync.read(readFileSync(referencePath)), PNG.sync.read(readFileSync(actualPath)), chrome ? chromeRegions : regions), null, 2));
}
