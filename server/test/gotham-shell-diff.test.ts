import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PNG as PngImage } from "pngjs";
import { writeShellDetailOutputs } from "../../scripts/apps/shell-detail-output";

const available = (() => {
	try {
		import.meta.resolve("pngjs");
		import.meta.resolve("pixelmatch");
		return true;
	} catch {
		return false;
	}
})();
const png = available ? await import("pngjs") : undefined;
const compare = available ? await import("../../scripts/apps/shell-detail-diff") : undefined;
const { compareShellDetail, cropShellDetail, shellDetailRegions, shellDetailSources } = compare ?? {};
const PNG = png?.PNG;
const check = test.skipIf(!available);

const blank = (width: number, height: number): PngImage => {
	if (!PNG) throw new Error("Install optional pixelmatch and pngjs packages to run image comparisons");
	const png = new PNG({ width, height });
	png.data.fill(255);
	return png;
};

check("reports identical crops and one differing pixel without changing the threshold", () => {
	const reference = blank(10, 10);
	const local = blank(10, 10);
	expect(compareShellDetail(reference, local).percent).toBe(0);
	local.data.set([0, 0, 0, 255], 4 * 55);
	const result = compareShellDetail(reference, local);
	expect(result.pixels).toBe(1);
	expect(result.percent).toBe(1);
});

check("rejects mismatched dimensions and out-of-bounds crops", () => {
	expect(() => compareShellDetail(blank(2, 2), blank(3, 2))).toThrow("identical dimensions");
	expect(() => cropShellDetail(blank(10, 10), { x: 9, y: 0, width: 2, height: 2 })).toThrow("fit inside");
	expect(() => cropShellDetail(blank(10, 10), { x: 0.5, y: 0, width: 2, height: 2 })).toThrow("fit inside");
});

check("uses the documented fixed reference rectangles without auto-registration", () => {
	expect(shellDetailRegions.shareBefore.local).toEqual({ x: 1047, y: 4, width: 32, height: 14 });
	expect(shellDetailRegions.share.reference).toEqual({ x: 1070, y: 5, width: 32, height: 14 });
	expect(shellDetailRegions.share.local).toEqual({ x: 1049, y: 4, width: 32, height: 14 });
	const source = blank(1203, 616);
	const crop = cropShellDetail(source, shellDetailRegions.file.reference);
	expect([crop.width, crop.height]).toEqual([18, 14]);
	expect(shellDetailSources.file).toBe("G-Cloud15 Gaia p17");
	expect(shellDetailSources.background).toBe("G-Cloud15 Chat p16 (background sanity check only)");
});

check("registers merged Share coordinates without replacing the historical recipe", () => {
	expect(shellDetailRegions.shareMerged.reference).toEqual(shellDetailRegions.share.reference);
	expect(shellDetailRegions.shareMerged.local).toEqual({ x: 1064, y: 4, width: 32, height: 14 });
	expect(shellDetailRegions.shareMergedBefore.local).toEqual({ x: 1062, y: 4, width: 32, height: 14 });
	expect(shellDetailSources.shareMerged).toBe("G-Cloud15 Gaia p17 (merged shell)");
	const local = blank(1203, 24);
	local.data.set([0, 0, 0, 255], 4 * (4 * local.width + 1064));
	local.data.set([0, 0, 0, 255], 4 * (4 * local.width + 1063));
	local.data.set([0, 0, 0, 255], 4 * (18 * local.width + 1064));
	const crop = cropShellDetail(local, shellDetailRegions.shareMerged.local);
	const result = compareShellDetail(blank(32, 14), crop);
	expect(result.pixels).toBe(1);
	expect(result.percent).toBe(0.2232);
});

