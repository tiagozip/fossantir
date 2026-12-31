import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
const png = await import("pngjs").catch(() => undefined);
const pixel = await import("pixelmatch").catch(() => undefined);
const imageTest = test.skipIf(!png || !pixel);
import { chromeSurfaces, compareExplorerChrome, compareExplorerFrame, regions, writeExplorerDiffs } from "../../scripts/footage/explorer-frame-compare";

test("comparison CLI reports missing optional packages without obscuring usage", () => {
	const dir = mkdtempSync(join(tmpdir(), "explorer-frame-packages-"));
	try {
		const script = join(dir, "compare.ts");
		writeFileSync(script, readFileSync(join(import.meta.dir, "../../scripts/footage/explorer-frame-compare.ts")));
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
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

const image = (fill: [number, number, number]) => {
	if (!png) throw new Error("Optional pngjs package unavailable");
	const frame = new png.PNG({ width: 1161, height: 653 });
	for (let i = 0; i < frame.data.length; i += 4) {
		frame.data[i] = fill[0];
		frame.data[i + 1] = fill[1];
		frame.data[i + 2] = fill[2];
		frame.data[i + 3] = 255;
	}
	return frame;
};

imageTest("native Explorer comparison counts only differing pixels inside each registered surface", () => {
	const source = image([37, 42, 49]);
	const rendered = image([37, 42, 49]);
	const x = 1000;
	const y = 200;
	const offset = (y * rendered.width + x) * 4;
	rendered.data[offset] = 255;
	rendered.data[offset + 1] = 255;
	rendered.data[offset + 2] = 255;
	const result = compareExplorerFrame(source, rendered);
	expect(result.map((row) => row.name)).toEqual(regions.map((row) => row.name));
	expect(result.map((row) => row.pixels)).toEqual([1, 0, 0, 0, 1, 1, 0, 0, 0, 0]);
	expect(result[4].percent).toBeCloseTo(100 / (192 * 496), 8);
	expect(() => compareExplorerFrame({ ...source, width: 1920, height: 1080 } as typeof source, rendered)).toThrow("1161x653");
	const incomplete = image([0, 0, 0]);
	incomplete.data = Buffer.alloc(1);
	expect(() => compareExplorerFrame(incomplete, rendered)).toThrow("complete RGBA");
});

imageTest("footer comparison uses exact native crop boundaries", () => {
	const source = image([37, 42, 49]);
	const rendered = image([37, 42, 49]);
	for (const [x, y] of [[969, 530], [1160, 649], [1160, 650], [1160, 652]]) {
		const offset = (y * rendered.width + x) * 4;
		rendered.data[offset] = 255;
		rendered.data[offset + 1] = 255;
		rendered.data[offset + 2] = 255;
	}
	const result = compareExplorerFrame(source, rendered);
	expect(result.map((row) => row.pixels)).toEqual([4, 0, 0, 0, 1, 2, 2, 0, 0, 0]);
	expect(result.find((row) => row.name === "footer")?.percent).toBeCloseTo(200 / (192 * 120), 8);
});

imageTest("seam and flat canvas retain native registration", () => {
	const reference = image([37, 42, 49]);
	const actual = image([37, 42, 49]);
	for (const [x, y] of [[952, 300], [500, 300]]) {
		const index = (y * actual.width + x) * 4;
		actual.data[index] = 255;
		actual.data[index + 1] = 255;
		actual.data[index + 2] = 255;
	}
	const result = compareExplorerFrame(reference, actual);
	expect(result.map(({ pixels }) => pixels)).toEqual([2, 0, 0, 1, 0, 0, 0, 1, 1, 0]);
	expect(result.find(({ name }) => name === "seam")?.percent).toBeCloseTo(100 / (18 * 200), 8);
	expect(result.find(({ name }) => name === "canvas-flat")?.percent).toBeCloseTo(100 / (200 * 200), 8);
});

imageTest("chrome comparison ignores unlike text but counts unlike pane fills", () => {
	const paint = (target: ReturnType<typeof image>, x0: number, y0: number, width: number, height: number, value: number[]) => {
		for (let y = y0; y < y0 + height; y++) {
			for (let x = x0; x < x0 + width; x++) {
				const index = (y * target.width + x) * 4;
				target.data[index] = value[0];
				target.data[index + 1] = value[1];
				target.data[index + 2] = value[2];
			}
		}
	};
	const reference = image([37, 42, 49]);
	const actual = image([37, 42, 49]);
	paint(reference, 62, 154, 40, 8, [250, 250, 250]);
	paint(actual, 21, 174, 40, 8, [10, 200, 90]);
	paint(reference, 1158, 530, 3, 120, [20, 22, 26]);
	const textOnly = compareExplorerChrome(reference, actual);
	expect(textOnly.map(({ name }) => name)).toEqual(chromeSurfaces.map(({ name }) => name));
	expect(textOnly.find(({ name }) => name === "results-footer")?.kept).toBe((192 - 5) * 120);
	const tree = textOnly.find(({ name }) => name === "tree-pane");
	expect(tree?.pixels).toBe(0);
	expect(tree?.kept).toBeLessThan(192 * 496);
	expect(textOnly.every(({ percent }) => percent === 0)).toBe(true);
	const fill = image([37, 42, 49]);
	paint(fill, 969, 134, 192, 496, [60, 70, 82]);
	const path = compareExplorerChrome(actual, fill).find(({ name }) => name === "path-pane");
	expect(path?.kept).toBe(192 * 496);
	expect(path?.percent).toBe(100);
});

imageTest("bottom comparison covers the native center-pane boundary", () => {
	const reference = image([37, 42, 49]);
	const actual = image([37, 42, 49]);
	for (const [x, y] of [[237, 637], [951, 652], [236, 637], [952, 652]]) {
		const index = (y * actual.width + x) * 4;
		actual.data[index] = 255;
		actual.data[index + 1] = 255;
		actual.data[index + 2] = 255;
	}
	const result = compareExplorerFrame(reference, actual);
	expect(result.find(({ name }) => name === "canvas-bottom")?.pixels).toBe(2);
	expect(result.find(({ name }) => name === "canvas-bottom")?.percent).toBeCloseTo(200 / (715 * 16), 8);
});

test("comparison output rollback removes only files created by a failed run", () => {
	const dir = mkdtempSync(join(tmpdir(), "explorer-frame-rollback-"));
	try {
		const first = join(dir, "first.png");
		const second = join(dir, "second.png");
		expect(() =>
			writeExplorerDiffs([first, second], [Buffer.from("first"), Buffer.from("second")], (fd, data) => {
				if (data.toString() === "second") throw new Error("simulated write failure");
				writeFileSync(fd, data);
			}),
		).toThrow("simulated write failure");
		expect(() => readFileSync(first)).toThrow();
		expect(() => readFileSync(second)).toThrow();
		expect(() => writeExplorerDiffs([first, first], [Buffer.from("a"), Buffer.from("b")])).toThrow("must be unique");
		expect(() => writeExplorerDiffs([first], [Buffer.from("a"), Buffer.from("b")])).toThrow("equal length");
		expect(() =>
			writeExplorerDiffs([first, second], [Buffer.from("first"), Buffer.from("second")], (fd, data) => {
				if (data.toString() === "first") {
					unlinkSync(first);
					writeFileSync(first, "competitor");
					throw new Error("late competitor collision");
				}
				writeFileSync(fd, data);
			}),
		).toThrow("late competitor collision");
		expect(readFileSync(first, "utf8")).toBe("competitor");
		expect(() => readFileSync(second)).toThrow();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

imageTest("comparison CLI refuses existing diffs and preserves source images", () => {
	if (!png) throw new Error("Optional pngjs package unavailable");
	const dir = mkdtempSync(join(tmpdir(), "explorer-frame-compare-"));
	try {
		const reference = join(dir, "ref.png");
		const actual = join(dir, "actual.png");
		const bytes = png.PNG.sync.write(image([37, 42, 49]));
		writeFileSync(reference, bytes);
		writeFileSync(actual, bytes);
		const script = join(import.meta.dir, "../../scripts/footage/explorer-frame-compare.ts");
		const run = (prefix: string) => spawnSync(process.execPath, [script, reference, actual, prefix], { encoding: "utf8" });
		const prefix = join(dir, "diff");
		expect(run(prefix).status).toBe(0);
		const oldDiff = readFileSync(`${prefix}-full.png`);
		expect(run(prefix).status).not.toBe(0);
		expect(readFileSync(`${prefix}-full.png`)).toEqual(oldDiff);
		const alias = join(dir, "alias");
		symlinkSync(dir, alias, "dir");
		const collisionReference = join(dir, "collision-full.png");
		writeFileSync(collisionReference, bytes);
		const collision = spawnSync(process.execPath, [script, collisionReference, actual, join(alias, "collision")], { encoding: "utf8" });
		expect(collision.status).not.toBe(0);
		expect(readFileSync(collisionReference)).toEqual(bytes);
		expect(readFileSync(reference)).toEqual(bytes);
		expect(readFileSync(actual)).toEqual(bytes);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
