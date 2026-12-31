import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const [referencePath, capturePath] = process.argv.slice(2);
if (!referencePath || !capturePath) throw new Error("Usage: bun scripts/gotham/browser-menu-fill-diff.ts image81.png menu.png");
const pngjs = await import("pngjs").catch(() => undefined);
const pixel = await import("pixelmatch").catch(() => undefined);
if (!pngjs || !pixel) throw new Error("Install optional comparator packages: bun add --no-save pngjs pixelmatch");
const { PNG } = pngjs;
const { default: pixelmatch } = pixel;
const source = PNG.sync.read(readFileSync(resolve(referencePath)));
if (source.width !== 1171 || source.height !== 615) throw new Error("Reference must be the native 1171 × 615 image 81 PNG");
const reference = new PNG({ width: 159, height: 136 });
PNG.bitblt(source, reference, 199, 285, 159, 136, 0, 0);
const capture = PNG.sync.read(readFileSync(resolve(capturePath)));
if (capture.width !== 159 || capture.height !== 136) throw new Error("Capture must be the native 159 × 136 result menu");
const crop = (src: InstanceType<typeof PNG>, x: number, y: number, w: number, h: number) => {
	const out = new PNG({ width: w, height: h });
	PNG.bitblt(src, out, x, y, w, h, 0, 0);
	return out;
};
const regions = [
	{ name: "left icon gutter", x: 2, y: 40, w: 6, h: 20 },
	{ name: "fill between rows 1", x: 5, y: 40, w: 149, h: 6 },
	{ name: "fill between rows 2", x: 5, y: 90, w: 149, h: 6 },
	{ name: "fill between rows 3", x: 5, y: 62, w: 149, h: 5 },
	{ name: "fill between rows 4", x: 5, y: 108, w: 149, h: 5 },
];
const results = regions.map((r) => {
	const a = crop(reference, r.x, r.y, r.w, r.h);
	const b = crop(capture, r.x, r.y, r.w, r.h);
	const mismatched = pixelmatch(a.data, b.data, undefined, r.w, r.h, { threshold: 0.1 });
	return { ...r, mismatched, percent: (100 * mismatched) / (r.w * r.h) };
});
console.log(JSON.stringify(results, null, 2));
