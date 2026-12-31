import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";
import { captureWorkbenchDetail } from "../../scripts/capture-gotham-workbench-detail";

test("reproduces the native board scrollbar in opt-in reference-sized frame captures", async () => {
	const dir = await mkdtemp(join(tmpdir(), "wb-frame-capture-"));
	try {
		const manifest = await captureWorkbenchDetail(dir, false, true);
		expect(manifest.classicScrollbars).toBe(true);
		expect(manifest.scrollbarGutter).toBe(4);
		expect(manifest.panelCssBounds).toEqual({ x: 1038, y: 70, width: 466, height: 770 });
		expect(JSON.parse(await readFile(join(dir, "manifest.json"), "utf8"))).toEqual(manifest);
		for (const file of ["checklist.png", "activity.png"]) {
			const png = PNG.sync.read(await readFile(join(dir, file)));
			expect([png.width, png.height]).toEqual([2256, 1260]);
			const pixel = (x: number, y: number) => Array.from(png.data.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 3));
			expect(pixel(20, 1256)).toEqual([40, 46, 54]);
			expect(pixel(1500, 1256)).toEqual([17, 20, 24]);
		}
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}, 60_000);
