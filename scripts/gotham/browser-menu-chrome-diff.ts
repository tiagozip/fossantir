import { readFileSync } from "node:fs";
import { resolve } from "node:path";

type Image = { width: number; height: number; data: Buffer };

export const chromeOnlyMenuDiff = async (reference: Image, capture: Image, pixelmatch: typeof import("pixelmatch").default) => {
	const width = 159;
	const height = 116;
	const luma = (image: Image, x: number, y: number) => {
		const i = (y * image.width + x) * 4;
		return 0.2126 * image.data[i] + 0.7152 * image.data[i + 1] + 0.0722 * image.data[i + 2];
	};
	const background = (image: Image) => {
		const values: number[] = [];
		for (let y = 40; y < 46; y++) for (let x = 2; x < 8; x++) values.push(luma(image, x, y));
		values.sort((a, b) => a - b);
		return values[Math.floor(values.length / 2)];
	};
	const referenceBackground = background(reference);
	const captureBackground = background(capture);
	const inked = (image: Image, sample: number, x: number, y: number) => Math.abs(luma(image, x, y) - sample) > 10;
	const masked = new Uint8Array(width * height);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			if (!inked(reference, referenceBackground, x, y) && !inked(capture, captureBackground, x, y)) continue;
			for (let dy = -2; dy <= 2; dy++) {
				for (let dx = -2; dx <= 2; dx++) {
					const nx = x + dx;
					const ny = y + dy;
					if (nx >= 0 && nx < width && ny >= 0 && ny < height) masked[ny * width + nx] = 1;
				}
			}
		}
	}
	const a = Buffer.from(reference.data.subarray(0, width * height * 4));
	const b = Buffer.from(capture.data.subarray(0, width * height * 4));
	let kept = 0;
	for (let i = 0; i < width * height; i++) {
		if (masked[i]) {
			a.fill(255, i * 4, i * 4 + 4);
			b.fill(255, i * 4, i * 4 + 4);
			continue;
		}
		kept++;
	}
	const mismatched = pixelmatch(a, b, undefined, width, height, { threshold: 0.1, includeAA: true });
	return { referenceBackground, captureBackground, kept, total: width * height, mismatched, percent: kept ? (100 * mismatched) / kept : 0 };
};

if (import.meta.main) {
	const [referencePath, capturePath] = process.argv.slice(2);
	if (!referencePath || !capturePath) throw new Error("Usage: bun scripts/gotham/browser-menu-chrome-diff.ts image81.png menu.png");
	const pngjs = await import("pngjs").catch(() => undefined);
	const pixel = await import("pixelmatch").catch(() => undefined);
	if (!pngjs || !pixel) throw new Error("Install optional comparator packages: bun add --no-save pngjs pixelmatch");
	const { PNG } = pngjs;
	const source = PNG.sync.read(readFileSync(resolve(referencePath)));
	if (source.width !== 1171 || source.height !== 615) throw new Error("Reference must be the native 1171 × 615 image 81 PNG");
	const reference = new PNG({ width: 159, height: 116 });
	PNG.bitblt(source, reference, 199, 285, 159, 116, 0, 0);
	const capture = PNG.sync.read(readFileSync(resolve(capturePath)));
	if (capture.width !== 159 || capture.height < 116) throw new Error("Capture must be the native 159 × 136 result menu");
	console.log(JSON.stringify(await chromeOnlyMenuDiff(reference, capture, pixel.default), null, 2));
}
