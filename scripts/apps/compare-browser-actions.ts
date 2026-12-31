import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, unlinkSync, writeSync } from "node:fs";
import { basename, resolve } from "node:path";

type Image = { width: number; height: number; data: Uint8Array };
type PngApi = { sync: { read(data: Buffer): Image; write(image: Image): Buffer }; new (options: { width: number; height: number }): Image };

const regions = {
	menu: { x: 198, y: 67, width: 160, height: 184 },
	trigger: { x: 310, y: 34, width: 56, height: 33 },
	interior: { x: 342, y: 38, width: 8, height: 2 },
	arrow: { x: 320, y: 58, width: 36, height: 9 },
	"arrow-core": { x: 328, y: 60, width: 24, height: 7 },
};
const usage = "usage: bun scripts/apps/compare-browser-actions.ts [--screen [--region menu|trigger|interior|arrow|arrow-core]] <official-image81.png> <before.png> <after.png> [diff-dir]";
const args = process.argv.slice(2);
const screen = args[0] === "--screen";
const regionOption = screen && args[1] === "--region";
const region = regionOption ? args[2] : "menu";
if (!region || !Object.hasOwn(regions, region)) throw new Error(usage);
const bounds = regions[region as keyof typeof regions];
const [referencePath, beforePath, afterPath, outputDir] = args.slice(regionOption ? 3 : screen ? 1 : 0);
if (!referencePath || !beforePath || !afterPath) throw new Error(usage);
const inputs = [referencePath, beforePath, afterPath].map((path) => resolve(path));
if (new Set(inputs).size !== 3) throw new Error("reference, before and after must be different input paths");
const diffPaths = outputDir ? [resolve(outputDir, `before-${basename(beforePath).replace(/\.png$/i, "")}-diff.png`), resolve(outputDir, `after-${basename(afterPath).replace(/\.png$/i, "")}-diff.png`)] : [];
if (diffPaths.some((path) => inputs.includes(path))) throw new Error("diff output paths cannot overwrite inputs");
const exists = (path: string) => { try { lstatSync(path); return true; } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; } };
if (diffPaths.some(exists)) throw new Error("diff outputs already exist; choose a fresh directory");

const loadTools = async () => {
	try {
		const [{ PNG }, pixel] = await Promise.all([import("pngjs"), import("pixelmatch")]);
		return { PNG: PNG as unknown as PngApi, pixelmatch: pixel.default };
	} catch {
		throw new Error("pixel comparison needs `bun add --no-save pixelmatch pngjs`");
	}
};

const { PNG, pixelmatch } = await loadTools();
const read = async (path: string) => PNG.sync.read(Buffer.from(await Bun.file(path).arrayBuffer()));
const [referenceImage, beforeImage, afterImage] = await Promise.all([read(referencePath), read(beforePath), read(afterPath)]);
if (referenceImage.width !== 1171 || referenceImage.height !== 615) throw new Error(`official image81 must be native 1171×615, got ${referenceImage.width}×${referenceImage.height}`);
if (beforeImage.width < 1 || beforeImage.height < 1 || afterImage.width < 1 || afterImage.height < 1) throw new Error("menu images cannot be empty");

const crop = (source: Image, x: number, y: number, width: number, height: number) => {
	const result = new PNG({ width, height });
	for (let row = 0; row < height; row++) {
		const sourceStart = ((y + row) * source.width + x) * 4;
		result.data.set(source.data.subarray(sourceStart, sourceStart + width * 4), row * width * 4);
	}
	return result;
};

const reference = crop(referenceImage, bounds.x, bounds.y, bounds.width, bounds.height);
if (screen && [beforeImage, afterImage].some((image) => image.width !== 1171 || image.height !== 615)) throw new Error("screen inputs must be native 1171×615");
const compare = (path: string, source: Image) => {
	const actual = screen ? crop(source, bounds.x, bounds.y, bounds.width, bounds.height) : source;
	const aligned = new PNG({ width: reference.width, height: reference.height });
	aligned.data.fill(255);
	for (let row = 0; row < Math.min(actual.height, aligned.height); row++) {
		const count = Math.min(actual.width, aligned.width) * 4;
		aligned.data.set(actual.data.subarray(row * actual.width * 4, row * actual.width * 4 + count), row * aligned.width * 4);
	}
	const diff = new PNG({ width: reference.width, height: reference.height });
	const mismatches = pixelmatch(reference.data, aligned.data, diff.data, reference.width, reference.height, { threshold: 0.1, includeAA: true });
	
	const width = Math.max(reference.width, actual.width);
	const height = Math.max(reference.height, actual.height);
	const pad = (image: Image) => {
		const output = new PNG({ width, height });
		output.data.fill(255);
		for (let row = 0; row < image.height; row++) {
			output.data.set(image.data.subarray(row * image.width * 4, (row + 1) * image.width * 4), row * width * 4);
		}
		return output;
	};
	const fullMismatches = pixelmatch(pad(reference).data, pad(actual).data, null, width, height, { threshold: 0.1, includeAA: true });
	return {
		path,
		width: actual.width,
		height: actual.height,
		mismatches,
		percent: Number((100 * mismatches / (reference.width * reference.height)).toFixed(4)),
		fullBounds: { width, height, mismatches: fullMismatches, percent: Number((100 * fullMismatches / (width * height)).toFixed(4)) },
		image: PNG.sync.write(diff),
	};
};

const before = compare(beforePath, beforeImage);
const after = compare(afterPath, afterImage);
if (outputDir) {
	mkdirSync(outputDir, { recursive: true });
	const created: { path: string; dev: number; ino: number }[] = [];
	try {
		for (const [index, data] of [before.image, after.image].entries()) {
			const path = diffPaths[index];
			const file = openSync(path, "wx");
			const stat = fstatSync(file);
			created.push({ path, dev: stat.dev, ino: stat.ino });
			try { writeSync(file, data); } finally { closeSync(file); }
		}
	} catch (error) {
		for (const entry of created) {
			try { const current = lstatSync(entry.path); if (current.dev === entry.dev && current.ino === entry.ino) unlinkSync(entry.path); } catch (failure) { if ((failure as NodeJS.ErrnoException).code !== "ENOENT") throw failure; }
		}
		throw error;
	}
}
const beforeResult = { path: before.path, width: before.width, height: before.height, mismatches: before.mismatches, percent: before.percent, fullBounds: before.fullBounds };
const afterResult = { path: after.path, width: after.width, height: after.height, mismatches: after.mismatches, percent: after.percent, fullBounds: after.fullBounds };
console.log(JSON.stringify({ mode: screen ? "screen" : "menu", reference: { path: referencePath, crop: bounds, threshold: 0.1 }, before: beforeResult, after: afterResult }, null, 2));
