import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";
import { compareGaiaDetail, validateDetailCrop } from "../../scripts/apps/compare-gaia-detail";

test("detail comparator handles registered native crops without counting background outside them", async () => {
	const directory = mkdtempSync(join(tmpdir(), "gaia-detail-comparison-"));
	try {
		const images = [0, 0, 255].map((red, index) => {
			const png = new PNG({ width: 8, height: 6 });
			for (let y = 0; y < 6; y++) for (let x = 0; x < 8; x++) {
				const offset = (y * 8 + x) * 4;
				png.data[offset] = x >= 2 && x < 6 && y >= 1 && y < 4 ? red : 127;
				png.data[offset + 1] = 0;
				png.data[offset + 2] = 0;
				png.data[offset + 3] = 255;
			}
			const path = join(directory, `${index}.png`);
			writeFileSync(path, PNG.sync.write(png));
			return path;
		}) as [string, string, string];
		const compared = await compareGaiaDetail(images, [[2, 1, 4, 3], [2, 1, 4, 3], [2, 1, 4, 3]]);
		expect(compared.before).toBe(0);
		expect(compared.after).toBe(100);
		expect(compared.crops[0]).toEqual([2, 1, 4, 3]);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

test("detail comparator rejects mismatched scales and out-of-bounds crops", async () => {
	validateDetailCrop([0, 0, 4, 4], 4, 4);
	expect(() => validateDetailCrop([2, 1, 4, 4], 4, 4)).toThrow("outside");
	expect(() => validateDetailCrop([-1, 0, 1, 1], 4, 4)).toThrow("outside");
	expect(() => validateDetailCrop([0, 0, 0, 4], 4, 4)).toThrow("outside");
	expect(() => validateDetailCrop([0.5, 0, 1, 1], 4, 4)).toThrow("outside");
	expect(() => validateDetailCrop([Number.MAX_SAFE_INTEGER + 1, 0, 1, 1], 4, 4)).toThrow("outside");
	expect(() => validateDetailCrop([0, 0, 1] as unknown as [number, number, number, number], 4, 4)).toThrow("outside");
	await expect(compareGaiaDetail(["unused", "unused", "unused"], [[0, 0, 4, 4], [0, 0, 3, 4], [0, 0, 4, 4]])).rejects.toThrow("equal dimensions");
});

test("detail comparator reports a source-specific out-of-bounds crop", async () => {
	const directory = mkdtempSync(join(tmpdir(), "gaia-detail-bounds-"));
	try {
		const png = new PNG({ width: 5, height: 5 });
		const image = join(directory, "source.png");
		writeFileSync(image, PNG.sync.write(png));
		await expect(compareGaiaDetail([image, image, image], [[0, 0, 4, 4], [2, 2, 4, 4], [0, 0, 4, 4]])).rejects.toThrow("outside 5x5");
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});
