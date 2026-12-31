import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { PNG } from "pngjs";
import { regions } from "./video-frame-compare";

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

type Region = { name: string; x: number; y: number; width: number; height: number };

const luma = (image: PNG, x: number, y: number) => {
	const offset = (y * image.width + x) * 4;
	return 0.3 * image.data[offset] + 0.59 * image.data[offset + 1] + 0.11 * image.data[offset + 2];
};

export const compareVideoChrome = (reference: PNG, actual: PNG, selected: readonly Region[] = regions) => {
	for (const image of [reference, actual]) {
		if (image.width !== 1154 || image.height !== 644) throw new Error("Expected native 1154x644 Video frames");
	}
	const { pixelmatch } = packages();
	return selected.map((region) => {
		const sampleX = region.x + region.width - 3;
		const sampleY = region.y + Math.min(region.height - 2, 3);
		const backgrounds = [luma(reference, sampleX, sampleY), luma(actual, sampleX, sampleY)];
		const inked = (x: number, y: number) => {
			for (let dy = -2; dy <= 2; dy++) {
				for (let dx = -2; dx <= 2; dx++) {
					const px = x + dx;
					const py = y + dy;
					if (px < 0 || py < 0 || px >= reference.width || py >= reference.height) continue;
					if (Math.abs(luma(reference, px, py) - backgrounds[0]) > 10) return true;
					if (Math.abs(luma(actual, px, py) - backgrounds[1]) > 10) return true;
				}
			}
			return false;
		};
		const source = Buffer.alloc(region.width * region.height * 4, 255);
		const rendered = Buffer.alloc(region.width * region.height * 4, 255);
		let kept = 0;
		for (let y = 0; y < region.height; y++) {
			for (let x = 0; x < region.width; x++) {
				if (inked(region.x + x, region.y + y)) continue;
				const from = ((region.y + y) * reference.width + region.x + x) * 4;
				const to = (y * region.width + x) * 4;
				reference.data.copy(source, to, from, from + 4);
				actual.data.copy(rendered, to, from, from + 4);
				kept++;
			}
		}
		const pixels = kept === 0 ? 0 : pixelmatch(source, rendered, null, region.width, region.height, { threshold: 0.1 });
		return { name: region.name, kept, keptPercent: (100 * kept) / (region.width * region.height), pixels, percent: kept === 0 ? null : (100 * pixels) / kept };
	});
};

if (import.meta.main) {
	const [referencePath, actualPath, extra] = process.argv.slice(2);
	if (!referencePath || !actualPath || extra) throw new Error("Usage: bun scripts/footage/video-frame-chrome-mask.ts reference.png actual.png");
	const { PNG } = packages();
	console.log(JSON.stringify(compareVideoChrome(PNG.sync.read(readFileSync(referencePath)), PNG.sync.read(readFileSync(actualPath))), null, 2));
}
