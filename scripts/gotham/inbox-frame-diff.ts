import { readFileSync } from "node:fs";
type FrameImage = { width: number; height: number; data: Buffer };

export const loadPixelTools = async (loader: (specifier: string) => Promise<unknown> = (specifier) => import(specifier)) => {
	try {
		const [pixelmatch, pngjs] = (await Promise.all([loader("pixelmatch"), loader("pngjs")])) as [{ default: typeof import("pixelmatch") }, { PNG: typeof import("pngjs").PNG }];
		return { pixelmatch: pixelmatch.default, PNG: pngjs.PNG };
	} catch {
		throw new Error("Inbox frame comparison requires optional tools. Run: bun add --no-save pixelmatch pngjs");
	}
};

export type Region = { name: string; x: number; y: number; width: number; height: number };

export const inboxFrameRegions: readonly Region[] = [
	{ name: "entire-inbox", x: 0, y: 0, width: 1163, height: 615 },
	{ name: "feed-aside", x: 0, y: 0, width: 191, height: 615 },
	{ name: "feed-header", x: 0, y: 0, width: 191, height: 38 },
	{ name: "preset-sidebar", x: 0, y: 38, width: 191, height: 260 },
	{ name: "message-list", x: 191, y: 0, width: 312, height: 615 },
	{ name: "list-header", x: 191, y: 0, width: 312, height: 38 },
	{ name: "list-toolbar", x: 191, y: 38, width: 312, height: 30 },
	{ name: "message-rows", x: 191, y: 68, width: 312, height: 140 },
	{ name: "detail-pane", x: 503, y: 0, width: 660, height: 615 },
	{ name: "detail-toolbar", x: 503, y: 0, width: 660, height: 38 },
	{ name: "detail-metadata", x: 503, y: 38, width: 660, height: 140 },
	{ name: "detail-body", x: 503, y: 38, width: 660, height: 577 },
];

export const inboxFramePaintSamples: readonly Region[] = [
	{ name: "lower-feed-background", x: 0, y: 500, width: 190, height: 115 },
	{ name: "lower-list-background", x: 191, y: 500, width: 311, height: 115 },
	{ name: "detail-edge-background", x: 1145, y: 550, width: 18, height: 65 },
	{ name: "list-header-empty-fill", x: 280, y: 2, width: 192, height: 33 },
	{ name: "list-toolbar-empty-fill", x: 272, y: 39, width: 144, height: 27 },
	{ name: "detail-header-empty-fill", x: 584, y: 2, width: 444, height: 33 },
];

const luma = (png: FrameImage, x: number, y: number) => {
	const offset = (y * png.width + x) * 4;
	return 0.3 * png.data[offset] + 0.59 * png.data[offset + 1] + 0.11 * png.data[offset + 2];
};

const dividerPeak = (image: FrameImage, x: number, y: number) => {
	const background = Math.max(luma(image, x - 4, y), luma(image, x + 4, y));
	const strip = Array.from({ length: 5 }, (_, i) => luma(image, x - 2 + i, y));
	const peak = Math.max(...strip);
	if (peak - background < 10 || strip.indexOf(peak) !== strip.lastIndexOf(peak)) return null;
	return strip.indexOf(peak) - 2;
};

const compareLowerDivider = (reference: FrameImage, candidate: FrameImage, x: number) => {
	let registered = 0;
	let compared = 0;
	for (let y = 500; y < 615; y++) {
		const expected = dividerPeak(reference, x, y);
		if (expected === null) continue;
		compared++;
		if (dividerPeak(candidate, x, y) === expected) registered++;
	}
	return { x, registered, compared };
};

const chromeOnly = (reference: FrameImage, candidate: FrameImage, region: Region) => {
	const sampleY = region.y + Math.min(region.height - 2, 3);
	const sampleX = region.x + region.width - 3;
	const backgrounds = [luma(reference, sampleX, sampleY), luma(candidate, sampleX, sampleY)];
	const inked = (x: number, y: number) => {
		for (let dy = -2; dy <= 2; dy++) {
			for (let dx = -2; dx <= 2; dx++) {
				const px = x + dx;
				const py = y + dy;
				if (px < 0 || py < 0 || px >= reference.width || py >= reference.height) continue;
				if (Math.abs(luma(reference, px, py) - backgrounds[0]) > 10 || Math.abs(luma(candidate, px, py) - backgrounds[1]) > 10) return true;
			}
		}
		return false;
	};
	const ref = Buffer.alloc(region.width * region.height * 4, 255);
	const cand = Buffer.alloc(region.width * region.height * 4, 255);
	let kept = 0;
	for (let y = 0; y < region.height; y++) {
		for (let x = 0; x < region.width; x++) {
			if (inked(region.x + x, region.y + y)) continue;
			const source = ((region.y + y) * reference.width + region.x + x) * 4;
			const target = (y * region.width + x) * 4;
			reference.data.copy(ref, target, source, source + 4);
			candidate.data.copy(cand, target, source, source + 4);
			kept++;
		}
	}
	return { ref, cand, kept };
};

