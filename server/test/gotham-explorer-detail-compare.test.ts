import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareExplorerDetail, compareExplorerDetailChrome, compareExplorerDetailFiles, detailRegionMae, regions, writeExplorerDetailDiffs } from "../../scripts/footage/explorer-detail-compare";

const frame = () => ({ width: 1161, height: 653, data: new Uint8Array(1161 * 653 * 4) });
const mismatch = (a: Uint8Array, b: Uint8Array) => {
	let pixels = 0;
	for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i]) pixels++;
	return pixels;
};

test("compares independently registered native detail regions", () => {
	const reference = frame();
	const actual = frame();
	for (const region of regions) {
		reference.data[(region.reference.y * reference.width + region.reference.x) * 4] = 255;
		actual.data[(region.actual.y * actual.width + region.actual.x) * 4] = 255;
	}
	const same = compareExplorerDetail(reference, actual, mismatch);
	expect(same.map((r) => r.pixels)).toEqual([0, 0]);
	actual.data[(32 * actual.width + 970) * 4] = 0;
	const changed = compareExplorerDetail(reference, actual, mismatch);
	expect(changed.map((r) => r.pixels)).toEqual([0, 1]);
	expect(changed[1].percent).toBeCloseTo(100 / (191 * 260));
});

test("registers the filter-step fixture without changing its crop denominator", () => {
	const reference = frame();
	const actual = frame();
	reference.data[(349 * reference.width + 980) * 4] = 255;
	actual.data[(126 * actual.width + 980) * 4] = 255;
	reference.data[(357 * reference.width + 1004) * 4] = 255;
	actual.data[(134 * actual.width + 997) * 4] = 255;
	const result = compareExplorerDetail(reference, actual, mismatch, "filter-step");
	expect(result.map(({ name, width, height }) => ({ name, width, height }))).toEqual([
		{ name: "filter-step", width: 172, height: 77 },
		{ name: "filter-description", width: 128, height: 42 },
	]);
	expect(result.map((r) => r.pixels)).toEqual([2, 0]);
	actual.data[(134 * actual.width + 997) * 4] = 0;
	const changed = compareExplorerDetail(reference, actual, mismatch, "filter-step");
	expect(changed[1].pixels).toBe(1);
	expect(changed[1].percent).toBeCloseTo(100 / (128 * 42));
});

test("registers only the back glyph slot in both frames", () => {
	const reference = frame();
	const actual = frame();
	reference.data[(66 * reference.width + 977) * 4] = 255;
	actual.data[(39 * actual.width + 210) * 4] = 255;
	actual.data[(39 * actual.width + 226) * 4] = 255;
	actual.data[(54 * actual.width + 225) * 4] = 255;
	const [glyph] = compareExplorerDetail(reference, actual, mismatch, "back-glyph");
	expect([glyph.width, glyph.height, glyph.pixels]).toEqual([16, 16, 1]);
	expect(glyph.percent).toBeCloseTo(100 / 256);
});

test("registers the selected property fill separately from the row edges", () => {
	const reference = frame();
	const actual = frame();
	reference.data[(240 * reference.width + 145) * 4] = 255;
	actual.data[(123 * actual.width + 105) * 4] = 255;
	actual.data[(118 * actual.width + 105) * 4] = 255;
	actual.data[(118 * actual.width + 6) * 4] = 255;
	const [row, fill, strip] = compareExplorerDetail(reference, actual, mismatch, "selected-property");
	expect([row.width, row.height, row.pixels]).toEqual([182, 17, 2]);
	expect([fill.width, fill.height, fill.pixels]).toEqual([25, 6, 0]);
	expect([strip.width, strip.height, strip.pixels]).toEqual([25, 17, 1]);
	expect(strip.percent).toBeCloseTo(100 / 425);
});

test("registers the title resource slot and its surrounding context", () => {
	const reference = frame();
	const actual = frame();
	reference.data[(100 * reference.width + 977) * 4] = 255;
	actual.data[(39 * actual.width + 978) * 4] = 255;
	actual.data[(37 * actual.width + 976) * 4] = 255;
	const [slot, context] = compareExplorerDetail(reference, actual, mismatch, "title-resource");
	expect([slot.width, slot.height, slot.pixels]).toEqual([16, 16, 0]);
	expect([context.width, context.height, context.pixels]).toEqual([20, 20, 1]);
	expect(context.percent).toBe(0.25);
});

