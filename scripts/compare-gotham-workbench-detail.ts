import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type Region = { x: number; y: number; width: number; height: number };

const loadDeps = async () =>
	Promise.all([import("pixelmatch"), import("pngjs")]).catch(() => {
		throw new Error("install optional comparison dependencies with: bun add --no-save pixelmatch pngjs");
	});

export const compareBuffers = async (expected: Uint8Array, actual: Uint8Array, width: number, height: number, threshold = 0.1) => {
	if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0 || !Number.isSafeInteger(width * height * 4)) throw new Error("image dimensions must be positive safe integers");
	if (expected.length !== width * height * 4 || actual.length !== width * height * 4) throw new Error("pixel buffers must match image dimensions");
	if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) throw new Error("threshold must be between 0 and 1");
	const [{ default: pixelmatch }] = await loadDeps();
	const diff = new Uint8Array(width * height * 4);
	const different = pixelmatch(expected, actual, diff, width, height, { threshold });
	const total = width * height;
	const overlay = new Uint8Array(width * height * 4);
	for (let i = 0; i < expected.length; i++) overlay[i] = Math.round((expected[i] + actual[i]) / 2);
	return { different, total, percent: (100 * different) / total, underTwoPercent: different * 50 < total, diff, overlay };
};

export const cropPng = async (bytes: Uint8Array, region: Region) => {
	if ([region.x, region.y, region.width, region.height].some((value) => !Number.isSafeInteger(value))) throw new Error("crop coordinates must be safe integers");
	if (bytes.length < 24 || !Buffer.from(bytes.subarray(0, 8)).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
		throw new Error("invalid PNG input");
	}
	const [, { PNG }] = await loadDeps();
	const source = PNG.sync.read(Buffer.from(bytes));
	if (region.x < 0 || region.y < 0 || region.width <= 0 || region.height <= 0 || region.x + region.width > source.width || region.y + region.height > source.height) {
		throw new Error(`crop lies outside ${source.width}x${source.height}`);
	}
	const target = new PNG({ width: region.width, height: region.height });
	PNG.bitblt(source, target, region.x, region.y, region.width, region.height, 0, 0);
	return target.data;
};

export const compareFiles = async (referencePath: string, actualPath: string, referenceRegion: Region, actualRegion: Region, threshold = 0.1, outDir?: string, label = "pane") => {
	if (referenceRegion.width !== actualRegion.width || referenceRegion.height !== actualRegion.height) {
		throw new Error("crop dimensions must match");
	}
	const expected = await cropPng(readFileSync(referencePath), referenceRegion);
	const actual = await cropPng(readFileSync(actualPath), actualRegion);
	const result = await compareBuffers(expected, actual, referenceRegion.width, referenceRegion.height, threshold);
	if (outDir) {
		if (!/^[a-zA-Z0-9_-]+$/.test(label)) throw new Error(`invalid output label: ${label}`);
		const [, { PNG }] = await loadDeps();
		mkdirSync(outDir, { recursive: true });
		const { width, height } = referenceRegion;
		const pair = new PNG({ width: width * 2, height });
		PNG.bitblt({ width, height, data: expected }, pair, 0, 0, width, height, 0, 0);
		PNG.bitblt({ width, height, data: actual }, pair, 0, 0, width, height, width, 0);
		for (const [kind, data] of [["diff", result.diff], ["overlay", result.overlay]] as const) {
			const png = new PNG({ width, height });
			png.data = Buffer.from(data);
			writeFileSync(join(outDir, `${label}-${kind}.png`), PNG.sync.write(png), { flag: "wx" });
		}
		writeFileSync(join(outDir, `${label}-pair.png`), PNG.sync.write(pair), { flag: "wx" });
	}
	return result;
};

const parseRegion = (spec: string): Region => {
	const parts = spec.split(",").map(Number);
	if (parts.length !== 4 || parts.some((n) => !Number.isSafeInteger(n))) throw new Error(`expected x,y,width,height, got ${spec}`);
	return { x: parts[0], y: parts[1], width: parts[2], height: parts[3] };
};

if (import.meta.main) {
	const args = process.argv.slice(2);
	const requireMatch = args.includes("--require-match");
	const outIndex = args.indexOf("--out");
	const outDir = outIndex >= 0 ? args[outIndex + 1] : undefined;
	if (outIndex >= 0 && (!outDir || outDir.startsWith("--"))) throw new Error("--out requires a directory");
	const positional = args.filter((arg, index) => arg !== "--require-match" && (outIndex < 0 || (index !== outIndex && index !== outIndex + 1)));
	const [referencePath, actualPath, refSpec, actualSpec, thresholdText] = positional;
	if (!referencePath || !actualPath || !refSpec || !actualSpec) {
		throw new Error("usage: bun scripts/compare-gotham-workbench-detail.ts reference.png actual.png refX,refY,w,h actX,actY,w,h [threshold] [--out dir] [--require-match]");
	}
	const result = await compareFiles(referencePath, actualPath, parseRegion(refSpec), parseRegion(actualSpec), thresholdText ? Number(thresholdText) : 0.1, outDir);
	console.log(`${result.different}/${result.total}\t${result.percent.toFixed(4)}%`);
	if (requireMatch && !result.underTwoPercent) process.exit(2);
}
