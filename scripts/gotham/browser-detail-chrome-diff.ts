import { readFileSync } from "node:fs";

type Image = { width: number; height: number; data: Buffer };
export const detailChromeDiff = (reference: Image, capture: Image, pixelmatch: typeof import("pixelmatch").default, sample: [number, number]) => {
	const { width, height } = reference;
	if (capture.width !== width || capture.height !== height) throw new Error("Chrome crops must have equal dimensions");
	if (sample.some((v) => !Number.isSafeInteger(v)) || sample[0] < 0 || sample[1] < 0 || sample[0] >= width || sample[1] >= height) throw new Error("Background sample is outside the crop");
	const luma = (image: Image, x: number, y: number) => {
		const i = (y * width + x) * 4;
		return 0.2126 * image.data[i] + 0.7152 * image.data[i + 1] + 0.0722 * image.data[i + 2];
	};
	const backgrounds = [luma(reference, ...sample), luma(capture, ...sample)];
	const masked = new Uint8Array(width * height);
	for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
		if (Math.abs(luma(reference, x, y) - backgrounds[0]) <= 10 && Math.abs(luma(capture, x, y) - backgrounds[1]) <= 10) continue;
		for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
			const nx = x + dx, ny = y + dy;
			if (nx >= 0 && nx < width && ny >= 0 && ny < height) masked[ny * width + nx] = 1;
		}
	}
	const a = Buffer.from(reference.data), b = Buffer.from(capture.data);
	let kept = 0;
	for (let i = 0; i < masked.length; i++) {
		if (!masked[i]) { kept++; continue; }
		a.fill(255, i * 4, i * 4 + 4);
		b.fill(255, i * 4, i * 4 + 4);
	}
	const mismatched = pixelmatch(a, b, undefined, width, height, { threshold: 0.1, includeAA: true });
	return { backgrounds, kept, total: width * height, mismatched, percent: kept ? 100 * mismatched / kept : null };
};

export const detailChromeRegions: [string, number, number, number, number, number, number][] = [
	["top-toolbar", 0, 0, 1171, 32, 700, 16],
	["filters", 0, 32, 121, 583, 118, 400],
	["results-toolbar", 121, 32, 245, 28, 240, 23],
	["results-list", 121, 60, 245, 555, 240, 500],
	["reader-header", 378, 42, 787, 34, 500, 8],
	["reader-tabs", 378, 76, 787, 21, 700, 4],
	["properties-card", 385, 104, 382, 215, 375, 15],
	["links-header", 777, 105, 381, 27, 300, 10],
	["links-body", 777, 133, 381, 350, 375, 10],
	["media-header", 777, 572, 381, 21, 300, 4],
];

if (import.meta.main) {
	const [referencePath, capturePath, registrationPath] = process.argv.slice(2);
	if (!referencePath || !capturePath) throw new Error("Usage: bun scripts/gotham/browser-detail-chrome-diff.ts reference.png capture.png [registration.json]");
	const registration = registrationPath ? JSON.parse(readFileSync(registrationPath, "utf8")) as Record<string, [number, number]> : {};
	const { PNG } = await import("pngjs");
	const { default: pixelmatch } = await import("pixelmatch");
	const reference = PNG.sync.read(readFileSync(referencePath));
	const capture = PNG.sync.read(readFileSync(capturePath));
	if (reference.width !== 1171 || reference.height !== 615 || capture.width !== 1171 || ![615, 647].includes(capture.height)) throw new Error("Expected native 1171x615 images with optional 32px capture shell");
	const offset = capture.height - 615;
	const scores = detailChromeRegions.map(([name, x, y, width, height, sx, sy]) => {
		const a = new PNG({ width, height }), b = new PNG({ width, height });
		PNG.bitblt(reference, a, x, y, width, height, 0, 0);
		const [cx, cy] = registration[name] ?? [x, y];
		if (![cx, cy].every(Number.isSafeInteger) || cx < 0 || cy < 0 || cx + width > capture.width || cy + offset + height > capture.height) throw new Error(`Invalid capture origin for ${name}`);
		PNG.bitblt(capture, b, cx, cy + offset, width, height, 0, 0);
		return { name, crop: [x, y, width, height], captureOrigin: [cx, cy], sample: [sx, sy], ...detailChromeDiff(a, b, pixelmatch, [sx, sy]) };
	});
	console.log(JSON.stringify(scores, null, 2));
}
