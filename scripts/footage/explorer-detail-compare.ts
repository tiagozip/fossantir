import { closeSync, fstatSync, lstatSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";

type Image = { width: number; height: number; data: Uint8Array };
type Region = { name: string; width: number; height: number; reference: { x: number; y: number }; actual: { x: number; y: number } };

export const regions: Region[] = [
	{ name: "left-detail", width: 194, height: 519, reference: { x: 41, y: 134 }, actual: { x: 1, y: 32 } },
	{ name: "path-detail", width: 191, height: 260, reference: { x: 969, y: 134 }, actual: { x: 970, y: 32 } },
];

export const filterStepRegions: Region[] = [
	{ name: "filter-step", width: 172, height: 77, reference: { x: 980, y: 349 }, actual: { x: 980, y: 126 } },
	{ name: "filter-description", width: 128, height: 42, reference: { x: 1004, y: 357 }, actual: { x: 997, y: 134 } },
];

export const filterHeadingRegions: Region[] = [{ name: "filter-heading", width: 68, height: 15, reference: { x: 975, y: 154 }, actual: { x: 978, y: 68 } }];

const validate = (image: Image, label: string) => {
	if (image.width !== 1161 || image.height !== 653) throw new Error(`${label} must be a native 1161x653 PNG; do not resize it`);
	if (image.data.length !== image.width * image.height * 4) throw new Error(`${label} must contain complete RGBA pixel data`);
};

const presets = {
	panes: regions,
	"back-glyph": [{ name: "back-glyph", width: 16, height: 16, reference: { x: 977, y: 66 }, actual: { x: 210, y: 39 } }],
	"selected-property": [
		{ name: "selected-row", width: 182, height: 17, reference: { x: 46, y: 235 }, actual: { x: 6, y: 118 } },
		{ name: "selected-fill", width: 25, height: 6, reference: { x: 145, y: 240 }, actual: { x: 105, y: 123 } },
		{ name: "selected-strip", width: 25, height: 17, reference: { x: 145, y: 235 }, actual: { x: 105, y: 118 } },
	],
	"title-resource": [
		{ name: "resource-slot", width: 16, height: 16, reference: { x: 977, y: 100 }, actual: { x: 978, y: 39 } },
		{ name: "resource-context", width: 20, height: 20, reference: { x: 975, y: 98 }, actual: { x: 976, y: 37 } },
	],
	"property-tree": [
		{ name: "property-heading", width: 192, height: 15, reference: { x: 40, y: 138 }, actual: { x: 0, y: 83 } },
		{ name: "property-heading-text", width: 104, height: 15, reference: { x: 48, y: 138 }, actual: { x: 8, y: 83 } },
		{ name: "property-coverage", width: 37, height: 48, reference: { x: 189, y: 158 }, actual: { x: 148, y: 103 } },
	],
	"filter-step": filterStepRegions,
	"filter-heading": filterHeadingRegions,
	"filter-glyph": [{ name: "filter-glyph", width: 21, height: 15, reference: { x: 981, y: 355 }, actual: { x: 978, y: 102 } }],
	"filter-count": [
		{ name: "objects-label", width: 65, height: 14, reference: { x: 980, y: 401 }, actual: { x: 980, y: 141 } },
		{ name: "count-row", width: 173, height: 14, reference: { x: 980, y: 401 }, actual: { x: 980, y: 141 } },
		{ name: "mounted-step", width: 172, height: 77, reference: { x: 980, y: 349 }, actual: { x: 980, y: 92 } },
	],
	"live-filter-actions": [
		{ name: "live-filter-header", width: 192, height: 36, reference: { x: 969, y: 145 }, actual: { x: 969, y: 89 } },
		{ name: "live-filter-actions", width: 120, height: 24, reference: { x: 1035, y: 150 }, actual: { x: 1035, y: 94 } },
	],
	"filter-header-band": [
		{ name: "filter-header-band", width: 191, height: 34, reference: { x: 970, y: 144 }, actual: { x: 970, y: 90 } },
		{ name: "filter-header-border", width: 191, height: 1, reference: { x: 970, y: 144 }, actual: { x: 970, y: 90 } },
	],
	"live-filter-count": [
		{ name: "live-objects-label", width: 65, height: 14, reference: { x: 980, y: 401 }, actual: { x: 980, y: 173 } },
		{ name: "live-count-row", width: 173, height: 14, reference: { x: 980, y: 401 }, actual: { x: 980, y: 173 } },
		{ name: "live-step", width: 172, height: 77, reference: { x: 980, y: 349 }, actual: { x: 980, y: 124 } },
	],
	"remove-step": [
		{ name: "remove-first-step", width: 20, height: 20, reference: { x: 1132, y: 187 }, actual: { x: 1133, y: 100 } },
		{ name: "remove-nationality-step", width: 20, height: 20, reference: { x: 1132, y: 349 }, actual: { x: 1133, y: 100 } },
	],
	"source-label": [{ name: "source-label", width: 94, height: 20, reference: { x: 977, y: 120 }, actual: { x: 1006, y: 34 } }],
	"results-footer": [
		{ name: "results-label", width: 53, height: 21, reference: { x: 996, y: 541 }, actual: { x: 978, y: 592 } },
		{ name: "results-footer", width: 192, height: 122, reference: { x: 969, y: 531 }, actual: { x: 969, y: 531 } },
		{ name: "view-results-button", width: 175, height: 22, reference: { x: 978, y: 622 }, actual: { x: 978, y: 622 } },
	],
} satisfies Record<string, Region[]>;

export type ExplorerDetailPreset = keyof typeof presets;

const lumaAt = (image: Image, x: number, y: number) => {
	const offset = (y * image.width + x) * 4;
	return 0.3 * image.data[offset] + 0.59 * image.data[offset + 1] + 0.11 * image.data[offset + 2];
};

const medianBackgroundLuma = (image: Image, origin: { x: number; y: number }, width: number, height: number) => {
	const samples: number[] = [];
	const stepX = Math.max(1, Math.floor(width / 12));
	const stepY = Math.max(1, Math.floor(height / 12));
	for (let y = 0; y < height; y += stepY) {
		for (let x = 0; x < width; x += stepX) samples.push(lumaAt(image, origin.x + x, origin.y + y));
	}
	samples.sort((a, b) => a - b);
	return samples[Math.floor(samples.length / 2)] ?? 0;
};

export const detailRegionMae = (reference: Image, actual: Image, preset: ExplorerDetailPreset = "panes") => {
	validate(reference, "reference");
	validate(actual, "actual");
	return presets[preset].map((region) => {
		for (const [image, origin] of [[reference, region.reference], [actual, region.actual]] as const) {
			if (origin.x < 0 || origin.y < 0 || origin.x + region.width > image.width || origin.y + region.height > image.height) throw new Error(`${region.name} exceeds image bounds`);
		}
		let sum = 0;
		for (let y = 0; y < region.height; y++) {
			for (let x = 0; x < region.width; x++) {
				const from = ((region.reference.y + y) * reference.width + region.reference.x + x) * 4;
				const to = ((region.actual.y + y) * actual.width + region.actual.x + x) * 4;
				sum += Math.abs(reference.data[from] - actual.data[to]) + Math.abs(reference.data[from + 1] - actual.data[to + 1]) + Math.abs(reference.data[from + 2] - actual.data[to + 2]);
			}
		}
		return { ...region, mae: sum / (3 * region.width * region.height) };
	});
};

export const compareExplorerDetailChrome = (reference: Image, actual: Image, mismatch: (before: Uint8Array, after: Uint8Array, output: Uint8Array, width: number, height: number) => number, preset: ExplorerDetailPreset = "panes") => {
	validate(reference, "reference");
	validate(actual, "actual");
	return presets[preset].map((region) => {
		for (const [image, origin] of [[reference, region.reference], [actual, region.actual]] as const) {
			if (origin.x < 0 || origin.y < 0 || origin.x + region.width > image.width || origin.y + region.height > image.height) throw new Error(`${region.name} exceeds image bounds`);
		}
		const refBg = medianBackgroundLuma(reference, region.reference, region.width, region.height);
		const actBg = medianBackgroundLuma(actual, region.actual, region.width, region.height);
		const inked = (x: number, y: number) => {
			for (let dy = -2; dy <= 2; dy++) {
				for (let dx = -2; dx <= 2; dx++) {
					const px = x + dx;
					const py = y + dy;
					if (px < 0 || py < 0 || px >= region.width || py >= region.height) continue;
					if (Math.abs(lumaAt(reference, region.reference.x + px, region.reference.y + py) - refBg) > 10) return true;
					if (Math.abs(lumaAt(actual, region.actual.x + px, region.actual.y + py) - actBg) > 10) return true;
				}
			}
			return false;
		};
		const before = new Uint8Array(region.width * region.height * 4).fill(255);
		const after = new Uint8Array(before.length).fill(255);
		const diff = new Uint8Array(before.length);
		let kept = 0;
		let maeSum = 0;
		for (let y = 0; y < region.height; y++) {
			for (let x = 0; x < region.width; x++) {
				if (inked(x, y)) continue;
				const from = ((region.reference.y + y) * reference.width + region.reference.x + x) * 4;
				const to = ((region.actual.y + y) * actual.width + region.actual.x + x) * 4;
				const target = (y * region.width + x) * 4;
				for (let channel = 0; channel < 4; channel++) {
					before[target + channel] = reference.data[from + channel];
					after[target + channel] = actual.data[to + channel];
				}
				maeSum += Math.abs(reference.data[from] - actual.data[to]) + Math.abs(reference.data[from + 1] - actual.data[to + 1]) + Math.abs(reference.data[from + 2] - actual.data[to + 2]);
				kept++;
			}
		}
		const pixels = mismatch(before, after, diff, region.width, region.height);
		if (!Number.isInteger(pixels) || pixels < 0 || pixels > region.width * region.height) throw new Error("Invalid mismatch pixel count");
		return { ...region, kept, pixels, percent: kept ? (pixels * 100) / kept : 0, mae: kept ? maeSum / (3 * kept) : 0 };
	});
};

export const compareExplorerDetail = (reference: Image, actual: Image, mismatch: (before: Uint8Array, after: Uint8Array, output: Uint8Array, width: number, height: number) => number, preset: ExplorerDetailPreset = "panes") => {
	validate(reference, "reference");
	validate(actual, "actual");
	return presets[preset].map((region) => {
		for (const [image, origin] of [[reference, region.reference], [actual, region.actual]] as const) {
			if (origin.x < 0 || origin.y < 0 || origin.x + region.width > image.width || origin.y + region.height > image.height) throw new Error(`${region.name} exceeds image bounds`);
		}
		const before = new Uint8Array(region.width * region.height * 4);
		const after = new Uint8Array(before.length);
		const diff = new Uint8Array(before.length);
		for (let y = 0; y < region.height; y++) {
			for (let x = 0; x < region.width; x++) {
				for (let channel = 0; channel < 4; channel++) {
					const to = (y * region.width + x) * 4 + channel;
					before[to] = reference.data[((region.reference.y + y) * reference.width + region.reference.x + x) * 4 + channel];
					after[to] = actual.data[((region.actual.y + y) * actual.width + region.actual.x + x) * 4 + channel];
				}
			}
		}
		const pixels = mismatch(before, after, diff, region.width, region.height);
		if (!Number.isInteger(pixels) || pixels < 0 || pixels > region.width * region.height) throw new Error("Invalid mismatch pixel count");
		return { ...region, pixels, percent: (pixels * 100) / (region.width * region.height), diff };
	});
};

export const writeExplorerDetailDiffs = (outputs: { path: string; data: Uint8Array }[], write = writeFileSync) => {
	const created: Array<{ path: string; dev: number; ino: number }> = [];
	try {
		for (const { path, data } of outputs) {
			const fd = openSync(path, "wx");
			try {
				const { dev, ino } = fstatSync(fd);
				created.push({ path, dev, ino });
				write(fd, data);
			} finally {
				closeSync(fd);
			}
		}
	} catch (error) {
		for (const { path, dev, ino } of created) {
			const current = lstatSync(path, { throwIfNoEntry: false });
			if (current && current.dev === dev && current.ino === ino) unlinkSync(path);
		}
		throw error;
	}
};

export const compareExplorerDetailFiles = async (referencePath: string, actualPath: string, outputPrefix?: string, preset: ExplorerDetailPreset = "panes") => {
	let PNG: typeof import("pngjs").PNG;
	let pixelmatch: typeof import("pixelmatch").default;
	try {
		[{ PNG }, { default: pixelmatch }] = await Promise.all([import("pngjs"), import("pixelmatch")]);
	} catch {
		throw new Error("Install optional comparison packages with: bun add --no-save pixelmatch pngjs");
	}
	const result = compareExplorerDetail(PNG.sync.read(readFileSync(referencePath)), PNG.sync.read(readFileSync(actualPath)), (before, after, output, width, height) => pixelmatch(before, after, output, width, height, { threshold: 0.1 }), preset);
	if (outputPrefix) writeExplorerDetailDiffs(result.map(({ name, width, height, diff }) => ({ path: `${outputPrefix}-${name}.png`, data: PNG.sync.write({ width, height, data: Buffer.from(diff) } as import("pngjs").PNG) })));
	return result.map(({ diff: _, ...row }) => row);
};

if (import.meta.main) {
	const args = process.argv.slice(2);
	const takesPreset = args[0]?.startsWith("--");
	const candidate = takesPreset ? args[0].slice(2) : "panes";
	const [referencePath, actualPath, outputPrefix] = takesPreset ? args.slice(1) : args;
	if (!referencePath || !actualPath || !Object.hasOwn(presets, candidate)) {
		throw new Error("Usage: bun scripts/footage/explorer-detail-compare.ts [--back-glyph|--selected-property|--title-resource|--property-tree|--filter-step|--filter-heading|--filter-glyph|--filter-count|--live-filter-actions|--live-filter-count|--remove-step|--source-label|--results-footer] reference.png actual.png [diff-prefix]");
	}
	const preset = candidate as ExplorerDetailPreset;
	console.log(JSON.stringify(await compareExplorerDetailFiles(referencePath, actualPath, outputPrefix, preset), null, 2));
}
