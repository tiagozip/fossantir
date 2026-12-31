import { mkdir, readFile, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";

const [referencePath, beforePath, afterPath, output] = process.argv.slice(2);
if (!referencePath || !beforePath || !afterPath || !output) {
	throw new Error("Usage: bun scripts/dossier-detail-diff.mjs reference.png before.png after.png output-directory [--no-mention | before-mention-x before-mention-y after-mention-x after-mention-y]");
}

const args = process.argv.slice(6);
const skipMention = args.length === 1 && args[0] === "--no-mention";
if (!skipMention && args.length !== 0 && (args.length !== 4 || args.some((arg) => !/^\d+$/.test(arg)))) {
	throw new Error("Specify --no-mention, four non-negative mention coordinates, or neither");
}
const mention = skipMention || args.length === 0 ? [582, 141, 582, 141] : args.map(Number);
if (mention.some((value, i) => value + (i % 2 === 0 ? 118 : 22) > (i % 2 === 0 ? 1165 : 701))) {
	throw new Error("Mention crop must fit the 1165 × 701 image");
}

const [{ default: pixelmatch }, { PNG }] = await Promise.all([import("pixelmatch"), import("pngjs")]).catch(() => {
	throw new Error("Install optional image tools with bun add --no-save pixelmatch pngjs before running Dossier detail comparisons");
});
const images = await Promise.all([referencePath, beforePath, afterPath].map(async (path) => PNG.sync.read(await readFile(path))));
if (images.some(({ width, height }) => width !== 1165 || height !== 701)) {
	throw new Error("Dossier reference and captures must all be 1165 × 701 PNGs");
}

const regions = [
	["section-heading", 335, 100, 115, 45],
	["formatting-controls", 0, 27, 520, 37],
	["toolbar-through-insert", 0, 27, 650, 37],
	["formatting-toolbar", 0, 27, 1165, 37],
	["outline-title", 20, 72, 140, 27],
	["outline-rows", 0, 64, 260, 176],
	["object-mention", 582, 141, 118, 22],
];
const destination = resolve(output);
if ([referencePath, beforePath, afterPath].some((source) => {
	const path = relative(destination, resolve(source));
	return path === "" || (!path.startsWith("..") && !isAbsolute(path));
})) throw new Error("Diff output directory must not contain a source image");

const crop = (image, x, y, width, height) => {
	const result = new PNG({ width, height });
	PNG.bitblt(image, result, x, y, width, height, 0, 0);
	return result;
};
await mkdir(output, { recursive: false });
for (const [name, x, y, width, height] of regions) {
	if (name === "object-mention" && skipMention) {
		console.log("object-mention: N/A (not compared)");
		continue;
	}
	const reference = crop(images[0], x, y, width, height);
	const positions = name === "object-mention" ? [[mention[0], mention[1]], [mention[2], mention[3]]] : [[x, y], [x, y]];
	const values = [];
	for (const [index, label] of ["before", "after"].entries()) {
		const image = crop(images[index + 1], ...positions[index], width, height);
		const difference = new PNG({ width, height });
		const pixels = pixelmatch(reference.data, image.data, difference.data, width, height, { threshold: 0.1 });
		values.push(Number((100 * pixels / (width * height)).toFixed(4)));
		const side = new PNG({ width: width * 2, height });
		PNG.bitblt(reference, side, 0, 0, width, height, 0, 0);
		PNG.bitblt(image, side, 0, 0, width, height, width, 0);
		const overlay = new PNG({ width, height });
		for (let i = 0; i < overlay.data.length; i++) {
			overlay.data[i] = Math.round((reference.data[i] + image.data[i]) / 2);
		}
		for (const [suffix, view] of [["", difference], ["-side", side], ["-overlay", overlay]]) {
			await writeFile(join(output, `${name}-${label}${suffix}.png`), PNG.sync.write(view), { flag: "wx" });
		}
	}
	console.log(`${name}: ${values[0].toFixed(4)}% -> ${values[1].toFixed(4)}%`);
}
