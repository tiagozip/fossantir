import { readFileSync } from "node:fs";
import { type Region, loadPixelTools } from "./inbox-frame-diff";

type Image = { width: number; height: number; data: Buffer };

const width = 1163;
const height = 615;

const regions: readonly Region[] = [
	{ name: "badge-and-sender", x: 207, y: 75, width: 143, height: 18 },
	{ name: "subject-and-date", x: 207, y: 95, width: 143, height: 29 },
	{ name: "selected-row", x: 191, y: 68, width: 312, height: 64 },
	{ name: "message-rows", x: 191, y: 68, width: 312, height: 140 },
	{ name: "preset-label", x: 4, y: 40, width: 112, height: 24 },
	{ name: "group-by-glyph", x: 415, y: 43, width: 23, height: 20 },
	{ name: "from-label", x: 510, y: 88, width: 44, height: 34 },
	{ name: "feed-label", x: 510, y: 120, width: 44, height: 32 },
	{ name: "watch-card-area", x: 511, y: 172, width: 430, height: 192 },
	{ name: "history-filter", x: 511, y: 251, width: 230, height: 24 },
	{ name: "detail-body", x: 503, y: 38, width: 660, height: 577 },
	{ name: "full-inbox", x: 0, y: 0, width, height },
];

export const compareInboxDetail = async (reference: Image, candidate: Image) => {
	for (const image of [reference, candidate]) {
		if (image.width !== width || image.height !== height || image.data.length !== width * height * 4) {
			throw new Error(`Inbox detail comparison requires complete ${width}x${height} RGBA crops`);
		}
	}
	const { pixelmatch, PNG } = await loadPixelTools();
	return regions.map(({ name, x, y, width, height }) => {
		const crop = (image: Image) => {
			const target = new PNG({ width, height });
			PNG.bitblt(image, target, x, y, width, height, 0, 0);
			return target.data;
		};
		const total = width * height;
		const mismatched = pixelmatch(crop(reference), crop(candidate), undefined, width, height, { threshold: 0.1 });
		return { name, total, mismatched };
	});
};

if (import.meta.main) {
	const [reference, candidate] = process.argv.slice(2);
	if (!reference || !candidate) throw new Error("Usage: bun scripts/gotham/inbox-detail-diff.ts <reference.png> <candidate.png>");
	const { PNG } = await loadPixelTools();
	const results = await compareInboxDetail(PNG.sync.read(readFileSync(reference)), PNG.sync.read(readFileSync(candidate)));
	for (const { name, total, mismatched } of results) {
		console.log(`${name}: ${((100 * mismatched) / total).toFixed(4)}% (${mismatched}/${total})`);
	}
}
