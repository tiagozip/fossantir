import { readFileSync } from "node:fs";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";

const [referencePath, capturePath, ...extra] = process.argv.slice(2);
if (!referencePath || !capturePath || extra.length) throw new Error("Usage: bun scripts/dossier-chrome-only.ts <reference.png> <capture.png>");

const reference = PNG.sync.read(readFileSync(referencePath));
const capture = PNG.sync.read(readFileSync(capturePath));
if (reference.width !== 1165 || reference.height !== 701 || capture.width !== 1165 || capture.height !== 701) {
	throw new Error("Both images must be 1165 × 701 PNGs");
}

const width = reference.width;
const luma = (image: PNG, x: number, y: number) => {
	const index = (y * width + x) * 4;
	return 0.299 * image.data[index] + 0.587 * image.data[index + 1] + 0.114 * image.data[index + 2];
};

const bands: [string, number, number, number, number][] = [
	["app-bar", 0, 0, 1165, 27],
	["search", 1011, 0, 1165, 27],
	["formatting-toolbar", 0, 27, 1165, 64],
	["outline", 0, 64, 260, 701],
];

const background = (image: PNG, x0: number, y0: number, x1: number, y1: number) => {
	const counts = new Map<number, number>();
	for (let y = y0; y < y1; y++) {
		for (let x = x0; x < x1; x++) {
			const value = Math.round(luma(image, x, y));
			counts.set(value, (counts.get(value) ?? 0) + 1);
		}
	}
	return [...counts].sort((left, right) => right[1] - left[1])[0][0];
};

for (const [name, x0, y0, x1, y1] of bands) {
	const referenceBackground = background(reference, x0, y0, x1, y1);
	const captureBackground = background(capture, x0, y0, x1, y1);
	const inked = (x: number, y: number) =>
		Math.abs(luma(reference, x, y) - referenceBackground) > 10 || Math.abs(luma(capture, x, y) - captureBackground) > 10;
	const ink = new Uint8Array(width * 701);
	for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (inked(x, y)) ink[y * width + x] = 1;
	let compared = 0;
	let different = 0;
	for (let y = y0; y < y1; y++) {
		for (let x = x0; x < x1; x++) {
			let near = false;
			for (let dy = -2; dy <= 2 && !near; dy++) {
				for (let dx = -2; dx <= 2; dx++) {
					if (x + dx >= 0 && x + dx < width && y + dy >= 0 && y + dy < 701 && ink[(y + dy) * width + x + dx]) {
						near = true;
						break;
					}
				}
			}
			if (near) continue;
			compared++;
			const index = (y * width + x) * 4;
			different += pixelmatch(reference.data.slice(index, index + 4), capture.data.slice(index, index + 4), null, 1, 1, { threshold: 0.1, includeAA: true });
		}
	}
	const percent = compared ? (100 * different) / compared : 0;
	console.log(`${name}: compared ${compared} of ${(x1 - x0) * (y1 - y0)}, different ${different}, ${percent.toFixed(4)}%`);
}