test("registers the property heading and full coverage bars to the mounted tree", () => {
	const reference = frame();
	const actual = frame();
	reference.data[(138 * reference.width + 48) * 4] = 255;
	actual.data[(83 * actual.width + 8) * 4] = 255;
	reference.data[(158 * reference.width + 189) * 4] = 255;
	actual.data[(103 * actual.width + 148) * 4] = 255;
	const same = compareExplorerDetail(reference, actual, mismatch, "property-tree");
	expect(same.map(({ width, height, pixels }) => [width, height, pixels])).toEqual([[192, 15, 0], [104, 15, 0], [37, 48, 0]]);
	actual.data[(150 * actual.width + 184) * 4] = 255;
	const changed = compareExplorerDetail(reference, actual, mismatch, "property-tree");
	expect(changed[2].percent).toBeCloseTo(100 / 1776);
});

test("registers the native filter heading without clipping its initial glyph", () => {
	const reference = frame();
	const actual = frame();
	reference.data[(154 * reference.width + 975) * 4] = 255;
	actual.data[(68 * actual.width + 978) * 4] = 255;
	const same = compareExplorerDetail(reference, actual, mismatch, "filter-heading");
	expect(same.map(({ name, width, height, pixels }) => ({ name, width, height, pixels }))).toEqual([{ name: "filter-heading", width: 68, height: 15, pixels: 0 }]);
	actual.data[(68 * actual.width + 978) * 4] = 0;
	const changed = compareExplorerDetail(reference, actual, mismatch, "filter-heading");
	expect(changed[0].pixels).toBe(1);
	expect(changed[0].percent).toBeCloseTo(100 / 1020);
});

test("registers the mounted count and footer crops with fixed denominators", () => {
	const reference = frame();
	const actual = frame();
	reference.data[(401 * reference.width + 980) * 4] = 255;
	reference.data[(541 * reference.width + 996) * 4] = 255;
	actual.data[(141 * actual.width + 980) * 4] = 255;
	actual.data[(592 * actual.width + 978) * 4] = 255;
	const count = compareExplorerDetail(reference, actual, mismatch, "filter-count");
	const footer = compareExplorerDetail(reference, actual, mismatch, "results-footer");
	expect(count.map(({ width, height, pixels }) => [width, height, pixels])).toEqual([[65, 14, 0], [173, 14, 0], [172, 77, 2]]);
	expect(footer.map(({ width, height, pixels }) => [width, height, pixels])).toEqual([[53, 21, 0], [192, 122, 2], [175, 22, 0]]);
	actual.data[(141 * actual.width + 980) * 4] = 0;
	actual.data[(592 * actual.width + 978) * 4] = 0;
	expect(compareExplorerDetail(reference, actual, mismatch, "filter-count")[0].percent).toBeCloseTo(100 / 910);
	expect(compareExplorerDetail(reference, actual, mismatch, "results-footer")[0].percent).toBeCloseTo(100 / 1113);
});

test("registers the live filter header and action crops", () => {
	const reference = frame();
	const actual = frame();
	reference.data[(150 * reference.width + 1035) * 4] = 255;
	actual.data[(94 * actual.width + 1035) * 4] = 255;
	const same = compareExplorerDetail(reference, actual, mismatch, "live-filter-actions");
	expect(same.map(({ width, height, pixels }) => [width, height, pixels])).toEqual([[192, 36, 0], [120, 24, 0]]);
	actual.data[(94 * actual.width + 1035) * 4] = 0;
	const changed = compareExplorerDetail(reference, actual, mismatch, "live-filter-actions");
	expect(changed[0].percent).toBeCloseTo(100 / 6912);
	expect(changed[1].percent).toBeCloseTo(100 / 2880);
});

test("registers the live count and step crops without changing the synthetic preset", () => {
	const reference = frame();
	const actual = frame();
	reference.data[(401 * reference.width + 980) * 4] = 255;
	actual.data[(173 * actual.width + 980) * 4] = 255;
	const same = compareExplorerDetail(reference, actual, mismatch, "live-filter-count");
	expect(same.map(({ width, height, pixels }) => [width, height, pixels])).toEqual([[65, 14, 0], [173, 14, 0], [172, 77, 2]]);
	actual.data[(173 * actual.width + 980) * 4] = 0;
	const changed = compareExplorerDetail(reference, actual, mismatch, "live-filter-count");
	expect(changed[0].percent).toBeCloseTo(100 / 910);
	expect(changed[1].percent).toBeCloseTo(100 / 2422);
});

