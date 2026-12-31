import { expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";
import { compareGaiaStates, gaiaStateCrops } from "../../scripts/apps/compare-gaia-states";

test("Gaia state comparisons register controls independently of selection content", async () => {
	const directory = await mkdtemp(join(tmpdir(), "gaia-state-crops-"));
	try {
		for (const mode of ["local", "isolated"] as const) {
			const reference = new PNG({ width: 1920, height: 1080 });
			const local = new PNG({ width: 1920, height: 1080 });
			reference.data.fill(255);
			local.data.fill(255);
			for (const crop of Object.values(gaiaStateCrops)) {
				for (const [frame, rect] of [[reference, crop.reference], [local, crop[mode]]] as const) {
					const [x, y, width, height] = rect;
					for (let row = y; row < y + height; row++) {
						for (let column = x; column < x + width; column++) {
							const index = (row * frame.width + column) * 4;
							frame.data[index] = 0;
							frame.data[index + 1] = 0;
							frame.data[index + 2] = 0;
						}
					}
				}
			}
			const changed = PNG.sync.read(PNG.sync.write(local));
			const [x, y] = gaiaStateCrops.additional[mode];
			for (let row = y + 5; row < y + 15; row++) {
				for (let column = x + 5; column < x + 15; column++) {
					const index = (row * changed.width + column) * 4;
					changed.data[index] = 255;
					changed.data[index + 1] = 255;
					changed.data[index + 2] = 255;
				}
			}
			const paths: [string, string, string] = [join(directory, `${mode}-reference.png`), join(directory, `${mode}-before.png`), join(directory, `${mode}-after.png`)];
			await Promise.all([reference, local, changed].map((frame, index) => Bun.write(paths[index], PNG.sync.write(frame))));
			const output = join(directory, `${mode}-diffs`);
			const results = await compareGaiaStates(paths, mode, output);
			expect(results.every((result) => result.before === 0)).toBe(true);
			expect(results.find((result) => result.surface === "additional")?.after).toBeCloseTo(100 / (265 * 24) * 100, 8);
			expect(results.filter((result) => result.surface !== "additional").every((result) => result.after === 0)).toBe(true);
			expect(await readdir(output)).toHaveLength(18);
			await expect(compareGaiaStates(paths, mode, output)).rejects.toThrow("Refusing to overwrite");
			await expect(compareGaiaStates(paths, mode, directory)).rejects.toThrow("Diff directory must not contain source images");
		}
		const invalid = join(directory, "invalid.png");
		await Bun.write(invalid, PNG.sync.write(new PNG({ width: 1, height: 1 })));
		await expect(compareGaiaStates([invalid, invalid, invalid])).rejects.toThrow("expected a 1920 × 1080 PNG");
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
