import { readFileSync } from "node:fs";
import { type Region, loadPixelTools } from "./inbox-frame-diff";

type Image = { width: number; height: number; data: Buffer };

export const inboxStateRegions: readonly Region[] = [
	{ name: "active-sidebar-view", x: 0, y: 36, width: 190, height: 30 },
	{ name: "selected-message-row", x: 191, y: 68, width: 311, height: 66 },
	{ name: "unread-message-row", x: 191, y: 134, width: 311, height: 66 },
	{ name: "unread-marker", x: 199, y: 161, width: 9, height: 9 },
	{ name: "whole-inbox", x: 0, y: 0, width: 1163, height: 615 },
];

export const inboxStateChromeRegions: readonly (Region & { sampleDy: number })[] = [
	{ name: "active-sidebar-view", x: 0, y: 36, width: 190, height: 30, sampleDy: 8 },
	{ name: "selected-message-row", x: 191, y: 68, width: 311, height: 66, sampleDy: 6 },
	{ name: "unread-message-row", x: 191, y: 134, width: 311, height: 66, sampleDy: 6 },
];

export const inboxUnreadMarkerCore: Region = { name: "unread-marker-core", x: 201, y: 163, width: 4, height: 4 };

const assertCompleteCrop = (reference: Image, candidate: Image) => {
	for (const image of [reference, candidate]) {
		if (image.width !== 1163 || image.height !== 615 || image.data.length !== 1163 * 615 * 4) throw new Error("Inbox state comparison requires complete 1163x615 RGBA crops");
	}
};

const crop = (image: Image, region: Region) => {
	const output = Buffer.alloc(region.width * region.height * 4);
	for (let row = 0; row < region.height; row++) {
		const start = ((region.y + row) * image.width + region.x) * 4;
		image.data.copy(output, row * region.width * 4, start, start + region.width * 4);
	}
	return output;
};

const luma = (image: Image, x: number, y: number) => {
	const offset = (y * image.width + x) * 4;
	return 0.3 * image.data[offset] + 0.59 * image.data[offset + 1] + 0.11 * image.data[offset + 2];
};

const stateChromeOnly = (reference: Image, candidate: Image, region: Region & { sampleDy: number }) => {
	const sampleY = region.y + Math.min(region.height - 2, region.sampleDy);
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

export const compareInboxStates = async (reference: Image, candidate: Image) => {
	assertCompleteCrop(reference, candidate);
	const { pixelmatch } = await loadPixelTools();
	return inboxStateRegions.map((region) => {
		const total = region.width * region.height;
		const mismatched = pixelmatch(crop(reference, region), crop(candidate, region), undefined, region.width, region.height, { threshold: 0.1 });
		return { name: region.name, total, mismatched, percent: (100 * mismatched) / total };
	});
};

export const compareInboxStateChrome = async (reference: Image, candidate: Image) => {
	assertCompleteCrop(reference, candidate);
	const { pixelmatch } = await loadPixelTools();
	const bands = inboxStateChromeRegions.map((region) => {
		const { ref, cand, kept } = stateChromeOnly(reference, candidate, region);
		if (!kept) return { name: region.name, total: 0, mismatched: 0, percent: null as number | null };
		const mismatched = pixelmatch(ref, cand, undefined, region.width, region.height, { threshold: 0.1, includeAA: true });
		return { name: region.name, total: kept, mismatched, percent: (100 * mismatched) / kept };
	});
	const coreTotal = inboxUnreadMarkerCore.width * inboxUnreadMarkerCore.height;
	const coreMismatched = pixelmatch(
		crop(reference, inboxUnreadMarkerCore),
		crop(candidate, inboxUnreadMarkerCore),
		undefined,
		inboxUnreadMarkerCore.width,
		inboxUnreadMarkerCore.height,
		{ threshold: 0.1, includeAA: true },
	);
	return [...bands, { name: inboxUnreadMarkerCore.name, total: coreTotal, mismatched: coreMismatched, percent: (100 * coreMismatched) / coreTotal }];
};

if (import.meta.main) {
	const [reference, candidate] = process.argv.slice(2);
	if (!reference || !candidate) throw new Error("Usage: bun scripts/gotham/inbox-states-diff.ts <reference.png> <candidate.png>");
	const { PNG } = await loadPixelTools();
	const refImage = PNG.sync.read(readFileSync(reference));
	const candImage = PNG.sync.read(readFileSync(candidate));
	const rows = await compareInboxStates(refImage, candImage);
	for (const { name, total, mismatched, percent } of rows) console.log(`${name}: ${percent.toFixed(4)}% (${mismatched}/${total})`);
	const chrome = await compareInboxStateChrome(refImage, candImage);
	for (const { name, total, mismatched, percent } of chrome) {
		console.log(`chrome ${name}: ${percent === null ? "N/A" : `${percent.toFixed(4)}%`} (${mismatched}/${total})`);
	}
}
