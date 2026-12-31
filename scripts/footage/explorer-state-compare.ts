import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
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

type Point = { x: number; y: number };
type Image = { width: number; height: number; data: Uint8Array };

export const stateDirectRegions = [
	{ name: "selected-row", reference: { x: 46, y: 235 }, actual: { x: 6, y: 118 }, width: 182, height: 17 },
	{ name: "selected-fill", reference: { x: 145, y: 240 }, actual: { x: 105, y: 123 }, width: 25, height: 6 },
	{ name: "selected-row-top-edge", reference: { x: 50, y: 235 }, actual: { x: 9, y: 118 }, width: 175, height: 1 },
] as const;

export const stateChromeSurfaces = [
	{ name: "selected-row-chrome", reference: { x: 46, y: 235 }, actual: { x: 6, y: 118 }, sample: { x: 100, y: 6 }, width: 182, height: 16 },
	{ name: "active-step-chrome", reference: { x: 980, y: 349 }, actual: { x: 980, y: 124 }, sample: { x: 168, y: 73 }, width: 172, height: 77 },
	{ name: "filter-header-chrome", reference: { x: 969, y: 145 }, actual: { x: 969, y: 89 }, sample: { x: 188, y: 3 }, width: 192, height: 36 },
] as const;

const validate = (image: Image, label: string) => {
	if (image.width !== 1161 || image.height !== 653) throw new Error(`Expected native 1161x653 ${label} Explorer frame`);
	if (image.data.length !== image.width * image.height * 4) throw new Error(`Expected complete RGBA ${label} Explorer frame`);
};

const lumaAt = (image: Image, x: number, y: number) => {
	const offset = (y * image.width + x) * 4;
	return 0.3 * image.data[offset] + 0.59 * image.data[offset + 1] + 0.11 * image.data[offset + 2];
};

const copyRegion = (source: Image, origin: Point, width: number, height: number) => {
	const out = Buffer.alloc(width * height * 4);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const from = ((origin.y + y) * source.width + origin.x + x) * 4;
			const to = (y * width + x) * 4;
			for (let ch = 0; ch < 4; ch++) out[to + ch] = source.data[from + ch];
		}
	}
	return out;
};

export const compareExplorerStateDirect = (reference: Image, actual: Image) => {
	validate(reference, "reference");
	validate(actual, "actual");
	const { pixelmatch } = comparisonPackages();
	return stateDirectRegions.map(({ name, reference: from, actual: to, width, height }) => {
		const before = copyRegion(reference, from, width, height);
		const after = copyRegion(actual, to, width, height);
		const pixels = pixelmatch(before, after, undefined, width, height, { threshold: 0.1, includeAA: height === 1 });
		return { name, width, height, pixels, percent: (pixels * 100) / (width * height) };
	});
};

export const compareExplorerStateChrome = (reference: Image, actual: Image, activeOffsetY = 0) => {
	validate(reference, "reference");
	validate(actual, "actual");
	const { pixelmatch } = comparisonPackages();
	return stateChromeSurfaces.map(({ name, reference: from, actual: baseTo, sample, width, height }) => {
		const to = name === "active-step-chrome" ? { x: baseTo.x, y: baseTo.y + activeOffsetY } : baseTo;
		if (to.y < 0 || to.y + height > actual.height) throw new Error(`${name} exceeds actual frame bounds`);
		const referenceBg = lumaAt(reference, from.x + sample.x, from.y + sample.y);
		const actualBg = lumaAt(actual, to.x + sample.x, to.y + sample.y);
		const inked = (x: number, y: number) => {
			for (let dy = -2; dy <= 2; dy++) {
				for (let dx = -2; dx <= 2; dx++) {
					const px = x + dx;
					const py = y + dy;
					if (px < 0 || py < 0 || px >= width || py >= height) continue;
					if (Math.abs(lumaAt(reference, from.x + px, from.y + py) - referenceBg) > 10) return true;
					if (Math.abs(lumaAt(actual, to.x + px, to.y + py) - actualBg) > 10) return true;
				}
			}
			return false;
		};
		const before = Buffer.alloc(width * height * 4, 255);
		const after = Buffer.alloc(width * height * 4, 255);
		let kept = 0;
		let channelDelta = 0;
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				if (inked(x, y)) continue;
				const source = ((from.y + y) * reference.width + from.x + x) * 4;
				const candidate = ((to.y + y) * actual.width + to.x + x) * 4;
				const target = (y * width + x) * 4;
				for (let ch = 0; ch < 3; ch++) channelDelta += Math.abs(reference.data[source + ch] - actual.data[candidate + ch]);
				for (let ch = 0; ch < 4; ch++) {
					before[target + ch] = reference.data[source + ch];
					after[target + ch] = actual.data[candidate + ch];
				}
				kept++;
			}
		}
		const pixels = pixelmatch(before, after, undefined, width, height, { threshold: 0.05, includeAA: true });
		return { name, width, height, kept, pixels, percent: kept ? (pixels * 100) / kept : 0, mae: kept ? channelDelta / (kept * 3) : 0 };
	});
};

if (import.meta.main) {
	const [referencePath, actualPath, offsetArg] = process.argv.slice(2);
	if (!referencePath || !actualPath) throw new Error("Usage: bun scripts/footage/explorer-state-compare.ts reference.png actual.png [active-step-offset-y]");
	const { PNG } = comparisonPackages();
	const reference: PNG = PNG.sync.read(readFileSync(referencePath));
	const actual: PNG = PNG.sync.read(readFileSync(actualPath));
	const offsetY = offsetArg ? Number(offsetArg) : 0;
	console.log(JSON.stringify({ direct: compareExplorerStateDirect(reference, actual), chrome: compareExplorerStateChrome(reference, actual, offsetY) }, null, 2));
}