check("uses fixed Gaia and Chat search rectangles and source identities", () => {
	for (const app of ["gaia", "chat"] as const) {
		for (const [part, rectangle] of [
			["Search", { x: 1108, y: 0, width: 95, height: 24 }],
			["SearchTop", { x: 1155, y: 2, width: 35, height: 4 }],
			["SearchBottom", { x: 1155, y: 16, width: 35, height: 5 }],
			["SearchRight", { x: 1193, y: 3, width: 6, height: 17 }],
		] as const) {
			const key = `${app}${part}` as keyof typeof shellDetailRegions;
			expect(shellDetailRegions[key]).toEqual({ reference: rectangle, local: rectangle });
			expect(shellDetailSources[key]).toBe(`G-Cloud15 ${app === "gaia" ? "Gaia p17" : "Chat p16"}`);
		}
	}
	const reference = blank(1203, 616);
	const local = blank(1203, 24);
	local.data.set([0, 0, 0, 255], 4 * (2 * local.width + 1155));
	local.data.set([0, 0, 0, 255], 4 * (2 * local.width + 1154));
	local.data.set([0, 0, 0, 255], 4 * (6 * local.width + 1155));
	const region = shellDetailRegions.gaiaSearchTop;
	const result = compareShellDetail(cropShellDetail(reference, region.reference), cropShellDetail(local, region.local));
	expect(result.pixels).toBe(1);
	expect(result.percent).toBe(0.7143);
});

check("compares the entire top strip for each atlas source", () => {
	const reference = blank(1203, 616);
	const local = blank(1203, 24);
	reference.data.set([0, 0, 0, 255], 4 * (24 * reference.width - 1));
	reference.data.set([0, 0, 0, 255], 4 * 24 * reference.width);
	for (const [key, source] of [["gaiaBar", "Gaia p17"], ["chatBar", "Chat p16"]] as const) {
		const region = shellDetailRegions[key];
		expect(shellDetailSources[key]).toBe(`G-Cloud15 ${source}`);
		expect(region.reference).toEqual({ x: 0, y: 0, width: 1203, height: 24 });
		expect(region.local).toEqual(region.reference);
		expect(compareShellDetail(cropShellDetail(reference, region.reference), cropShellDetail(local, region.local)).pixels).toBe(1);
	}
});

check("registers Gaia and Chat Search separately from the Account trigger", () => {
	for (const [app, source, left, fieldWidth] of [["gaia", "Gaia p17", 1108, 91], ["chat", "Chat p16", 1092, 107]] as const) {
		for (const [part, x, y, width, height] of [
			["", left, 2, fieldWidth, 20],
			["Top", 1155, 2, 35, 4],
			["Bottom", 1155, 16, 35, 5],
			["Right", 1193, 3, 6, 17],
		] as const) {
			const key = `${app}SearchAccount${part}` as const;
			expect(shellDetailRegions[key]).toEqual({ reference: { x, y, width, height }, local: { x: x - 28, y, width, height } });
			expect(shellDetailSources[key]).toBe(`G-Cloud15 ${source} (local bar with Account)`);
		}
	}
});

check("uses fixed native Gaia video Search crops without auto-registration", () => {
	for (const [key, reference, local] of [
		["gaiaVideoField", { x: 1774, y: 5, width: 140, height: 22 }, { x: 1756, y: 5, width: 140, height: 22 }],
		["gaiaVideoCommon", { x: 1774, y: 5, width: 120, height: 20 }, { x: 1756, y: 5, width: 120, height: 20 }],
		["gaiaVideoText", { x: 1799, y: 10, width: 50, height: 14 }, { x: 1790, y: 7, width: 50, height: 14 }],
		["gaiaVideoSameYText", { x: 1799, y: 5, width: 50, height: 20 }, { x: 1790, y: 5, width: 50, height: 20 }],
		["gaiaVideoFieldText", { x: 1799, y: 5, width: 50, height: 20 }, { x: 1781, y: 5, width: 50, height: 20 }],
	] as const) {
		expect(shellDetailRegions[key]).toEqual({ reference, local });
		expect(shellDetailSources[key]).toContain("Q5uVckUvGcQ Gaia 00:15");
		const ref = blank(1920, 1080);
		const screenshot = blank(1920, 1080);
		screenshot.data.set([0, 0, 0, 255], 4 * (local.y * screenshot.width + local.x));
		screenshot.data.set([0, 0, 0, 255], 4 * (local.y * screenshot.width + local.x - 1));
		expect(compareShellDetail(cropShellDetail(ref, reference), cropShellDetail(screenshot, local)).pixels).toBe(1);
	}
});

