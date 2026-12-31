import { lstat, mkdir, open, readFile, realpath, unlink } from "node:fs/promises";
import { join } from "node:path";

export type Region = { name: string; x: number; y: number; width: number; height: number };
type PngImage = { width: number; height: number; data: Buffer };
type Dependencies = {
	pixelmatch: (reference: Buffer, capture: Buffer, output: Buffer, width: number, height: number, options: { threshold: number }) => number;
	PNG: {
		new (options: { width: number; height: number }): PngImage;
		bitblt(source: PngImage, target: PngImage, sx: number, sy: number, width: number, height: number, tx: number, ty: number): void;
		sync: { read(data: Buffer): PngImage; write(image: PngImage): Buffer };
	};
};

const loadDependencies = (): Dependencies => {
	try {
		const pixelmatch = import.meta.require("pixelmatch");
		const { PNG } = import.meta.require("pngjs");
		return { pixelmatch: pixelmatch.default ?? pixelmatch, PNG };
	} catch {
		throw new Error("Install optional frame comparison packages with: bun add --no-save pixelmatch pngjs");
	}
};

export const compareRegion = (reference: PngImage, capture: PngImage, region: Region, dependencies?: Dependencies) => {
	if (reference.width !== capture.width || reference.height !== capture.height) throw new Error("Reference and capture dimensions must match");
	if (!region || typeof region.name !== "string" || !/^[a-z0-9-]+$/.test(region.name)) throw new Error("Region name must contain only lowercase letters, numbers and hyphens");
	if (![region.x, region.y, region.width, region.height].every(Number.isInteger) || region.x < 0 || region.y < 0 || region.width <= 0 || region.height <= 0 || region.x + region.width > reference.width || region.y + region.height > reference.height) throw new Error("Region must lie inside the images");
	const tools = dependencies ?? loadDependencies();
	const crop = (image: PngImage) => {
		const result = new tools.PNG({ width: region.width, height: region.height });
		tools.PNG.bitblt(image, result, region.x, region.y, region.width, region.height, 0, 0);
		return result;
	};
	const target = crop(reference);
	const actual = crop(capture);
	const diff = new tools.PNG({ width: region.width, height: region.height });
	const pixels = tools.pixelmatch(target.data, actual.data, diff.data, region.width, region.height, { threshold: 0.1 });
	return { pixels, percent: (100 * pixels) / (region.width * region.height), diff };
};

export const writeDiffs = async (outputs: { path: string; data: Buffer }[]) => {
	const created: { path: string; dev: number; ino: number }[] = [];
	try {
		for (const { path, data } of outputs) {
			const file = await open(path, "wx");
			const info = await file.stat();
			created.push({ path, dev: info.dev, ino: info.ino });
			try {
				await file.writeFile(data);
			} finally {
				await file.close();
			}
		}
	} catch (error) {
		await Promise.allSettled(created.map(async ({ path, dev, ino }) => {
			const current = await lstat(path);
			if (current.dev === dev && current.ino === ino) await unlink(path);
		}));
		throw error;
	}
};

if (import.meta.main) {
	const [referencePath, beforePath, afterPath, regionsPath, output] = process.argv.slice(2);
	if (!referencePath || !beforePath || !afterPath || !regionsPath || !output) throw new Error("Usage: bun scripts/apps/logx-frame-diff.ts reference.png before.png after.png regions.json output-directory");
	await mkdir(output, { recursive: true });
	const outputRoot = await realpath(output);
	for (const input of [referencePath, beforePath, afterPath, regionsPath]) {
		const source = await realpath(input);
		if (source === outputRoot || source.startsWith(`${outputRoot}/`)) throw new Error("Output directory must not contain input files");
	}
	const dependencies = loadDependencies();
	const [reference, before, after] = await Promise.all([referencePath, beforePath, afterPath].map(async (path) => dependencies.PNG.sync.read(await readFile(path))));
	const regions: Region[] = JSON.parse(await readFile(regionsPath, "utf8"));
	if (!Array.isArray(regions) || !regions.length) throw new Error("Supply at least one explicit reference region");
	const results = regions.map((region) => ({ region, before: compareRegion(reference, before, region, dependencies), after: compareRegion(reference, after, region, dependencies) }));
	const outputs = results.flatMap(({ region }) => ["before", "after"].map((label) => join(outputRoot, `${region.name}-${label}-diff.png`)));
	if (new Set(outputs).size !== outputs.length) throw new Error("Region names must be unique");
	for (const path of outputs) {
		try {
			await lstat(path);
			throw new Error(`Refusing to overwrite existing output: ${path}`);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		}
	}
	await writeDiffs(results.flatMap((result) => (["before", "after"] as const).map((label) => ({
		path: join(outputRoot, `${result.region.name}-${label}-diff.png`),
		data: dependencies.PNG.sync.write(result[label].diff),
	}))));
	for (const result of results) console.log(`${result.region.name}: ${result.before.percent.toFixed(4)}% → ${result.after.percent.toFixed(4)}%`);
}
