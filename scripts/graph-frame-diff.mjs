import { lstat, mkdir, open, readFile, realpath, unlink } from "node:fs/promises";
import { join } from "node:path";

const [referencePath, beforePath, afterPath, output] = process.argv.slice(2);
if (!referencePath || !beforePath || !afterPath || !output) {
	throw new Error("Usage: bun scripts/graph-frame-diff.mjs reference.png before.png after.png output-directory");
}

const dependencies = await Promise.all([import("pixelmatch"), import("pngjs")]).catch(() => {
	throw new Error("Install optional comparison dependencies with bun add --no-save pixelmatch pngjs");
});
const pixelmatch = dependencies[0].default;
const { PNG } = dependencies[1];
const [reference, before, after] = await Promise.all([referencePath, beforePath, afterPath].map(async (path) => PNG.sync.read(await readFile(path))));
if ([reference, before, after].some(({ width, height }) => width !== 1157 || height !== 648)) {
	throw new Error("Graph reference and captures must all be 1157 × 648 PNGs");
}

const regions = [
	["whole", 0, 0, 1157, 648],
	["app-bar", 0, 0, 1157, 40],
	["shared-shell", 0, 0, 1157, 32],
	["desktop-classification", 0, 0, 1157, 14],
	["floating-toolbar", 8, 42, 632, 45],
	["finder-frame", 8, 92, 222, 36],
	["finder-top-edge", 10, 92, 210, 7],
	["finder-divider", 202, 97, 5, 26],
	["flat-canvas", 20, 150, 170, 100],
	["canvas-main", 240, 150, 600, 450],
	["helper-chrome", 850, 42, 300, 58],
	["helper-full", 849, 32, 308, 616],
	["rail-frame", 849, 32, 30, 150],
	["rail-bottom-edge", 855, 159, 24, 8],
	["histogram-header", 879, 40, 268, 35],
	["histogram-top-rule", 879, 41, 268, 10],
	["histogram-right-edge", 1141, 47, 16, 595],
	["bottom-left", 0, 610, 110, 38],
	["bottom-left-seams", 30, 633, 30, 13],
	["zoom-registration", 815, 565, 65, 83],
];

await mkdir(output, { recursive: true });
const [realOutput, ...realInputs] = await Promise.all([realpath(output), ...[referencePath, beforePath, afterPath].map((path) => realpath(path))]);
const targets = regions.flatMap(([name]) => ["before", "after"].map((label) => join(realOutput, `${name}-${label}-diff.png`)));
for (const target of targets) {
	if (realInputs.includes(target)) throw new Error(`Refusing to overwrite input image: ${target}`);
	const exists = await lstat(target).then(() => true, (error) => {
		if (error.code === "ENOENT") return false;
		throw error;
	});
	if (exists) throw new Error(`Refusing to overwrite existing diff image: ${target}`);
}

const created = [];
const lines = [];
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
			const file = join(realOutput, `${name}-${label}-diff.png`);
			const bytes = PNG.sync.write(diff);
			const handle = await open(file, "wx");
			created.push(file);
			try {
				await handle.writeFile(bytes);
			} finally {
				await handle.close();
			}
			return `${((100 * pixels) / (width * height)).toFixed(4)}%`;
		};
		const oldScore = await measure("before", before);
		const newScore = await measure("after", after);
		lines.push(`${name}: ${oldScore} → ${newScore}`);
	}
} catch (error) {
	await Promise.all(created.map((file) => unlink(file)));
	throw error;
}
for (const line of lines) console.log(line);