check("compares the closed launcher and its icons without shifting either capture", () => {
	for (const [key, x, y, width, height] of [
		["gaiaVideoLauncher", 0, 0, 59, 32],
		["gaiaVideoLauncherMark", 9, 5, 23, 22],
		["gaiaVideoLauncherCaret", 32, 7, 25, 18],
	] as const) {
		const rect = { x, y, width, height };
		expect(shellDetailRegions[key]).toEqual({ reference: rect, local: rect });
		expect(shellDetailSources[key]).toContain("Q5uVckUvGcQ Gaia 00:15");
	}
});

check("partitions a native Search mask without changing the full-field count", () => {
	const reference = blank(140, 22);
	const local = blank(140, 22);
	for (const [x, y] of [[20, 4], [119, 10], [20, 19], [10, 20], [120, 20], [125, 0], [126, 21]]) {
		local.data.set([0, 0, 0, 255], 4 * (140 * y + x));
	}
	const counts = compare.partitionGaiaVideoField(reference, local);
	expect(counts).toEqual({ interior: 1, perimeter: 2, lowerRows: 1, gap: 2, account: 1 });
	expect(Object.values(counts).reduce((sum, count) => sum + count, 0)).toBe(compareShellDetail(reference, local).pixels);
	expect(() => compare.partitionGaiaVideoField(blank(120, 20), local)).toThrow("140x22");
});

