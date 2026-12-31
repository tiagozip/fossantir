import { readFileSync } from "node:fs";

type FrameImage = { width: number; height: number; data: Buffer };
export type Region = { name: string; x: number; y: number; width: number; height: number };

export const slidesChromeSurfaces: readonly Region[] = [
	{ name: "outline-pane", x: 0, y: 0, width: 178, height: 636 },
	{ name: "fields-pane", x: 178, y: 0, width: 342, height: 636 },
	{ name: "toolbar", x: 520, y: 0, width: 637, height: 41 },
	{ name: "preview-stage", x: 520, y: 41, width: 637, height: 595 },
];

const luma = (png: FrameImage, x: number, y: number) => {
	const offset = (y * png.width + x) * 4;
	return 0.3 * png.data[offset] + 0.59 * png.data[offset + 1] + 0.11 * png.data[offset + 2];
};

export const chromeOnly = (reference: FrameImage, candidate: FrameImage, region: Region) => {
	const sampleX = region.x + region.width - 3;
	const sampleY = region.y + Math.min(region.height - 2, 3);
	const backgrounds = [luma(reference, sampleX, sampleY), luma(candidate, sampleX, sampleY)];
	const inked = new Uint8Array(reference.width * reference.height);
	for (let y = 0; y < reference.height; y++) {
		for (let x = 0; x < reference.width; x++) {
			if (Math.abs(luma(reference, x, y) - backgrounds[0]) <= 10 && Math.abs(luma(candidate, x, y) - backgrounds[1]) <= 10) continue;
			inked[y * reference.width + x] = 1;
		}
	}
	const near = (x: number, y: number) => {
		for (let dy = -2; dy <= 2; dy++) {
			for (let dx = -2; dx <= 2; dx++) {
				const px = x + dx;
				const py = y + dy;
				if (px < 0 || py < 0 || px >= reference.width || py >= reference.height) continue;
				if (inked[py * reference.width + px]) return true;
			}
		}
		return false;
	};
	const ref = Buffer.alloc(region.width * region.height * 4, 255);
	const cand = Buffer.alloc(region.width * region.height * 4, 255);
	let kept = 0;
	for (let y = 0; y < region.height; y++) {
		for (let x = 0; x < region.width; x++) {
			if (near(region.x + x, region.y + y)) continue;
			const source = ((region.y + y) * reference.width + region.x + x) * 4;
			const target = (y * region.width + x) * 4;
			reference.data.copy(ref, target, source, source + 4);
			candidate.data.copy(cand, target, source, source + 4);
			kept++;
		}
	}
	return { ref, cand, kept };
};

export const compareSlidesChrome = async (reference: FrameImage, candidate: FrameImage) => {
	if (reference.width !== 1157 || reference.height !== 636 || candidate.width !== 1157 || candidate.height !== 636) throw new Error("Slides frame crops must be 1157x636");
	const { default: pixelmatch } = await import("pixelmatch");
	return slidesChromeSurfaces.map((region) => {
		const { ref, cand, kept } = chromeOnly(reference, candidate, region);
		const mismatched = pixelmatch(ref, cand, undefined, region.width, region.height, { threshold: 0.1, includeAA: true });
		return { name: region.name, kept, total: region.width * region.height, mismatched, percent: kept ? Number(((100 * mismatched) / kept).toFixed(4)) : 0 };
	});
};

if (import.meta.main) {
	const [referencePath, candidatePath] = process.argv.slice(2);
	if (!referencePath || !candidatePath) throw new Error("Usage: bun scripts/gotham/slides-frame-chrome.ts <reference.png> <candidate.png>");
	const { PNG } = await import("pngjs");
	const reference = PNG.sync.read(readFileSync(referencePath));
	const candidate = PNG.sync.read(readFileSync(candidatePath));
	console.log(JSON.stringify(await compareSlidesChrome(reference, candidate), null, 2));
}
