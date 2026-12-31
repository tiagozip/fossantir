import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { extname, resolve } from "node:path";
import { frameOutputs } from "./slides-frame-output";

type Region = [string, number, number, number, number];

const args = new Map(process.argv.slice(2).map((arg) => arg.split("=", 2) as [string, string]));
const referencePath = args.get("--reference");
const currentPath = args.get("--current");
const mode = args.get("--mode") ?? "gcloud14";
const outputPrefix = args.get("--output-prefix");
if (!referencePath || !currentPath) throw new Error("usage: bun scripts/compare-gotham-slides-frame.ts --reference=<png> --current=<png> [--mode=gcloud14|operation2022]");

const loadImageTools = async () => {
	try {
		const [{ default: pixelmatch }, { PNG }] = await Promise.all([import("pixelmatch"), import("pngjs")]);
		return { pixelmatch, PNG };
	} catch {
		throw new Error("install optional comparison dependencies with: bun add --no-save pixelmatch pngjs");
	}
};
const { pixelmatch, PNG } = await loadImageTools();
const reference = PNG.sync.read(readFileSync(referencePath));
const current = PNG.sync.read(readFileSync(currentPath));
if (reference.width !== current.width || reference.height !== current.height) throw new Error(`size mismatch: reference ${reference.width}x${reference.height}, current ${current.width}x${current.height}`);

const regions: Record<string, Region[]> = {
	gcloud14: [
		["whole", 0, 0, 1157, 636],
		["outline", 0, 0, 178, 636],
		["fields", 178, 0, 342, 636],
		["toolbar", 520, 0, 637, 41],
		["preview", 520, 41, 637, 595],
		["topSeparator", 0, 0, 1157, 1],
		["outlineSeam", 174, 1, 8, 635],
		["formSeam", 497, 1, 27, 635],
		["toolbarLowerSeam", 520, 38, 637, 8],
		["previewPaperEdge", 531, 55, 5, 352],
		["outlineScrollbar", 159, 60, 14, 500],
	],
	operation2022: [
		["whole", 0, 0, 1432, 726],
		["toolbar", 0, 0, 1432, 28],
		["navigation", 0, 28, 366, 698],
		["fields", 366, 28, 305, 698],
		["preview", 671, 28, 761, 698],
	],
};
const sizes: Record<string, [number, number]> = {
	gcloud14: [1157, 636],
	operation2022: [1432, 726],
};
const selected = regions[mode];
const expectedSize = sizes[mode];
if (!selected || !expectedSize) throw new Error(`unknown mode ${mode}`);
if (reference.width !== expectedSize[0] || reference.height !== expectedSize[1]) throw new Error(`expected ${mode} image ${expectedSize[0]}x${expectedSize[1]}, got ${reference.width}x${reference.height}`);

const normalizedPrefix = outputPrefix && (extname(outputPrefix) ? outputPrefix.slice(0, -extname(outputPrefix).length) : outputPrefix);
const inputPaths = [referencePath, currentPath].map((path) => realpathSync(path));
const inputStats = inputPaths.map((path) => statSync(path));
if (normalizedPrefix) {
	for (const [name] of selected) {
		const output = resolve(`${normalizedPrefix}-${name}.png`);
		const canonical = existsSync(output) ? realpathSync(output) : output;
		const existing = existsSync(output) ? statSync(output) : undefined;
		const linkStat = lstatSync(output, { throwIfNoEntry: false });
		if (inputPaths.includes(canonical) || (existing && inputStats.some((input) => input.dev === existing.dev && input.ino === existing.ino))) throw new Error(`output would overwrite input: ${output}`);
		if (existing || linkStat) throw new Error(`output already exists: ${output}`);
	}
}

const outputs = frameOutputs();
try {
	for (const [name, x, y, width, height] of selected) {
		if (x + width > reference.width || y + height > reference.height) throw new Error(`${name} lies outside ${reference.width}x${reference.height}`);
		const expected = new PNG({ width, height });
		const actual = new PNG({ width, height });
		PNG.bitblt(reference, expected, x, y, width, height, 0, 0);
		PNG.bitblt(current, actual, x, y, width, height, 0, 0);
		const diff = outputPrefix ? new PNG({ width, height }) : undefined;
		const different = pixelmatch(expected.data, actual.data, diff?.data, width, height, { threshold: 0.1 });
		console.log(`${name}\t${different}\t${((different * 100) / (width * height)).toFixed(4)}%`);
		if (diff && normalizedPrefix) {
			outputs.write(`${normalizedPrefix}-${name}.png`, PNG.sync.write(diff));
		}
	}
} catch (error) {
	outputs.rollback();
	throw error;
}