test("registers the filter glyph crop without resizing", () => {
	const reference = frame();
	const actual = frame();
	reference.data[(355 * reference.width + 981) * 4] = 255;
	actual.data[(102 * actual.width + 978) * 4] = 255;
	const [same] = compareExplorerDetail(reference, actual, mismatch, "filter-glyph");
	expect([same.width, same.height, same.pixels]).toEqual([21, 15, 0]);
	actual.data[(116 * actual.width + 998) * 4] = 255;
	const [changed] = compareExplorerDetail(reference, actual, mismatch, "filter-glyph");
	expect(changed.pixels).toBe(1);
	expect(changed.percent).toBeCloseTo(100 / 315);
});

test("registers both pictured removal controls to the mounted button", () => {
	const reference = frame();
	const actual = frame();
	reference.data[(187 * reference.width + 1132) * 4] = 255;
	actual.data[(100 * actual.width + 1133) * 4] = 255;
	const [first, nationality] = compareExplorerDetail(reference, actual, mismatch, "remove-step");
	expect([first.name, first.width, first.height, first.pixels]).toEqual(["remove-first-step", 20, 20, 0]);
	expect([nationality.name, nationality.width, nationality.height, nationality.pixels]).toEqual(["remove-nationality-step", 20, 20, 1]);
	expect(nationality.percent).toBe(0.25);
});

test("registers the complete Source label crop", () => {
	const reference = frame();
	const actual = frame();
	reference.data[(120 * reference.width + 977) * 4] = 255;
	actual.data[(34 * actual.width + 1006) * 4] = 255;
	const [same] = compareExplorerDetail(reference, actual, mismatch, "source-label");
	expect([same.width, same.height, same.pixels]).toEqual([94, 20, 0]);
	actual.data[(53 * actual.width + 1099) * 4] = 255;
	const [changed] = compareExplorerDetail(reference, actual, mismatch, "source-label");
	expect(changed.pixels).toBe(1);
	expect(changed.percent).toBeCloseTo(100 / 1880);
});

