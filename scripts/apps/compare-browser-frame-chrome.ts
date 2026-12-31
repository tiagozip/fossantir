import { readFileSync } from "node:fs";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";

export type FrameImage = { width: number; height: number; data: Buffer };
export type FrameRegion = { name: string; x: number; y: number; width: number; height: number; sampleX: number; sampleY: number };

const bulkActions: FrameRegion = { name: "bulk-actions", x: 198, y: 67, width: 160, height: 184, sampleX: 345, sampleY: 78 };
export const frameChromeRegions: FrameRegion[] = [
	{ name: "toolbar", x: 0, y: 0, width: 1171, height: 32, sampleX: 700, sampleY: 8 },
	{ name: "filters", x: 0, y: 32, width: 121, height: 583, sampleX: 20, sampleY: 420 },
	{ name: "results-toolbar", x: 121, y: 32, width: 245, height: 28, sampleX: 130, sampleY: 54 },
	{ name: "results-list", x: 121, y: 60, width: 245, height: 555, sampleX: 130, sampleY: 440 },
	{ name: "reader-header", x: 378, y: 42, width: 787, height: 55, sampleX: 500, sampleY: 46 },
	{ name: "links-card", x: 777, y: 104, width: 382, height: 475, sampleX: 1145, sampleY: 150 },
	{ name: "reader-canvas", x: 366, y: 99, width: 805, height: 516, sampleX: 1169, sampleY: 450 },
];

export const frameChromeDiff = (reference: FrameImage, local: FrameImage, region: FrameRegion) => {
	const { x, y, width, height, sampleX, sampleY } = region;
	if (reference.width !== 1171 || reference.height !== 615 || local.width !== 1171 || ![615, 647].includes(local.height)) throw new Error("Expected native Browser frame dimensions");
	if (width <= 0 || height <= 0 || x < 0 || y < 0 || x + width > 1171 || y + height > 615 || sampleX < x || sampleX >= x + width || sampleY < y || sampleY >= y + height) throw new Error("Invalid frame region or sample");
	const offset = local.height === 647 ? 32 : 0;
	const luma = (image: FrameImage, px: number, py: number) => {
		const i = (py * image.width + px) * 4;
		return 0.2126 * image.data[i] + 0.7152 * image.data[i + 1] + 0.0722 * image.data[i + 2];
	};
	const backgrounds = [luma(reference, sampleX, sampleY), luma(local, sampleX, sampleY + offset)];
	const mask = new Uint8Array(width * height);
	for (let py = 0; py < height; py++) for (let px = 0; px < width; px++) {
		if (Math.abs(luma(reference, x + px, y + py) - backgrounds[0]) <= 10 && Math.abs(luma(local, x + px, y + py + offset) - backgrounds[1]) <= 10) continue;
		for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
			const nx = px + dx;
			const ny = py + dy;
			if (nx >= 0 && nx < width && ny >= 0 && ny < height) mask[ny * width + nx] = 1;
		}
	}
	const a = new PNG({ width, height });
	const b = new PNG({ width, height });
	PNG.bitblt(reference, a, x, y, width, height, 0, 0);
	PNG.bitblt(local, b, x, y + offset, width, height, 0, 0);
	const raw = pixelmatch(a.data, b.data, undefined, width, height, { threshold: 0.1, includeAA: true });
	let kept = 0;
	for (let i = 0; i < mask.length; i++) {
		if (!mask[i]) { kept++; continue; }
		a.data.fill(255, i * 4, i * 4 + 4);
		b.data.fill(255, i * 4, i * 4 + 4);
	}
	const mismatched = pixelmatch(a.data, b.data, undefined, width, height, { threshold: 0.1, includeAA: true });
	return { name: region.name, raw, total: width * height, rawPercent: 100 * raw / (width * height), backgrounds, kept, mismatched, percent: kept ? 100 * mismatched / kept : null };
};

if (import.meta.main) {
	const [referencePath, localPath, state] = process.argv.slice(2);
	if (!referencePath || !localPath || (state !== "open" && state !== "closed")) throw new Error("Usage: bun scripts/apps/compare-browser-frame-chrome.ts reference.png local.png closed|open");
	const reference = PNG.sync.read(readFileSync(referencePath));
	const local = PNG.sync.read(readFileSync(localPath));
	for (const region of state === "open" ? [...frameChromeRegions, bulkActions] : frameChromeRegions) console.log(JSON.stringify(frameChromeDiff(reference, local, region)));
}
