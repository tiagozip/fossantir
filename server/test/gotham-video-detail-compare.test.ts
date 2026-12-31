import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromeRegions, compareVideoDetail, regions } from "../../scripts/footage/video-detail-compare";

const png = await import("pngjs").catch(() => undefined);
const pixel = await import("pixelmatch").catch(() => undefined);
const imageTest = test.skipIf(!png || !pixel);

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

imageTest("video detail comparison preserves registered paint patches and full content crop", () => {
	const reference = image();
	const actual = image();
	for (const [x, y] of [[0, 88], [279, 527], [229, 350], [252, 361], [229, 381], [252, 392], [165, 209], [224, 216], [280, 88], [0, 528]]) {
		const index = (y * actual.width + x) * 4;
		actual.data[index] = 255;
		actual.data[index + 1] = 255;
		actual.data[index + 2] = 255;
	}
	const result = compareVideoDetail(reference, actual);
	expect(result.map((row) => row.name)).toEqual(regions.map((row) => row.name));
	expect(result.map((row) => row.pixels)).toEqual([8, 2, 2, 2, 2]);
	expect(result.find((row) => row.name === "qc-flat-fill")?.percent).toBeCloseTo(200 / (24 * 12), 8);
	const registered = image();
	for (const region of regions.slice(1)) {
		const [x, y] = region.reference;
		const index = (y * reference.width + x) * 4;
		reference.data[index] = 255;
		const [rx, ry] = region.actual;
		registered.data[(ry * registered.width + rx) * 4] = 255;
	}
	expect(compareVideoDetail(reference, registered).slice(1).map((row) => row.pixels)).toEqual([0, 0, 0, 0]);
	expect(() => compareVideoDetail({ ...reference, width: 1153 } as typeof reference, actual)).toThrow("1154x644");
	const incomplete = image();
	incomplete.data = Buffer.alloc(1);
	expect(() => compareVideoDetail(incomplete, actual)).toThrow("complete RGBA");
});

imageTest("video detail chrome CLI preserves default output and selects equivalent patches explicitly", () => {
	if (!png) throw new Error("Optional pngjs package unavailable");
	const dir = mkdtempSync(join(tmpdir(), "video-detail-chrome-"));
	try {
		const reference = join(dir, "reference.png");
		const actual = join(dir, "actual.png");
		const script = join(import.meta.dir, "../../scripts/footage/video-detail-compare.ts");
		writeFileSync(reference, png.PNG.sync.write(image()));
		writeFileSync(actual, png.PNG.sync.write(image()));
		const standard = spawnSync(process.execPath, [script, reference, actual], { encoding: "utf8" });
		const chrome = spawnSync(process.execPath, [script, "--chrome", reference, actual], { encoding: "utf8" });
		expect(standard.status).toBe(0);
		expect(chrome.status).toBe(0);
		expect(JSON.parse(standard.stdout).map((row: { name: string }) => row.name)).toEqual(regions.map((row) => row.name));
		expect(JSON.parse(chrome.stdout).map((row: { name: string }) => row.name)).toEqual(chromeRegions.map((row) => row.name));
		const usage = spawnSync(process.execPath, [script, "--chrome"], { encoding: "utf8" });
		expect(usage.status).not.toBe(0);
		expect(usage.stderr).toContain("Usage:");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

imageTest("video detail chrome comparison isolates equivalent source, observation and transport paint", () => {
	const reference = image();
	const actual = image();
	for (const region of chromeRegions) {
		const [rx, ry] = region.reference;
		const [ax, ay] = region.actual;
		reference.data[(ry * reference.width + rx) * 4] = 255;
		actual.data[(ay * actual.width + ax) * 4] = 255;
	}
	const equal = compareVideoDetail(reference, actual, chromeRegions);
	expect(equal.map((region) => region.name)).toEqual(chromeRegions.map((region) => region.name));
	expect(equal.map((region) => region.pixels)).toEqual([0, 0, 0, 0, 0, 0]);
	actual.data[(369 * actual.width + 229) * 4] = 37;
	expect(compareVideoDetail(reference, actual, chromeRegions).map((region) => region.pixels)).toEqual([0, 0, 0, 1, 0, 0]);
	expect(compareVideoDetail(reference, actual).map((region) => region.name)).toEqual(regions.map((region) => region.name));
});
