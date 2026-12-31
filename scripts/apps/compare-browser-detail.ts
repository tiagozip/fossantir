import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const [referencePath, localPath, outputDirectory, ...options] = process.argv.slice(2);
const registrations = options.filter((option) => option !== "--inspect");
if (!referencePath || !localPath || !outputDirectory || registrations.length > 1 || options.some((option) => option.startsWith("--") && option !== "--inspect")) throw new Error("Usage: bun scripts/apps/compare-browser-detail.ts reference.png local.png output-directory [registration.json] [--inspect] (1171x615 results or 1000x702 object view)");
const [registrationPath] = registrations;
const inspect = options.includes("--inspect");

let PNG: typeof import("pngjs").PNG;
let pixelmatch: typeof import("pixelmatch").default;
try {
	({ PNG } = await import("pngjs"));
	({ default: pixelmatch } = await import("pixelmatch"));
} catch {
	throw new Error("Install the optional comparison packages first: bun add --no-save pixelmatch pngjs");
}

const reference = PNG.sync.read(readFileSync(referencePath));
const local = PNG.sync.read(readFileSync(localPath));
const isSearch = reference.width === 1171 && reference.height === 615;
const isObject = reference.width === 1000 && reference.height === 702;
if ((!isSearch && !isObject) || local.width !== reference.width || ![reference.height, reference.height + 32].includes(local.height)) throw new Error("Expected a native 1171×615 reference or 1000×702 object view, with a same-size local capture and optional 32px shell");

const localOffsetY = local.height - reference.height;
const regions: readonly (readonly [string, number, number, number, number, number])[] = isSearch ? [
	["filters-heading", 5, 34, 110, 27, 0.1],
	["keyword-operator", 4, 66, 113, 30, 0.1],
	["keyword-input", 7, 90, 107, 23, 0.1],
	["type-heading", 6, 125, 109, 28, 0.1],
	["type-chip", 6, 157, 108, 29, 0.1],
	["filter-action", 7, 251, 108, 22, 0.1],
	["reader-actions", 1084, 46, 84, 32, 0.1],
	["reader-tabs", 378, 77, 320, 20, 0.1],
	["reader-tab-selected", 386, 78, 58, 18, 0.1],
	["properties-card", 385, 104, 382, 215, 0.1],
	["properties-body", 386, 133, 380, 185, 0.1],
	["links-divider", 985, 128, 40, 5, 0.1],
	["links-header", 776, 104, 384, 29, 0.1],
	["links-title", 777, 106, 64, 22, 0.1],
	["links-footer", 1082, 421, 76, 18, 0.1],
] : [
	["links-surface", 920, 76, 48, 16, 0.005],
	["links-footer", 895, 470, 80, 24, 0.1],
	["links-group", 503, 195, 170, 27, 0.1],
	["links-object", 657, 216, 140, 22, 0.1],
	["links-row-pitch", 505, 216, 150, 46, 0.1],
];
const overrides: unknown = registrationPath ? JSON.parse(readFileSync(registrationPath, "utf8")) : {};
if (!overrides || typeof overrides !== "object" || Array.isArray(overrides)) throw new Error("Registration must map crop names to [x, y] coordinates");
const registration = new Map<string, [number, number]>();
for (const [name, coordinates] of Object.entries(overrides)) {
	const region = regions.find(([key]) => key === name);
	if (!region) throw new Error(`Unknown registration crop: ${name}`);
	if (!Array.isArray(coordinates) || coordinates.length !== 2 || !coordinates.every(Number.isSafeInteger)) throw new Error(`Invalid registration coordinates: ${name}`);
	const [x, y] = coordinates;
	if (x < 0 || y < 0 || x + region[3] > local.width || y + localOffsetY + region[4] > local.height) throw new Error(`Registration crop is outside the local viewport: ${name}`);
	registration.set(name, [x, y]);
}
const outputs = [...regions.flatMap(([name]) => [join(outputDirectory, `${name}-diff.png`), ...(inspect ? [join(outputDirectory, `${name}-side.png`), join(outputDirectory, `${name}-overlay.png`)] : [])]), join(outputDirectory, "scores.json")];
if (outputs.some((path) => lstatSync(path, { throwIfNoEntry: false }))) throw new Error("Comparison outputs already exist; use a fresh output directory");
const created: string[] = [];
const writeExclusive = (path: string, content: Uint8Array | string) => {
	const fd = openSync(path, "wx");
	created.push(path);
	try {
		writeFileSync(fd, content);
	} finally {
		closeSync(fd);
	}
};
try {
	mkdirSync(outputDirectory, { recursive: true });
	const scores: Record<string, number> = {};
	const localOrigins: Record<string, [number, number]> = {};
	for (const [name, x, y, width, height, threshold] of regions) {
		const [localX, localY] = registration.get(name) ?? [x, y];
		localOrigins[name] = [localX, localY];
		const target = new PNG({ width, height });
		const actual = new PNG({ width, height });
		const diff = new PNG({ width, height });
		PNG.bitblt(reference, target, x, y, width, height, 0, 0);
		PNG.bitblt(local, actual, localX, localY + localOffsetY, width, height, 0, 0);
		const changed = pixelmatch(target.data, actual.data, diff.data, width, height, { threshold, includeAA: true });
		const score = 100 * changed / (width * height);
		scores[name] = score;
		writeExclusive(join(outputDirectory, `${name}-diff.png`), PNG.sync.write(diff));
		if (inspect) {
			const side = new PNG({ width: width * 2, height });
			PNG.bitblt(target, side, 0, 0, width, height, 0, 0);
			PNG.bitblt(actual, side, 0, 0, width, height, width, 0);
			const overlay = new PNG({ width, height });
			for (let index = 0; index < overlay.data.length; index += 4) {
				for (let channel = 0; channel < 3; channel++) overlay.data[index + channel] = Math.round((target.data[index + channel] + actual.data[index + channel]) / 2);
				overlay.data[index + 3] = 255;
			}
			writeExclusive(join(outputDirectory, `${name}-side.png`), PNG.sync.write(side));
			writeExclusive(join(outputDirectory, `${name}-overlay.png`), PNG.sync.write(overlay));
		}
		console.log(`${name}: ${score.toFixed(2)}%`);
	}
	writeExclusive(join(outputDirectory, "scores.json"), `${JSON.stringify({ reference: basename(referencePath), local: basename(localPath), localOffsetY, localOrigins, regions, scores }, null, 2)}\n`);
} catch (error) {
	for (const path of created) rmSync(path, { force: true });
	throw error;
}
