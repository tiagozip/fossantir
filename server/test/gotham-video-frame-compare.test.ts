import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromeRegions, compareVideoFrame, regions } from "../../scripts/footage/video-frame-compare";

const png = await import("pngjs").catch(() => undefined);
const pixel = await import("pixelmatch").catch(() => undefined);
const imageTest = test.skipIf(!png || !pixel);

test("video frame comparator CLI reports usage and missing optional packages", () => {
	const dir = mkdtempSync(join(tmpdir(), "video-frame-packages-"));
	try {
		const script = join(dir, "compare.ts");
		writeFileSync(script, readFileSync(join(import.meta.dir, "../../scripts/footage/video-frame-compare.ts")));
		const blocked = join(dir, "node_modules/pngjs");
		mkdirSync(blocked, { recursive: true });
		writeFileSync(join(blocked, "package.json"), JSON.stringify({ name: "pngjs", main: "index.js" }));
		writeFileSync(join(blocked, "index.js"), 'throw new Error("unavailable optional package")');
		const usage = spawnSync(process.execPath, [script], { encoding: "utf8" });
		expect(usage.status).not.toBe(0);
		expect(usage.stderr).toContain("Usage:");
		const compare = spawnSync(process.execPath, [script, "reference.png", "actual.png"], { encoding: "utf8" });
		expect(compare.status).not.toBe(0);
		expect(compare.stderr).toContain("bun add --no-save pixelmatch pngjs");
		const chrome = spawnSync(process.execPath, [script, "--chrome", "reference.png", "actual.png"], { encoding: "utf8" });
		expect(chrome.status).not.toBe(0);
		expect(chrome.stderr).toContain("bun add --no-save pixelmatch pngjs");
		const extra = spawnSync(process.execPath, [script, "reference.png", "actual.png", "unexpected"], { encoding: "utf8" });
		expect(extra.status).not.toBe(0);
		expect(extra.stderr).toContain("Usage:");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

const image = () => {
	if (!png) throw new Error("Optional pngjs package unavailable");
	const frame = new png.PNG({ width: 1154, height: 644 });
	for (let index = 0; index < frame.data.length; index += 4) {
		frame.data[index] = 37;
		frame.data[index + 1] = 42;
		frame.data[index + 2] = 49;
		frame.data[index + 3] = 255;
	}
	return frame;
};

imageTest("video frame comparison uses registered native crop edges", () => {
	const reference = image();
	const actual = image();
	for (const [x, y] of [[0, 32], [279, 63], [10, 60], [10, 70], [10, 88], [300, 40], [280, 63], [280, 64], [280, 520], [280, 521], [280, 548], [280, 549], [280, 576], [280, 592], [1153, 643]]) {
		const index = (y * actual.width + x) * 4;
		actual.data[index] = 255;
		actual.data[index + 1] = 255;
		actual.data[index + 2] = 255;
	}
	const result = compareVideoFrame(reference, actual);
	expect(result.map((row) => row.name)).toEqual(regions.map((row) => row.name));
	expect(result.map((row) => row.pixels)).toEqual([15, 5, 2, 2, 2, 2, 2, 4, 1, 1, 2]);
	expect(result.find((row) => row.name === "histogram")?.percent).toBeCloseTo(200 / (874 * 52), 8);
	const chrome = compareVideoFrame(reference, actual, chromeRegions);
	expect(chrome.map((row) => row.name)).toEqual(chromeRegions.map((row) => row.name));
	expect(chrome.every((row) => row.pixels >= 0)).toBe(true);
	expect(() => compareVideoFrame({ ...reference, width: 1153 } as typeof reference, actual)).toThrow("1154x644");
	const incomplete = image();
	incomplete.data = Buffer.alloc(1);
	expect(() => compareVideoFrame(incomplete, actual)).toThrow("complete RGBA");
});

imageTest("video frame chrome comparison registers exact like-for-like edges and CLI flag", () => {
	const reference = image();
	const actual = image();
	for (const { x, y, width, height } of chromeRegions) {
		for (const [px, py] of [[x, y], [x + width - 1, y + height - 1]]) {
			const index = (py * actual.width + px) * 4;
			actual.data[index] = 255;
			actual.data[index + 1] = 255;
			actual.data[index + 2] = 255;
		}
	}
	const result = compareVideoFrame(reference, actual, chromeRegions);
	expect(result.map((row) => row.name)).toEqual(chromeRegions.map((row) => row.name));
	expect(result.map((row) => row.pixels)).toEqual(chromeRegions.map(({ width, height }) => (width === 1 && height === 1 ? 1 : 2)));
	if (!png) return;
	const dir = mkdtempSync(join(tmpdir(), "video-frame-chrome-"));
	try {
		const refPath = join(dir, "ref.png");
		const actPath = join(dir, "act.png");
		writeFileSync(refPath, png.PNG.sync.write(reference));
		writeFileSync(actPath, png.PNG.sync.write(actual));
		const cli = spawnSync(process.execPath, [join(import.meta.dir, "../../scripts/footage/video-frame-compare.ts"), "--chrome", refPath, actPath], { encoding: "utf8" });
		expect(cli.status).toBe(0);
		expect(JSON.parse(cli.stdout)).toEqual(result);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
