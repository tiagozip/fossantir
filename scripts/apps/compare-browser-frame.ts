import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const [referencePath, localPath, outputDirectory, ...flags] = process.argv.slice(2);
if (!referencePath || !localPath || !outputDirectory || flags.some((flag) => flag !== "--inspect")) throw new Error("Usage: bun scripts/apps/compare-browser-frame.ts reference.png local.png output-directory [--inspect]");
const inspect = flags.includes("--inspect");

const imageModules = await Promise.all([import("pngjs"), import("pixelmatch")]).catch(() => {
	throw new Error("Frame comparison needs optional dependencies: bun add --no-save pngjs pixelmatch");
});
const [{ PNG }, { default: pixelmatch }] = imageModules;
const reference = PNG.sync.read(readFileSync(referencePath));
const local = PNG.sync.read(readFileSync(localPath));
if (reference.width !== 1171 || reference.height !== 615 || local.width !== 1171 || ![615, 647].includes(local.height)) throw new Error("Expected a native 1171×615 reference and 1171×615 or 1171×647 local capture");

const regions = [
	["full", 0, 0, 1171, 615],
	["toolbar", 0, 0, 1171, 32],
	["toolbar-separator", 0, 0, 1171, 36],
	["toolbar-fill", 700, 0, 300, 32],
	["toolbar-divider", 76, 0, 10, 32],
	["filters", 0, 32, 121, 583],
	["divider-idle", 114, 280, 14, 70],
	["results-toolbar", 121, 32, 245, 28],
	["pane-toolbar-seam", 0, 58, 195, 4],
	["results-list", 121, 60, 245, 555],
	["results-outer-edge", 361, 440, 8, 100],
	["reader-header", 366, 32, 805, 67],
	["reader-top-edge", 366, 32, 805, 14],
	["reader-tab-seam", 650, 92, 480, 12],
	["reader-card-inset", 650, 92, 480, 18],
	["reader-canvas", 366, 99, 805, 516],
] as const;
mkdirSync(outputDirectory, { recursive: true });
const filenames = regions.flatMap(([name]) => [`${name}-diff.png`, ...(inspect ? [`${name}-overlay.png`, `${name}-side.png`] : [])]);
const outputPaths = filenames.map((name) => resolve(realpathSync(outputDirectory), name));
const exists = (path: string) => {
	try {
		lstatSync(path);
		return true;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
		throw error;
	}
};
if (outputPaths.some(exists)) throw new Error("Output paths already exist or overlap input images; use a new output directory");
const created: { path: string; dev: number; ino: number }[] = [];
try {
	for (const [name, x, y, width, height] of regions) {
		const target = new PNG({ width, height });
		const actual = new PNG({ width, height });
		const diff = new PNG({ width, height });
		PNG.bitblt(reference, target, x, y, width, height, 0, 0);
		PNG.bitblt(local, actual, x, y + (local.height === 647 ? 32 : 0), width, height, 0, 0);
		const changed = pixelmatch(target.data, actual.data, diff.data, width, height, { threshold: 0.1 });
		const images = [{ filename: `${name}-diff.png`, image: diff }];
		if (inspect) {
			const overlay = new PNG({ width, height });
			for (let index = 0; index < overlay.data.length; index += 4) {
				for (let channel = 0; channel < 3; channel++) overlay.data[index + channel] = Math.round((target.data[index + channel] + actual.data[index + channel]) / 2);
				overlay.data[index + 3] = 255;
			}
			const side = new PNG({ width: width * 2, height });
			PNG.bitblt(target, side, 0, 0, width, height, 0, 0);
			PNG.bitblt(actual, side, 0, 0, width, height, width, 0);
			images.push({ filename: `${name}-overlay.png`, image: overlay }, { filename: `${name}-side.png`, image: side });
		}
		for (const { filename, image } of images) {
			const bytes = PNG.sync.write(image);
			const path = resolve(realpathSync(outputDirectory), filename);
			const fd = openSync(path, "wx");
			const { dev, ino } = fstatSync(fd);
			created.push({ path, dev, ino });
			try {
				writeFileSync(fd, bytes);
			} finally {
				closeSync(fd);
			}
		}
		console.log(`${name}: ${(100 * changed / (width * height)).toFixed(2)}%`);
	}
} catch (error) {
	for (const { path, dev, ino } of created) {
		try {
			const current = lstatSync(path);
			if (current.dev === dev && current.ino === ino) unlinkSync(path);
		} catch {}
	}
	throw error;
}
