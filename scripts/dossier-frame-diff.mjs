import { lstat, mkdir, readFile, realpath, stat, unlink, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";

const [referencePath, beforePath, afterPath, output] = process.argv.slice(2);
if (!referencePath || !beforePath || !afterPath || !output) {
	throw new Error("Usage: bun scripts/dossier-frame-diff.mjs reference.png before.png after.png output-directory");
}

const dependencies = await Promise.all([import("pixelmatch"), import("pngjs")]).catch(() => {
	throw new Error("Install optional image tools with bun add --no-save pixelmatch pngjs before running Dossier frame comparisons");
});
const [{ default: pixelmatch }, { PNG }] = dependencies;

const images = await Promise.all([referencePath, beforePath, afterPath].map(async (path) => PNG.sync.read(await readFile(path))));
const [reference, before, after] = images;
if (images.some(({ width, height }) => width !== 1165 || height !== 701)) {
	throw new Error("Dossier reference and captures must all be 1165 × 701 PNGs");
}

const regions = [
	["editor", 0, 0, 1165, 701],
	["app-bar", 0, 0, 1165, 27],
	["launcher-and-menus", 0, 0, 260, 27],
	["search", 1011, 0, 154, 27],
	["formatting-toolbar", 0, 27, 1165, 37],
	["outline", 0, 64, 260, 637],
	["boundary-sample", 780, 20, 120, 44],
];

const resolvedOutput = resolve(output);
const outputPath = await realpath(resolvedOutput).catch((error) => {
	if (error.code === "ENOENT") return resolvedOutput;
	throw error;
});
const sources = new Set(await Promise.all([referencePath, beforePath, afterPath].map((path) => realpath(path))));
if ([...sources].some((source) => {
	const path = relative(outputPath, source);
	return path === "" || (!path.startsWith("..") && !isAbsolute(path));
})) {
	throw new Error("Diff output directory must not contain a source image");
}
const outputs = [];
for (const [name] of regions) {
	for (const label of ["before", "after"]) {
		for (const kind of ["diff", "side", "overlay"]) {
			const path = resolve(outputPath, `${name}-${label}-${kind}.png`);
			if (sources.has(path)) throw new Error("Diff output must not overwrite a source image");
			outputs.push(path);
		}
	}
}
await Promise.all(
	outputs.map(async (path) => {
		const exists = await lstat(path).then(() => true, (error) => {
			if (error.code === "ENOENT") return false;
			throw error;
		});
		if (exists) throw new Error("Diff output directory contains an existing generated image");
	}),
);

await mkdir(output, { recursive: true });
const written = [];
const sourceStats = await Promise.all([...sources].map((path) => stat(path)));
const sourceInodes = new Set(sourceStats.map(({ dev, ino }) => `${dev}:${ino}`));
try {
	for (const [name, x, y, width, height] of regions) {
		const crop = (image) => {
			const region = new PNG({ width, height });
			PNG.bitblt(image, region, x, y, width, height, 0, 0);
			return region;
		};
		const target = crop(reference);
		const measure = async (label, image) => {
			const actual = crop(image);
			const diff = new PNG({ width, height });
			const pixels = pixelmatch(target.data, actual.data, diff.data, width, height, { threshold: 0.1 });
			const side = new PNG({ width: width * 2, height });
			PNG.bitblt(target, side, 0, 0, width, height, 0, 0);
			PNG.bitblt(actual, side, 0, 0, width, height, width, 0);
			const overlay = new PNG({ width, height });
			for (let i = 0; i < overlay.data.length; i++) {
				overlay.data[i] = i % 4 === 3 ? 255 : Math.round((target.data[i] + actual.data[i]) / 2);
			}
			for (const [kind, image] of [["diff", diff], ["side", side], ["overlay", overlay]]) {
				const path = join(outputPath, `${name}-${label}-${kind}.png`);
				await writeFile(path, PNG.sync.write(image), { flag: "wx" });
				const outputStat = await stat(path);
				if (sourceInodes.has(`${outputStat.dev}:${outputStat.ino}`)) {
					await unlink(path);
					throw new Error("Diff output must not alias a source image");
				}
				written.push({ path, dev: outputStat.dev, ino: outputStat.ino });
			}
			return `${((100 * pixels) / (width * height)).toFixed(4)}%`;
		};
		const oldScore = await measure("before", before);
		const newScore = await measure("after", after);
		console.log(`${name}: ${oldScore} → ${newScore}`);
	}
} catch (error) {
	await Promise.all(written.map(async ({ path, dev, ino }) => {
		const current = await stat(path).catch(() => undefined);
		if (current?.dev === dev && current.ino === ino) await unlink(path);
	}));
	throw error;
}
