import { lstat, mkdir, open, readFile, realpath, unlink } from "node:fs/promises";
import { join } from "node:path";

const [referencePath, beforePath, afterPath, output, mode] = process.argv.slice(2);
const regions = new Map([
	[undefined, [8, 36, 35, 1123, 315]],
	["--fixed", [4, 35, 35, 1131, 317]],
	["--top-edge", [112, 34, 34, 836, 6]],
	["--legend-divider", [867, 96, 96, 7, 222]],
]);
if (!referencePath || !beforePath || !afterPath || !output || !regions.has(mode)) {
	throw new Error("Usage: bun scripts/graph-timeline-diff.mjs reference.png before.png after.png output-directory [--fixed|--top-edge|--legend-divider]");
}

const dependencies = await Promise.all([import("pixelmatch"), import("pngjs")]).catch(() => {
	throw new Error("Install optional comparison dependencies with bun add --no-save pixelmatch pngjs");
});
const pixelmatch = dependencies[0].default;
const { PNG } = dependencies[1];
const images = await Promise.all([referencePath, beforePath, afterPath].map(async (path) => PNG.sync.read(await readFile(path))));
if (images.some(({ width, height }) => width !== 1139 || height !== 358)) {
	throw new Error("Timeline reference and captures must all be 1139 × 358 PNGs");
}

const [x, referenceY, actualY, width, height] = regions.get(mode);
const crop = (image, y) => {
	const region = new PNG({ width, height });
	PNG.bitblt(image, region, x, y, width, height, 0, 0);
	return region;
};
const target = crop(images[0], referenceY);
await mkdir(output, { recursive: true });
const [realOutput, ...realInputs] = await Promise.all([realpath(output), ...[referencePath, beforePath, afterPath].map((path) => realpath(path))]);
const targets = ["before", "after"].map((label) => join(realOutput, `timeline-${label}-diff.png`));
for (const file of targets) {
	if (realInputs.includes(file)) throw new Error(`Refusing to overwrite input image: ${file}`);
	const exists = await lstat(file).then(() => true, (error) => {
		if (error.code === "ENOENT") return false;
		throw error;
	});
	if (exists) throw new Error(`Refusing to overwrite existing diff image: ${file}`);
}

const created = [];
const lines = [];
try {
	for (const [index, label] of [[1, "before"], [2, "after"]]) {
		const actual = crop(images[index], actualY);
		const diff = new PNG({ width, height });
		const pixels = pixelmatch(target.data, actual.data, diff.data, width, height, { threshold: 0.1 });
		const file = join(realOutput, `timeline-${label}-diff.png`);
		const bytes = PNG.sync.write(diff);
		const handle = await open(file, "wx");
		created.push(file);
		try {
			await handle.writeFile(bytes);
		} finally {
			await handle.close();
		}
		lines.push(`${label}: ${((100 * pixels) / (width * height)).toFixed(4)}%`);
	}
} catch (error) {
	await Promise.all(created.map((file) => unlink(file)));
	throw error;
}
for (const line of lines) console.log(line);
