import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const regions = {
	"selected-dot": { x: 10, y: 122, width: 12, height: 12 },
	"active-marker-rail": { x: 10, y: 96, width: 12, height: 58 },
	"selected-label": { x: 30, y: 117, width: 100, height: 22 },
	"outline-title": { x: 20, y: 72, width: 140, height: 27 },
	"selected-outline": { x: 0, y: 64, width: 260, height: 176 },
};

const [referencePath, beforePath, afterPath, name, flag, ...extra] = process.argv.slice(2);
if (!Object.hasOwn(regions, name) || (flag !== undefined && flag !== "--require-match") || extra.length) {
	console.error(`Usage: bun scripts/dossier-states-diff.mjs <public-reference.png> <before.png> <after.png> <${Object.keys(regions).join("|")}> [--require-match]`);
	process.exitCode = 1;
} else {
	const [{ PNG }, { default: pixelmatch }] = await Promise.all([import("pngjs"), import("pixelmatch")]).catch(() => {
		throw new Error("Install temporary image dependencies with bun add --no-save pngjs pixelmatch");
	});
	const [reference, before, after] = [referencePath, beforePath, afterPath].map((path) => PNG.sync.read(readFileSync(path)));
	const { x, y, width, height } = regions[name];
	if (![reference, before, after].every((png) => png.width === 1165 && png.height === 701)) {
		throw new Error("All input screenshots must be 1165×701 native viewport pixels");
	}
	const crop = (png) => {
		const out = new PNG({ width, height });
		PNG.bitblt(png, out, x, y, width, height, 0, 0);
		return out;
	};
	const source = crop(reference);
	const outputDirectory = mkdtempSync(join(tmpdir(), "dossier-states-diff-"));
	const result = {};
	for (const [label, image] of [["before", before], ["after", after]]) {
		const current = crop(image);
		const diff = new PNG({ width, height });
		const pixels = pixelmatch(source.data, current.data, diff.data, width, height, { threshold: 0.1 });
		const side = new PNG({ width: width * 2, height });
		PNG.bitblt(source, side, 0, 0, width, height, 0, 0);
		PNG.bitblt(current, side, 0, 0, width, height, width, 0);
		const overlay = new PNG({ width, height });
		for (let i = 0; i < source.data.length; i++) overlay.data[i] = i % 4 === 3 ? 255 : Math.round((source.data[i] + current.data[i]) / 2);
		writeFileSync(join(outputDirectory, `${name}-${label}-diff.png`), PNG.sync.write(diff), { flag: "wx" });
		writeFileSync(join(outputDirectory, `${name}-${label}-side.png`), PNG.sync.write(side), { flag: "wx" });
		writeFileSync(join(outputDirectory, `${name}-${label}-overlay.png`), PNG.sync.write(overlay), { flag: "wx" });
		result[label] = { pixels, percent: Number(((100 * pixels) / (width * height)).toFixed(4)) };
	}
	console.log(JSON.stringify({ region: name, outputDirectory, bounds: { x, y, width, height }, ...result }, null, 2));
	if (flag === "--require-match" && 50 * result.after.pixels >= width * height) {
		console.error(`${name}: after difference ${result.after.percent}% is not below 2%`);
		process.exitCode = 2;
	}
}