test("writes native registered difference PNGs when optional packages exist", async () => {
	const png = await import("pngjs").catch(() => undefined);
	const pixel = await import("pixelmatch").catch(() => undefined);
	if (!png || !pixel) return;
	const dir = mkdtempSync(join(tmpdir(), "explorer-detail-compare-"));
	try {
		const image = new png.PNG({ width: 1161, height: 653 });
		image.data.fill(255);
		writeFileSync(join(dir, "reference.png"), png.PNG.sync.write(image));
		writeFileSync(join(dir, "actual.png"), png.PNG.sync.write(image));
		const result = await compareExplorerDetailFiles(join(dir, "reference.png"), join(dir, "actual.png"), join(dir, "diff"));
		expect(result.map((r) => r.pixels)).toEqual([0, 0]);
		const path = png.PNG.sync.read(readFileSync(join(dir, "diff-path-detail.png")));
		expect([path.width, path.height]).toEqual([191, 260]);
		const steps = await compareExplorerDetailFiles(join(dir, "reference.png"), join(dir, "actual.png"), join(dir, "step"), "filter-step");
		expect(steps.map((r) => r.pixels)).toEqual([0, 0]);
		const description = png.PNG.sync.read(readFileSync(join(dir, "step-filter-description.png")));
		expect([description.width, description.height]).toEqual([128, 42]);
		const heading = await compareExplorerDetailFiles(join(dir, "reference.png"), join(dir, "actual.png"), join(dir, "heading"), "filter-heading");
		expect(heading.map((r) => r.pixels)).toEqual([0]);
		const headingDiff = png.PNG.sync.read(readFileSync(join(dir, "heading-filter-heading.png")));
		expect([headingDiff.width, headingDiff.height]).toEqual([68, 15]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("preserves existing output and rolls back only new difference files", async () => {
	const png = await import("pngjs").catch(() => undefined);
	const pixel = await import("pixelmatch").catch(() => undefined);
	if (!png || !pixel) return;
	const dir = mkdtempSync(join(tmpdir(), "explorer-detail-output-"));
	try {
		const image = new png.PNG({ width: 1161, height: 653 });
		image.data.fill(255);
		const input = join(dir, "input.png");
		writeFileSync(input, png.PNG.sync.write(image));
		const protectedFile = join(dir, "protected.txt");
		writeFileSync(protectedFile, "preserved");
		symlinkSync(protectedFile, join(dir, "diff-path-detail.png"));
		await expect(compareExplorerDetailFiles(input, input, join(dir, "diff"))).rejects.toThrow("EEXIST");
		expect(readFileSync(protectedFile, "utf8")).toBe("preserved");
		expect(existsSync(join(dir, "diff-left-detail.png"))).toBe(false);
		expect(existsSync(join(dir, "diff-path-detail.png"))).toBe(true);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("keeps replacement output when rollback no longer owns its path", () => {
	const dir = mkdtempSync(join(tmpdir(), "explorer-detail-replacement-"));
	try {
		const first = join(dir, "first.png");
		const second = join(dir, "second.png");
		const data = new Uint8Array([1]);
		expect(() => writeExplorerDetailDiffs([{ path: first, data }, { path: second, data }], (fd, bytes) => {
			if (!existsSync(second)) return writeFileSync(fd, bytes);
			renameSync(first, join(dir, "moved.png"));
			writeFileSync(first, "replacement");
			throw new Error("write failed");
		})).toThrow("write failed");
		expect(readFileSync(first, "utf8")).toBe("replacement");
		expect(existsSync(second)).toBe(false);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("rejects a resized source before loading optional comparison packages", () => {
	const reference = frame();
	const actual = frame();
	expect(() => compareExplorerDetail({ ...reference, width: 1160 }, actual, mismatch)).toThrow("reference must be a native 1161x653 PNG");
	expect(() => compareExplorerDetail(reference, { ...actual, height: 652 }, mismatch)).toThrow("actual must be a native 1161x653 PNG");
	expect(() => compareExplorerDetail({ ...reference, data: new Uint8Array(4) }, actual, mismatch)).toThrow("reference must contain complete RGBA pixel data");
	expect(() => compareExplorerDetail(reference, actual, () => -1)).toThrow("Invalid mismatch pixel count");
});

test("measures low-contrast filter header MAE and masks unlike ink in chrome comparison", () => {
	const reference = frame();
	const actual = frame();
	for (let i = 0; i < reference.data.length; i += 4) {
		reference.data[i] = 37;
		reference.data[i + 1] = 42;
		reference.data[i + 2] = 49;
		reference.data[i + 3] = 255;
		actual.data[i] = 28;
		actual.data[i + 1] = 33;
		actual.data[i + 2] = 39;
		actual.data[i + 3] = 255;
	}
	const [bandBefore, borderBefore] = detailRegionMae(reference, actual, "filter-header-band");
	expect(bandBefore.mae).toBeCloseTo((9 + 9 + 10) / 3);
	expect(borderBefore.mae).toBeCloseTo((9 + 9 + 10) / 3);
	const [chromeWrong] = compareExplorerDetailChrome(reference, actual, mismatch, "filter-header-band");
	expect(chromeWrong.kept).toBe(191 * 34);
	expect(chromeWrong.percent).toBe(100);
	expect(chromeWrong.mae).toBeCloseTo((9 + 9 + 10) / 3);
	for (let i = 0; i < actual.data.length; i += 4) {
		actual.data[i] = 37;
		actual.data[i + 1] = 42;
		actual.data[i + 2] = 49;
	}
	const inkRef = (155 * reference.width + 990) * 4;
	const inkAct = (101 * actual.width + 1020) * 4;
	reference.data[inkRef] = reference.data[inkRef + 1] = reference.data[inkRef + 2] = 200;
	actual.data[inkAct] = actual.data[inkAct + 1] = actual.data[inkAct + 2] = 200;
	const [chromeMatched] = compareExplorerDetailChrome(reference, actual, mismatch, "filter-header-band");
	expect(chromeMatched.kept).toBeLessThan(191 * 34);
	expect(chromeMatched.kept).toBeGreaterThan(191 * 30);
	expect(chromeMatched.percent).toBe(0);
	expect(chromeMatched.mae).toBe(0);
});
