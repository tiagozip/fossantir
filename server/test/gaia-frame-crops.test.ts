import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareFrame, compareHomeFrame, gaiaFrameCrops, gaiaHomeCrops, gaiaHomeReferenceOffsetY } from "../../scripts/apps/compare-gaia-frame";

test("Gaia comparison crops stay within the native reference viewport", () => {
	for (const [name, [x, y, width, height]] of Object.entries(gaiaFrameCrops)) {
		expect(name.length).toBeGreaterThan(0);
		expect(x).toBeGreaterThanOrEqual(0);
		expect(y).toBeGreaterThanOrEqual(0);
		expect(width).toBeGreaterThan(0);
		expect(height).toBeGreaterThan(0);
		expect(x + width).toBeLessThanOrEqual(1920);
		expect(y + height).toBeLessThanOrEqual(1080);
	}
	expect(gaiaFrameCrops.appBarFlat).toEqual([700, 0, 700, 31]);
	expect(gaiaFrameCrops.appBarMapRule).toEqual([0, 31, 1920, 2]);
	expect(gaiaFrameCrops.leftSearchTreeFill).toEqual([8, 120, 312, 6]);
	expect(gaiaFrameCrops.floatingTools).toEqual([328, 32, 72, 85]);
	expect(gaiaFrameCrops.rightControls).toEqual([1850, 800, 70, 254]);
	expect(gaiaFrameCrops.selectionRegion).toEqual([1600, 32, 320, 1022]);
	expect(gaiaFrameCrops.registeredSelectionRegion).toEqual([1600, 32, 320, 748]);
	expect(gaiaFrameCrops.registeredRightRail).toEqual([1600, 32, 32, 120]);
	expect(gaiaFrameCrops.boundedRightRail).toEqual([1598, 38, 32, 92]);
	expect(gaiaFrameCrops.selectionHeaderOnly).toEqual([1632, 32, 288, 34]);
	expect(gaiaFrameCrops.selectionHeaderSeam).toEqual([1634, 63, 270, 5]);
	for (const [name, [x, y, width, height]] of Object.entries(gaiaHomeCrops)) {
		expect(name.length).toBeGreaterThan(0);
		expect(x).toBeGreaterThanOrEqual(0);
		expect(y).toBeGreaterThanOrEqual(0);
		expect(x + width).toBeLessThanOrEqual(1662);
		expect(y + height).toBeLessThanOrEqual(945);
		expect(y + gaiaHomeReferenceOffsetY + height).toBeLessThanOrEqual(1080);
	}
	expect(compareFrame(["/tmp/gaia-out/reference.png", "/tmp/before.png", "/tmp/after.png"], "/tmp/gaia-out")).rejects.toThrow("Diff directory must not contain source images");
	expect(compareHomeFrame(["/tmp/gaia-out/reference.png", "/tmp/before.png", "/tmp/after.png"], "/tmp/gaia-out")).rejects.toThrow("Diff directory must not contain source images");
});

test("registered Home comparison aligns local 945px viewport below reference browser chrome", async () => {
	const { PNG } = await import("pngjs");
	const root = await mkdtemp(join(tmpdir(), "gaia-home-frame-"));
	try {
		const reference = new PNG({ width: 1662, height: 1080 });
		const local = new PNG({ width: 1662, height: 945 });
		reference.data.fill(255);
		local.data.fill(255);
		for (let y = 0; y < gaiaHomeReferenceOffsetY; y++) {
			for (let x = 0; x < 1662; x++) {
				const index = (y * 1662 + x) * 4;
				reference.data[index] = 0;
				reference.data[index + 1] = 0;
				reference.data[index + 2] = 0;
			}
		}
		const refPath = join(root, "ref.png");
		const localPath = join(root, "local.png");
		await Promise.all([writeFile(refPath, PNG.sync.write(reference)), writeFile(localPath, PNG.sync.write(local))]);
		const results = await compareHomeFrame([refPath, localPath, localPath]);
		expect(results.every(({ before, after }) => before === 0 && after === 0)).toBe(true);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test("registered Selection crop excludes the map below the floating pane", async () => {
	const { PNG } = await import("pngjs");
	const root = await mkdtemp(join(tmpdir(), "gaia-registered-frame-"));
	try {
		const reference = new PNG({ width: 1920, height: 1080 });
		const changed = new PNG({ width: 1920, height: 1080 });
		reference.data.fill(255);
		changed.data.fill(255);
		for (let y = 790; y < 810; y++) {
			for (let x = 1632; x < 1662; x++) {
				const index = (y * 1920 + x) * 4;
				changed.data[index] = 0;
				changed.data[index + 1] = 0;
				changed.data[index + 2] = 0;
			}
		}
		const original = join(root, "original.png");
		const updated = join(root, "updated.png");
		await Promise.all([writeFile(original, PNG.sync.write(reference)), writeFile(updated, PNG.sync.write(changed))]);
		const results = await compareFrame([original, original, updated]);
		expect(results.find(({ surface }) => surface === "registeredSelectionRegion")).toMatchObject({ before: 0, after: 0 });
		expect(results.find(({ surface }) => surface === "selectionRegion")?.after).toBeGreaterThan(0);
		expect(results.find(({ surface }) => surface === "belowSelection")?.after).toBeGreaterThan(0);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test("Gaia chrome mask drops ink and compares only flat chrome pixels", async () => {
	const { gaiaChromeMask } = await import("../../scripts/apps/compare-gaia-frame");
	const make = (ink: boolean) => {
		const data = new Uint8Array(40 * 20 * 4);
		for (let i = 0; i < data.length; i += 4) {
			data[i] = 40;
			data[i + 1] = 44;
			data[i + 2] = 50;
			data[i + 3] = 255;
		}
		if (ink) {
			for (let y = 8; y < 12; y++) {
				for (let x = 10; x < 14; x++) {
					const o = (y * 40 + x) * 4;
					data[o] = 250;
					data[o + 1] = 250;
					data[o + 2] = 250;
				}
			}
		}
		return { width: 40, height: 20, data };
	};
	const { ref, cand, kept } = gaiaChromeMask(make(true), make(false), [0, 0, 40, 20]);
	expect(kept).toBeLessThan(800);
	expect(kept).toBeGreaterThan(600);
	expect(Buffer.from(ref).equals(Buffer.from(cand))).toBe(true);
	const flat = gaiaChromeMask(make(false), make(false), [0, 0, 40, 20]);
	expect(flat.kept).toBe(800);
});
