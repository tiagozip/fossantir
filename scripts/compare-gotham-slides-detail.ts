import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { frameOutputs } from "./slides-frame-output";
import { join, resolve } from "node:path";

const crop = (spec: string) => {
	const match = /^(.*):(\d+),(\d+),(\d+),(\d+)$/.exec(spec);
	if (!match) throw new Error(`expected png:x,y,width,height, got ${spec}`);
	const [, path, x, y, width, height] = match;
	const region = { path, x: Number(x), y: Number(y), width: Number(width), height: Number(height) };
	if (![region.x, region.y, region.width, region.height].every(Number.isSafeInteger)) throw new Error(`crop coordinates must be safe integers: ${spec}`);
	if (!region.width || !region.height) throw new Error(`empty crop: ${spec}`);
	return region;
};

const [referenceSpec, beforeSpec, afterSpec, outputDirectory] = process.argv.slice(2);
if (!referenceSpec || !beforeSpec || !afterSpec) throw new Error("usage: bun scripts/compare-gotham-slides-detail.ts reference.png:x,y,w,h before.png:x,y,w,h after.png:x,y,w,h");
const reference = crop(referenceSpec);
const before = crop(beforeSpec);
const after = crop(afterSpec);
for (const region of [reference, before, after]) {
	if (!region.path.toLowerCase().endsWith(".png")) throw new Error(`only PNG input is supported: ${region.path}`);
}
const { width, height } = reference;
if ([before, after].some((region) => region.width !== width || region.height !== height)) throw new Error("crop dimensions must match");

const inputs = [reference, before, after].map((region) => ({ ...region, bytes: readFileSync(region.path) }));
for (const { path, bytes } of inputs) {
	if (bytes.length < 24 || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw new Error(`invalid PNG input: ${path}`);
}

const [{ default: pixelmatch }, { PNG }] = await Promise.all([import("pixelmatch"), import("pngjs")]).catch(() => {
	throw new Error("install optional comparison dependencies with: bun add --no-save pixelmatch pngjs");
});

const pixels = ({ path, x, y }: ReturnType<typeof crop>) => {
	const source = PNG.sync.read(readFileSync(path));
	if (x + width > source.width || y + height > source.height) throw new Error(`crop lies outside ${path}`);
	const target = new PNG({ width, height });
	PNG.bitblt(source, target, x, y, width, height, 0, 0);
	return target.data;
};

const expected = pixels(reference);
if (outputDirectory) {
	const inputPaths = [reference, before, after].map(({ path }) => resolve(path));
	const inputFiles = inputPaths.map((path) => statSync(path));
	for (const label of ["before", "after"]) {
		for (const kind of ["diff", "overlay"]) {
			const output = resolve(outputDirectory, `${label}-${kind}.png`);
			if (inputPaths.includes(output)) throw new Error("output would overwrite an input image");
			if (!existsSync(output)) {
				try {
					lstatSync(output);
				} catch (error) {
					if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
					throw error;
				}
				throw new Error(`output already exists: ${output}`);
			}
			const outputFile = statSync(output);
			if (inputFiles.some((input) => input.dev === outputFile.dev && input.ino === outputFile.ino) || inputPaths.some((path) => realpathSync(path) === realpathSync(output))) {
				throw new Error("output would overwrite an input image");
			}
			throw new Error(`output already exists: ${output}`);
		}
	}
	mkdirSync(outputDirectory, { recursive: true });
}
const outputs = frameOutputs();
const results: string[] = [];
try {
for (const [label, region] of [["before", before], ["after", after]] as const) {
	const actual = pixels(region);
	const diff = outputDirectory ? new PNG({ width, height }) : undefined;
	const different = pixelmatch(expected, actual, diff?.data, width, height, { threshold: 0.1 });
	results.push(`${label}\t${different}/${width * height}\t${(100 * different / (width * height)).toFixed(4)}%`);
	if (!outputDirectory || !diff) continue;
	const overlay = new PNG({ width, height });
	for (let i = 0; i < expected.length; i++) overlay.data[i] = Math.round((expected[i] + actual[i]) / 2);
	for (const [kind, png] of [["diff", diff], ["overlay", overlay]] as const) {
		const path = join(outputDirectory, `${label}-${kind}.png`);
		outputs.write(path, PNG.sync.write(png));
	}
}
} catch (error) {
	outputs.rollback();
	throw error;
}
for (const result of results) console.log(result);
