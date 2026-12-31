import { readFileSync } from "node:fs";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";

export type Surface = { name: string; x: number; y: number; width: number; height: number; sample?: readonly [number, number] };

export const workbenchChromeSurfaces: readonly Surface[] = [
	{ name: "toolbar-band", x: 0, y: 40, width: 2256, height: 71 },
	{ name: "stage-header-band", x: 0, y: 111, width: 1557, height: 72 },
	{ name: "board-columns", x: 0, y: 183, width: 1557, height: 1071 },
	{ name: "board-scrollbar", x: 0, y: 1254, width: 1557, height: 6 },
	{ name: "pane-title-bar", x: 1557, y: 111, width: 699, height: 54 },
	{ name: "pane-body", x: 1557, y: 165, width: 699, height: 1095, sample: [1575, 1240] },
];

const luma = (png: PNG, x: number, y: number) => {
	const i = (png.width * y + x) << 2;
	return 0.3 * png.data[i] + 0.59 * png.data[i + 1] + 0.11 * png.data[i + 2];
};

export const chromeOnly = (reference: PNG, candidate: PNG, region: Surface) => {
	const { x, y, width, height } = region;
	const sampleX = region.sample?.[0] ?? x + width - 3;
	const sampleY = region.sample?.[1] ?? y + Math.min(height - 2, 3);
	const backgrounds = [luma(reference, sampleX, sampleY), luma(candidate, sampleX, sampleY)];
	const inked = (px0: number, py0: number) => {
		for (let dy = -2; dy <= 2; dy++)
			for (let dx = -2; dx <= 2; dx++) {
				const px = px0 + dx;
				const py = py0 + dy;
				if (px < 0 || py < 0 || px >= reference.width || py >= reference.height) continue;
				if (Math.abs(luma(reference, px, py) - backgrounds[0]) > 10 || Math.abs(luma(candidate, px, py) - backgrounds[1]) > 10) return true;
			}
		return false;
	};
	const ref = new PNG({ width, height });
	const cand = new PNG({ width, height });
	ref.data.fill(255);
	cand.data.fill(255);
	let kept = 0;
	for (let dy = 0; dy < height; dy++)
		for (let dx = 0; dx < width; dx++) {
			if (inked(x + dx, y + dy)) continue;
			const source = (reference.width * (y + dy) + (x + dx)) << 2;
			const target = (width * dy + dx) << 2;
			reference.data.copy(ref.data, target, source, source + 4);
			candidate.data.copy(cand.data, target, source, source + 4);
			kept++;
		}
	return { ref, cand, kept };
};

export const compareWorkbenchChrome = (reference: PNG, candidate: PNG, surfaces: readonly Surface[] = workbenchChromeSurfaces) =>
	surfaces.map((region) => {
		const { ref, cand, kept } = chromeOnly(reference, candidate, region);
		const mismatched = pixelmatch(ref.data, cand.data, undefined, region.width, region.height, { threshold: 0.1, includeAA: true });
		return { name: region.name, kept, total: region.width * region.height, mismatched, percent: kept ? Number(((100 * mismatched) / kept).toFixed(4)) : 0 };
	});

if (import.meta.main) {
	const [referencePath, candidatePath] = process.argv.slice(2);
	if (!referencePath || !candidatePath) throw new Error("Usage: bun scripts/gotham/workbench-frame-chrome-diff.ts <reference.png> <candidate.png>");
	const reference = PNG.sync.read(readFileSync(referencePath));
	const candidate = PNG.sync.read(readFileSync(candidatePath));
	if (reference.width !== candidate.width || reference.height !== candidate.height) throw new Error("images must be the same size");
	console.log(JSON.stringify(compareWorkbenchChrome(reference, candidate), null, 2));
}
