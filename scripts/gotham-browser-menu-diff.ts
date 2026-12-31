import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const args = process.argv.slice(2);
const footprint = args[0] === "--footprint";
const [referencePath, beforePath, afterPath, outputPath] = footprint ? args.slice(1) : args;
if (!referencePath || !beforePath || !afterPath || !outputPath || args.length !== (footprint ? 5 : 4)) throw new Error("Usage: bun scripts/gotham-browser-menu-diff.ts [--footprint] reference.png before.png after.png diff.png");
const paths = [referencePath, beforePath, afterPath, outputPath].map((path) => resolve(path));
if (new Set(paths).size !== paths.length) throw new Error("Reference, captures and output must be different files");
const exists = await access(paths[3]).then(() => true, () => false);
if (exists) throw new Error("Refusing to overwrite an existing diff image");
const missing = [];
const pngjs = await import("pngjs").catch(() => { missing.push("pngjs"); });
const pixel = await import("pixelmatch").catch(() => { missing.push("pixelmatch"); });
if (!pngjs || !pixel) throw new Error(`Install optional comparator packages without saving them: bun add --no-save ${missing.join(" ")}`);
const { PNG } = pngjs;
const { default: pixelmatch } = pixel;
const width = 159;
const height = footprint ? 136 : 116;
const source = PNG.sync.read(await readFile(referencePath));
const fullReference = source.width === 1171 && source.height === 615;
const reference = fullReference ? new PNG({ width, height }) : source;
if (fullReference) PNG.bitblt(source, reference, 199, 285, width, height, 0, 0);
if (reference.width !== width || reference.height !== height) throw new Error(`Reference must be the native ${width} × ${height} result menu region or full 1171 × 615 image 81 PNG`);
const results = [];
let output: Buffer | undefined;
for (const [stage, path] of [["before", beforePath], ["after", afterPath]]) {
	const capture = PNG.sync.read(await readFile(path));
	if (capture.width !== width || capture.height !== height) throw new Error(`${stage} must be a native ${width} × ${height} crop, without resizing or padding`);
	const diff = new PNG({ width, height });
	const mismatched = pixelmatch(reference.data, capture.data, diff.data, width, height, { threshold: 0.02 });
	results.push({ stage, width, height, referenceCrop: fullReference ? { x: 199, y: 285 } : undefined, threshold: 0.02, mismatched, percent: (100 * mismatched) / (width * height) });
	if (stage === "after") output = PNG.sync.write(diff);
}
if (!output) throw new Error("Missing after capture");
await mkdir(dirname(paths[3]), { recursive: true });
await writeFile(paths[3], output, { flag: "wx" });
console.log(JSON.stringify(results, null, 2));
