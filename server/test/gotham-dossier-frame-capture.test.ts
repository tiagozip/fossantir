import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";

test("captures the native Dossier frame with real shell controls instead of a blank header", async () => {
	const directory = await mkdtemp(join(tmpdir(), "dossier-frame-capture-"));
	try {
		const path = join(directory, "frame.png");
		const child = Bun.spawn(["bun", "scripts/dossier-frame-capture.ts", path], { stdout: "pipe", stderr: "pipe" });
		const error = new Response(child.stderr).text();
		expect(await child.exited).toBe(0);
		expect(await error).toBe("");
		const png = PNG.sync.read(Buffer.from(await Bun.file(path).arrayBuffer()));
		expect([png.width, png.height]).toEqual([1165, 701]);
		const lightPixels = (x: number, y: number, width: number, height: number) => {
			let count = 0;
			for (let row = y; row < y + height; row++) {
				for (let column = x; column < x + width; column++) {
					const offset = (row * png.width + column) * 4;
					if (png.data[offset] > 90 && png.data[offset + 1] > 90 && png.data[offset + 2] > 90) count++;
				}
			}
			return count;
		};
		for (const [left, width, minimum] of [[40, 29, 25], [74, 36, 40], [116, 60, 80], [181, 57, 60]]) {
			expect(lightPixels(left, 7, width, 13)).toBeGreaterThan(minimum);
		}
		expect(lightPixels(1050, 7, 70, 13)).toBeGreaterThan(65);
		const pixel = (x: number, y: number) => [...png.data.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 3)];
		expect(pixel(1100, 31)).toEqual([246, 247, 249]);
		expect(pixel(1100, 100)).toEqual([255, 255, 255]);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
}, 60_000);

test("documents the full-shell capture invocation", async () => {
	const child = Bun.spawn(["bun", "scripts/dossier-frame-capture.ts"], { stdout: "pipe", stderr: "pipe" });
	expect(await child.exited).not.toBe(0);
	expect(await new Response(child.stderr).text()).toContain("Usage: bun scripts/dossier-frame-capture.ts <output.png>");
});
