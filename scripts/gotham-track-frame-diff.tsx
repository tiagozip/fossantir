import { execFileSync } from "node:child_process";
import { lstat, mkdir, open, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Button } from "@blueprintjs/core";
import { renderToStaticMarkup } from "react-dom/server";
import { TrackPanelFrame } from "../web/gotham/gaia-track-frame";
import { cropPixels, pixelPercent, removeTrackedFiles, type TrackedFile, writeTrackedFile } from "./gotham-track-frame-pixels";

const root = resolve(import.meta.dirname, "..");
const baseline = process.env.TRACK_FRAME_BASELINE ?? "540baacb";
if (!/^[0-9a-f]{7,40}$/.test(baseline)) throw new Error("TRACK_FRAME_BASELINE must be a Git commit hash");
const referencePath = process.env.TRACK_FRAME_REFERENCE;
const output = process.env.TRACK_FRAME_OUTPUT;
if (!referencePath || !output) throw new Error("Set TRACK_FRAME_REFERENCE and TRACK_FRAME_OUTPUT to a 1203x616 PNG and a scratch directory");
let pixelmatch: typeof import("pixelmatch").default;
let chromium: typeof import("playwright").chromium;
let PNG: typeof import("pngjs").PNG;
try {
	[{ default: pixelmatch }, { chromium }, { PNG }] = await Promise.all([import("pixelmatch"), import("playwright"), import("pngjs")]);
} catch (error) {
	throw new Error("Install optional comparison tools with bun add --no-save pixelmatch pngjs playwright and install Playwright Chromium", { cause: error });
}
let reference: InstanceType<typeof PNG>;
try {
	reference = PNG.sync.read(await readFile(referencePath));
} catch (error) {
	throw new Error(`Could not decode TRACK_FRAME_REFERENCE as PNG: ${referencePath}`, { cause: error });
}
if (reference.width !== 1203 || reference.height !== 616) throw new Error("Reference must be 1203x616");
const currentCss = await readFile(resolve(root, "web/gotham/gotham.css"), "utf8");
let beforeCss: string;
try {
	beforeCss = execFileSync("git", ["show", `${baseline}:web/gotham/gotham.css`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
} catch {
	throw new Error(`Baseline ${baseline} is unavailable in this checkout. Set TRACK_FRAME_BASELINE to a local commit with web/gotham/gotham.css`);
}
const blueprint = await readFile(resolve(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css"), "utf8");
const scenarios = ["default", "focused", "no-footer", "toolbar", "collapsed", "narrow"] as const;
const regions = { "list-well": { x: 40, y: 400, width: 140, height: 120 }, "search-fill": { x: 160, y: 65, width: 48, height: 7 } } as const;
const outputNames = ["before", "after"].flatMap((version) => [...scenarios.flatMap((scenario) => [`${version}-${scenario}.png`, `${version}-${scenario}-diff.png`]), ...Object.keys(regions).map((name) => `${version}-${name}-diff.png`)]);
for (const name of outputNames) {
	const path = resolve(output, name);
	if (await lstat(path).then(() => true, (error) => {
		if (error.code === "ENOENT") return false;
		throw error;
	})) throw new Error(`Refusing to overwrite existing comparison output: ${path}`);
}
await mkdir(output, { recursive: true });
const created: TrackedFile[] = [];
const writeNewPng = (name: string, bytes: Uint8Array) => writeTrackedFile(resolve(output, name), bytes, created, open);
let completed = false;
const browser = await chromium.launch();
try {
	const page = await browser.newPage({ viewport: { width: 1203, height: 616 } });
const results: Record<string, { before?: number; after?: number }> = {};
for (const version of ["before", "after"] as const) {
	const css = version === "before" ? beforeCss : currentCss;
	for (const scenario of scenarios) {
		const frame = renderToStaticMarkup(
			<TrackPanelFrame title="Live tracks" count={12} query="" onQuery={() => {}} onClose={() => {}} toolbar={<Button small variant="minimal" icon="bookmark" aria-label="My objects" active={scenario === "toolbar"} />} footer={scenario === "no-footer" ? undefined : "12 moving objects"}>
				<div>Track one</div><div>Track two</div>
			</TrackPanelFrame>,
		);
		const width = scenario === "narrow" ? 800 : 1203;
		await page.setViewportSize({ width, height: 616 });
		await page.setContent(`<html class="bp6-dark"><head><style>${blueprint}\n${css}\nhtml,body{margin:0;width:100%;height:100%;font:14px Arial,sans-serif}.scene{display:flex;width:100%;height:100%}.map{flex:1;background:linear-gradient(135deg,#293c46,#16242b)}</style></head><body class="bp6-dark"><div class="scene"><nav class="gx-side-rail"></nav>${scenario === "collapsed" ? "" : frame}<main class="map"></main></div></body></html>`);
		if (scenario === "focused") await page.getByPlaceholder("Search tracks").focus();
		const screenshotBytes = await page.screenshot();
		await writeNewPng(`${version}-${scenario}.png`, screenshotBytes);
		const screenshot = PNG.sync.read(screenshotBytes);
		const refCrop = cropPixels(reference, { x: 0, y: 0, width, height: 616 });
		const diff = new PNG({ width, height: 616 });
		const changed = pixelmatch(refCrop.data, screenshot.data, diff.data, width, 616, { threshold: 0.1 });
		await writeNewPng(`${version}-${scenario}-diff.png`, PNG.sync.write(diff));
		results[scenario] ??= {};
		results[scenario][version] = pixelPercent(changed, width, 616);
	}
}
const chrome: Record<string, Record<string, number>> = {};
for (const [name, bounds] of Object.entries(regions)) {
	const expected = cropPixels(reference, bounds);
	chrome[name] = {};
	for (const version of ["before", "after"] as const) {
		const actual = PNG.sync.read(await readFile(resolve(output, `${version}-default.png`)));
		const crop = cropPixels(actual, bounds);
		const diff = new PNG({ width: bounds.width, height: bounds.height });
		const changed = pixelmatch(expected.data, crop.data, diff.data, bounds.width, bounds.height, { threshold: 0.01 });
		await writeNewPng(`${version}-${name}-diff.png`, PNG.sync.write(diff));
		chrome[name][version] = pixelPercent(changed, bounds.width, bounds.height);
	}
}
const narrow = PNG.sync.read(await readFile(`${output}/after-narrow.png`));
const narrowRegions = Object.fromEntries(
	[["leftWorkArea", 0, 352], ["mapArea", 352, 448]].map(([name, x, width]) => {
		const bounds = { x: Number(x), y: 0, width: Number(width), height: 616 };
		const referenceCrop = cropPixels(reference, bounds);
		const actualCrop = cropPixels(narrow, bounds);
		const changed = pixelmatch(referenceCrop.data, actualCrop.data, null, actualCrop.width, actualCrop.height, { threshold: 0.1 });
		return [name, pixelPercent(changed, actualCrop.width, actualCrop.height)];
	}),
);
console.log(JSON.stringify({ states: results, listWellChrome: chrome["list-well"], searchFillChrome: chrome["search-fill"], narrowRegions }, null, 2));
completed = true;
} finally {
	if (!completed) await removeTrackedFiles(created);
	await browser.close();
}