export const inboxChromeSurfaces: readonly Region[] = [
	{ name: "feed-header", x: 0, y: 0, width: 190, height: 37 },
	{ name: "preset-sidebar", x: 0, y: 38, width: 190, height: 260 },
	{ name: "list-header", x: 191, y: 0, width: 311, height: 37 },
	{ name: "list-toolbar", x: 191, y: 38, width: 311, height: 29 },
	{ name: "message-rows", x: 191, y: 68, width: 311, height: 140 },
	{ name: "detail-toolbar", x: 503, y: 0, width: 660, height: 37 },
	{ name: "detail-metadata", x: 503, y: 38, width: 660, height: 140 },
	{ name: "detail-body", x: 503, y: 38, width: 660, height: 577 },
];

const crop = (png: FrameImage, region: Region) => {
	const out = Buffer.alloc(region.width * region.height * 4);
	for (let row = 0; row < region.height; row++) {
		const start = ((region.y + row) * png.width + region.x) * 4;
		png.data.copy(out, row * region.width * 4, start, start + region.width * 4);
	}
	return out;
};

export const compareInboxFrame = async (reference: FrameImage, candidate: FrameImage) => {
	if (reference.width !== 1163 || reference.height !== 615 || candidate.width !== 1163 || candidate.height !== 615) {
		throw new Error("Inbox frame crops must be 1163x615");
	}
	const expectedBytes = 1163 * 615 * 4;
	if (reference.data.length !== expectedBytes || candidate.data.length !== expectedBytes) {
		throw new Error(`Inbox frame crops must contain ${expectedBytes} RGBA bytes`);
	}
	const { pixelmatch } = await loadPixelTools();
	const compareRegion = (region: Region) => {
		const mismatched = pixelmatch(crop(reference, region), crop(candidate, region), undefined, region.width, region.height, { threshold: 0.1 });
		return { name: region.name, mismatched, total: region.width * region.height, percent: Number(((100 * mismatched) / (region.width * region.height)).toFixed(2)) };
	};
	const regions = inboxFrameRegions.map(compareRegion);
	const paintSamples = inboxFramePaintSamples.map(compareRegion);
	const chrome = inboxChromeSurfaces.map((region) => {
		const { ref, cand, kept } = chromeOnly(reference, candidate, region);
		const mismatched = pixelmatch(ref, cand, undefined, region.width, region.height, { threshold: 0.1, includeAA: true });
		return { name: region.name, mismatched, total: kept, percent: kept ? Number(((100 * mismatched) / kept).toFixed(2)) : null };
	});
	const refMask = Buffer.from(reference.data);
	const candMask = Buffer.from(candidate.data);
	let edgePixels = 0;
	for (let y = 0; y < 615; y++) {
		for (let x = 0; x < 1163; x++) {
			const edge = x === 190 || x === 502 || y === 37 || (y === 67 && x >= 191 && x < 502);
			const offset = (y * 1163 + x) * 4;
			if (edge) edgePixels++;
			else {
				refMask.fill(255, offset, offset + 4);
				candMask.fill(255, offset, offset + 4);
			}
		}
	}
	const edgeMismatched = pixelmatch(refMask, candMask, undefined, 1163, 615, { threshold: 0.1, includeAA: true });
	return {
		regions,
		paintSamples,
		chrome,
		lowerDividers: [190, 502].map((x) => compareLowerDivider(reference, candidate, x)),
		frameEdges: { mismatched: edgeMismatched, total: edgePixels, percent: Number(((100 * edgeMismatched) / edgePixels).toFixed(2)) },
	};
};

if (import.meta.main) {
	const [referencePath, candidatePath] = process.argv.slice(2);
	if (!referencePath || !candidatePath) throw new Error("Usage: bun scripts/gotham/inbox-frame-diff.ts <reference.png> <candidate.png>");
	const { PNG } = await loadPixelTools();
	const result = await compareInboxFrame(PNG.sync.read(readFileSync(referencePath)), PNG.sync.read(readFileSync(candidatePath)));
	for (const row of [...result.regions, ...result.paintSamples]) console.log(`${row.name}: ${row.percent.toFixed(2)}% (${row.mismatched}/${row.total})`);
	for (const row of result.chrome) console.log(`chrome ${row.name}: ${row.percent === null ? "N/A" : `${row.percent.toFixed(2)}%`} (${row.mismatched}/${row.total})`);
	for (const { x, registered, compared } of result.lowerDividers) console.log(`divider x=${x}: ${registered}/${compared} registered rows`);
	console.log(`frame-edges: ${result.frameEdges.percent.toFixed(2)}% (${result.frameEdges.mismatched}/${result.frameEdges.total})`);
}
