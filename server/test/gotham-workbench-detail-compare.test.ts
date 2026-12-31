import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareBuffers, compareFiles, cropPng } from "../../scripts/compare-gotham-workbench-detail";

const optional = await Promise.all([import("pngjs"), import("pixelmatch")]).catch(() => undefined);
const imageTest = test.skipIf(!optional);

const solidPng = (width: number, height: number, fill: [number, number, number], mutatePixels = 0) => {
	if (!optional) throw new Error("Optional comparison dependencies unavailable");
	const { PNG } = optional[0];
	const png = new PNG({ width, height });
	for (let i = 0; i < width * height; i++) {
		const color = i < mutatePixels ? [255 - fill[0], 255 - fill[1], 255 - fill[2]] : fill;
		png.data.set([color[0], color[1], color[2], 255], i * 4);
	}
	return PNG.sync.write(png);
};

imageTest("Workbench detail comparator enforces strict under-2% arithmetic and writes diff/overlay PNGs", async () => {
	if (!optional) throw new Error("Optional comparison dependencies unavailable");
	const { PNG } = optional[0];
	const dir = mkdtempSync(join(tmpdir(), "wb-detail-cmp-"));
	try {
		const refPath = join(dir, "ref.png");
		const passPath = join(dir, "pass.png");
		const boundaryPath = join(dir, "boundary.png");
		writeFileSync(refPath, solidPng(51, 2, [47, 52, 60]));
		writeFileSync(passPath, solidPng(51, 2, [47, 52, 60], 1));
		writeFileSync(boundaryPath, solidPng(50, 2, [47, 52, 60], 2));

		const outDir = join(dir, "out");
		const passed = await compareFiles(refPath, passPath, { x: 0, y: 0, width: 51, height: 1 }, { x: 0, y: 0, width: 51, height: 1 }, 0.1, outDir, "checklist");
		expect(passed.different).toBe(1);
		expect(passed.total).toBe(51);
		expect(passed.underTwoPercent).toBe(true);
		expect(PNG.sync.read(readFileSync(join(outDir, "checklist-diff.png"))).width).toBe(51);
		expect(PNG.sync.read(readFileSync(join(outDir, "checklist-overlay.png"))).height).toBe(1);
		const pair = PNG.sync.read(readFileSync(join(outDir, "checklist-pair.png")));
		expect(pair.width).toBe(102);
		expect(pair.height).toBe(1);
		expect([...pair.data.subarray(0, 4)]).toEqual([47, 52, 60, 255]);
		expect([...pair.data.subarray(51 * 4, 52 * 4)]).toEqual([208, 203, 195, 255]);

		const atTwoPercent = await compareFiles(refPath, boundaryPath, { x: 0, y: 0, width: 50, height: 2 }, { x: 0, y: 0, width: 50, height: 2 }, 0.1);
		expect(atTwoPercent.different).toBe(2);
		expect(atTwoPercent.total).toBe(100);
		expect(atTwoPercent.percent).toBe(2);
		expect(atTwoPercent.underTwoPercent).toBe(false);

		const exact = await compareBuffers(new Uint8Array([47, 52, 60, 255]), new Uint8Array([47, 52, 60, 255]), 1, 1, 0.02);
		expect(exact.different).toBe(0);
		expect(exact.underTwoPercent).toBe(true);

		for (const [width, height] of [[0, 0], [1.5, 1], [-1, 1], [1, Number.NaN], [Number.MAX_SAFE_INTEGER, 2]]) {
			await expect(compareBuffers(new Uint8Array(), new Uint8Array(), width, height)).rejects.toThrow(/dimensions/);
		}
		await expect(compareBuffers(new Uint8Array(3), new Uint8Array(4), 1, 1)).rejects.toThrow(/buffers/);
		await expect(cropPng(readFileSync(refPath), { x: Number.NaN, y: 0, width: 1, height: 1 })).rejects.toThrow(/safe integers/);
		await expect(cropPng(readFileSync(refPath), { x: 0.5, y: 0, width: 1, height: 1 })).rejects.toThrow(/safe integers/);
		await expect(cropPng(new Uint8Array([1, 2, 3]), { x: 0, y: 0, width: 1, height: 1 })).rejects.toThrow(/invalid PNG/);
		await expect(cropPng(readFileSync(refPath), { x: 40, y: 0, width: 20, height: 1 })).rejects.toThrow(/lies outside/);
		await expect(compareFiles(refPath, passPath, { x: 0, y: 0, width: 10, height: 1 }, { x: 0, y: 0, width: 12, height: 1 })).rejects.toThrow(/dimensions must match/);

		await expect(compareFiles(refPath, passPath, { x: 0, y: 0, width: 51, height: 1 }, { x: 0, y: 0, width: 51, height: 1 }, 0.1, outDir, "checklist")).rejects.toThrow();
		await expect(compareBuffers(new Uint8Array([47, 52, 60, 255]), new Uint8Array([47, 52, 60, 255]), 1, 1, 2)).rejects.toThrow(/threshold/);
		await expect(compareFiles(refPath, passPath, { x: 0, y: 0, width: 51, height: 1 }, { x: 0, y: 0, width: 51, height: 1 }, 0.1, join(dir, "bad"), "../escape")).rejects.toThrow(/output label/);

		const cli = Bun.spawnSync(["bun", "scripts/compare-gotham-workbench-detail.ts", refPath, boundaryPath, "0,0,50,2", "0,0,50,2", "0.1", "--require-match"], {
			cwd: `${import.meta.dir}/../..`,
		});
		expect(cli.exitCode).toBe(2);
		expect(cli.stdout.toString().trim()).toBe("2/100\t2.0000%");

		const passingCli = Bun.spawnSync(["bun", "scripts/compare-gotham-workbench-detail.ts", refPath, passPath, "0,0,51,1", "0,0,51,1", "0.1", "--require-match"], {
			cwd: `${import.meta.dir}/../..`,
		});
		expect(passingCli.exitCode).toBe(0);
		expect(passingCli.stdout.toString().trim()).toBe("1/51\t1.9608%");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