check("native Gaia field CLI reports the whole count and disjoint partition", async () => {
	const dir = mkdtempSync(join(tmpdir(), "gotham-shell-partition-cli-"));
	try {
		const reference = join(dir, "reference.png");
		const local = join(dir, "local.png");
		const image = blank(1920, 1080);
		for (const [x, y] of [[20, 4], [119, 10], [10, 20], [120, 20], [126, 21]]) {
			image.data.set([0, 0, 0, 255], 4 * ((5 + y) * image.width + 1756 + x));
		}
		writeFileSync(reference, PNG.sync.write(blank(1920, 1080)));
		writeFileSync(local, PNG.sync.write(image));
		const proc = Bun.spawn([process.execPath, join(import.meta.dir, "../../scripts/apps/shell-detail-diff.ts"), reference, local, join(dir, "output"), "gaiaVideoField"], { stdout: "pipe", stderr: "pipe" });
		const [exit, output, error] = await Promise.all([proc.exited, new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
		expect(exit, error).toBe(0);
		const result = JSON.parse(output);
		expect(result.pixels).toBe(5);
		expect(result.threshold).toBe(0.1);
		expect(result.partition).toEqual({ interior: 1, perimeter: 1, lowerRows: 1, gap: 1, account: 1 });
	} finally {
		rmSync(dir, { force: true, recursive: true });
	}
});

check("native Gaia video CLI rejects mismatched source dimensions", async () => {
	const dir = mkdtempSync(join(tmpdir(), "gotham-shell-video-diff-"));
	try {
		const reference = join(dir, "ref.png");
		const local = join(dir, "local.png");
		const output = join(dir, "out");
		writeFileSync(reference, PNG.sync.write(blank(1203, 616)));
		writeFileSync(local, PNG.sync.write(blank(1203, 24)));
		const proc = Bun.spawn([process.execPath, join(import.meta.dir, "../../scripts/apps/shell-detail-diff.ts"), reference, local, output, "gaiaVideoField"], { stdout: "pipe", stderr: "pipe" });
		const [exit, error] = await Promise.all([proc.exited, new Response(proc.stderr).text()]);
		expect(exit).not.toBe(0);
		expect(error).toContain("Expected 1920x1080 Gaia video and local full-viewport PNGs");
		expect(existsSync(output)).toBe(false);
	} finally {
		rmSync(dir, { force: true, recursive: true });
	}
});

test("rejects output region paths before creating directories or images", async () => {
	const dir = mkdtempSync(join(tmpdir(), "gotham-shell-region-"));
	try {
		const output = join(dir, "out");
		for (const region of ["../escaped", join(dir, "absolute"), "nested/file", "", "nested\\file", "../"]) {
			await expect(writeShellDetailOutputs(join(dir, "ref.png"), join(dir, "local.png"), output, region, [Buffer.from("ref"), Buffer.from("local"), Buffer.from("diff")])).rejects.toThrow("Output region must be a safe filename");
		}
		expect(existsSync(output)).toBe(false);
		expect(existsSync(join(dir, "escaped-reference.png"))).toBe(false);
		expect(existsSync(join(dir, "absolute-reference.png"))).toBe(false);
	} finally {
		rmSync(dir, { force: true, recursive: true });
	}
});

test("rollback keeps a concurrently replaced output", async () => {
	const dir = mkdtempSync(join(tmpdir(), "gotham-shell-replaced-"));
	try {
		const output = join(dir, "out");
		const reference = join(dir, "reference-source.png");
		const local = join(dir, "local-source.png");
		const replacement = Buffer.from("replacement");
		await expect(
			writeShellDetailOutputs(reference, local, output, "replace", [Buffer.from("ref"), Buffer.from("local"), Buffer.from("diff")], async () => {
				renameSync(join(output, "replace-reference.png"), join(dir, "original-output.png"));
				writeFileSync(join(output, "replace-reference.png"), replacement);
				writeFileSync(join(output, "replace-local.png"), "collision");
			}),
		).rejects.toMatchObject({ code: "EEXIST" });
		expect(readFileSync(join(output, "replace-reference.png"))).toEqual(replacement);
		expect(readFileSync(join(output, "replace-local.png"), "utf8")).toBe("collision");
		expect(existsSync(join(output, "replace-diff.png"))).toBe(false);
	} finally {
		rmSync(dir, { force: true, recursive: true });
	}
});

test("writes only fresh output paths and preserves reference images", async () => {
	const dir = mkdtempSync(join(tmpdir(), "gotham-shell-diff-"));
	try {
		const reference = join(dir, "source-reference.png");
		const local = join(dir, "local.png");
		const output = join(dir, "out");
		writeFileSync(reference, "original reference");
		writeFileSync(local, "original local");
		await writeShellDetailOutputs(reference, local, output, "share", [Buffer.from("ref"), Buffer.from("local"), Buffer.from("diff")]);
		expect(readFileSync(reference, "utf8")).toBe("original reference");
		expect(readFileSync(local, "utf8")).toBe("original local");
		expect(readFileSync(join(output, "share-diff.png"), "utf8")).toBe("diff");
		await expect(writeShellDetailOutputs(reference, local, output, "share", [Buffer.from("new"), Buffer.from("new"), Buffer.from("new")])).rejects.toMatchObject({ code: "EEXIST" });
		expect(readFileSync(join(output, "share-reference.png"), "utf8")).toBe("ref");
		await expect(writeShellDetailOutputs(reference, local, dir, "source", [Buffer.from("new"), Buffer.from("new"), Buffer.from("new")])).rejects.toThrow("must not overwrite");
		expect(readFileSync(reference, "utf8")).toBe("original reference");
		const existing = join(output, "file-diff.png");
		writeFileSync(existing, "previous diff");
		await expect(writeShellDetailOutputs(reference, local, output, "file", [Buffer.from("ref"), Buffer.from("local"), Buffer.from("new")])).rejects.toMatchObject({ code: "EEXIST" });
		expect(readFileSync(existing, "utf8")).toBe("previous diff");
		expect(existsSync(join(output, "file-reference.png"))).toBe(false);
		expect(existsSync(join(output, "file-local.png"))).toBe(false);
		const linkedOutput = join(dir, "linked");
		const missing = join(dir, "missing.png");
		symlinkSync(reference, join(dir, "linked-diff.png"));
		await expect(writeShellDetailOutputs(reference, local, dir, "linked", [Buffer.from("x"), Buffer.from("y"), Buffer.from("z")])).rejects.toMatchObject({ code: "EEXIST" });
		expect(readFileSync(reference, "utf8")).toBe("original reference");
		expect(existsSync(`${linkedOutput}-reference.png`)).toBe(false);
		symlinkSync(missing, join(dir, "dangling-diff.png"));
		await expect(writeShellDetailOutputs(reference, local, dir, "dangling", [Buffer.from("x"), Buffer.from("y"), Buffer.from("z")])).rejects.toMatchObject({ code: "EEXIST" });
		expect(existsSync(missing)).toBe(false);
		expect(existsSync(join(dir, "dangling-reference.png"))).toBe(false);
	} finally {
		rmSync(dir, { force: true, recursive: true });
	}
});
