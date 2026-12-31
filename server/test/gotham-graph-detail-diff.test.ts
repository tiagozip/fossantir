import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { compare, rectangle } from "../../scripts/graph-detail-diff.mjs";

const require = createRequire(import.meta.url);
const hasImageTools = (() => {
	try {
		require.resolve("pixelmatch");
		require.resolve("pngjs");
		return true;
	} catch {
		return false;
	}
})();

test.skipIf(!hasImageTools)("compares real PNG data from independently registered origins", async () => {
	const { PNG } = require("pngjs");
	const pixelmatch = (await import("pixelmatch")).default;
	const dir = await mkdtemp(join(tmpdir(), "graph-detail-png-"));
	try {
		const make = () => {
			const image = new PNG({ width: 8, height: 8 });
			image.data.fill(255);
			return image;
		};
		const reference = make();
		const before = make();
		const after = make();
		before.data.fill(0, (3 * 8 + 3) * 4, (3 * 8 + 3) * 4 + 3);
		await Promise.all([["ref.png", reference], ["before.png", before], ["after.png", after]].map(([name, image]) => writeFile(join(dir, name), PNG.sync.write(image))));
		await writeFile(join(dir, "regions.json"), JSON.stringify({ reference: "ref.png", before: "before.png", after: "after.png", regions: [{ name: "pixel", reference: [0, 0, 4, 4], before: [2, 2, 4, 4], after: [4, 4, 4, 4] }] }));
		const result = await compare(join(dir, "regions.json"), join(dir, "out"), { pixelmatch, PNG });
		expect(result[0].before).toEqual({ pixels: 1, percent: 6.25 });
		expect(result[0].after).toEqual({ pixels: 0, percent: 0 });
		const diff = PNG.sync.read(await readFile(join(dir, "out", "0-before.png")));
		expect([diff.width, diff.height]).toEqual([4, 4]);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test("validates registered region bounds", () => {
	expect(rectangle([1, 2, 3, 4], { width: 4, height: 6 })).toEqual({ x: 1, y: 2, width: 3, height: 4 });
	expect(() => rectangle([1, 2, 4, 4], { width: 4, height: 6 })).toThrow("outside");
	expect(() => rectangle([1, 2, 0, 4], { width: 4, height: 6 })).toThrow("empty");
	expect(() => rectangle([1, 2, 1.2, 4], { width: 4, height: 6 })).toThrow("nonnegative integers");
});

test("compares independently registered crops and writes measured results", async () => {
	const dir = await mkdtemp(join(tmpdir(), "graph-detail-diff-"));
	class FakePng {
		width: number;
		height: number;
		data: Uint8Array;
		constructor({ width, height }: { width: number; height: number }) {
			this.width = width;
			this.height = height;
			this.data = new Uint8Array(width * height);
		}
		static sync = {
			read: (data: Buffer) => {
				const parsed = JSON.parse(data.toString());
				const image = new FakePng(parsed);
				image.data = Uint8Array.from(parsed.data);
				return image;
			},
			write: (image: FakePng) => Buffer.from(JSON.stringify({ width: image.width, height: image.height, data: [...image.data] })),
		};
		static bitblt(source: FakePng, target: FakePng, x: number, y: number, width: number, height: number) {
			for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) target.data[row * width + col] = source.data[(row + y) * source.width + col + x];
		}
	}
	const pixelmatch = (a: Uint8Array, b: Uint8Array, output: Uint8Array) => {
		let count = 0;
		for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { output[i] = 1; count++; }
		return count;
	};
	try {
		const ref = new FakePng({ width: 4, height: 3 });
		const old = new FakePng({ width: 4, height: 3 });
		const next = new FakePng({ width: 4, height: 3 });
		old.data[5] = 1;
		await Promise.all([["ref.png", ref], ["old.png", old], ["next.png", next]].map(([name, image]) => writeFile(join(dir, name as string), FakePng.sync.write(image as FakePng))));
		const config = join(dir, "regions.json");
		await writeFile(config, JSON.stringify({ reference: "ref.png", before: "old.png", after: "next.png", regions: [{ name: "shifted", reference: [0, 0, 2, 2], before: [1, 1, 2, 2], after: [2, 1, 2, 2] }] }));
		const result = await compare(config, join(dir, "out"), { pixelmatch, PNG: FakePng });
		expect(result).toEqual([{ name: "shifted", width: 2, height: 2, before: { pixels: 1, percent: 25 }, after: { pixels: 0, percent: 0 } }]);
		expect(JSON.parse(await readFile(join(dir, "out", "results.json"), "utf8"))).toEqual(result);
		await writeFile(config, JSON.stringify({ reference: "ref.png", before: "old.png", after: "next.png", regions: [{ name: "valid", reference: [0, 0, 2, 2], before: [1, 1, 2, 2], after: [2, 1, 2, 2] }, { name: "outside", reference: [3, 0, 2, 2], before: [1, 1, 2, 2], after: [2, 1, 2, 2] }] }));
		const invalidOutput = join(dir, "invalid-out");
		await expect(compare(config, invalidOutput, { pixelmatch, PNG: FakePng })).rejects.toThrow("outside");
		expect(await Bun.file(join(invalidOutput, "0-before.png")).exists()).toBe(false);
		await writeFile(config, JSON.stringify({ reference: "ref.png", before: "old.png", after: "next.png", regions: [{ name: "valid", reference: [0, 0, 2, 2], before: [1, 1, 2, 2], after: [2, 1, 2, 2] }] }));
		await expect(compare(config, join(dir, "out"), { pixelmatch, PNG: FakePng })).rejects.toThrow("Refusing to overwrite");
		const linkedOutput = join(dir, "linked-out");
		await mkdir(linkedOutput);
		await symlink(join(dir, "ref.png"), join(linkedOutput, "0-before.png"));
		const originalBytes = await readFile(join(dir, "ref.png"));
		await expect(compare(config, linkedOutput, { pixelmatch, PNG: FakePng })).rejects.toThrow("Refusing to overwrite");
		expect(await readFile(join(dir, "ref.png"))).toEqual(originalBytes);
		expect(await Bun.file(join(linkedOutput, "0-after.png")).exists()).toBe(false);
		await writeFile(join(dir, "0-before.png"), FakePng.sync.write(ref));
		await writeFile(config, JSON.stringify({ reference: "0-before.png", before: "old.png", after: "next.png", regions: [{ name: "valid", reference: [0, 0, 2, 2], before: [1, 1, 2, 2], after: [2, 1, 2, 2] }] }));
		await expect(compare(config, dir, { pixelmatch, PNG: FakePng })).rejects.toThrow("config or source");
		await writeFile(config, JSON.stringify({ reference: "ref.png", before: "old.png", after: "next.png", regions: [{ name: "first", reference: [0, 0, 2, 2], before: [1, 1, 2, 2], after: [2, 1, 2, 2] }, { name: "second", reference: [0, 0, 2, 2], before: [1, 1, 2, 2], after: [2, 1, 2, 2] }] }));
		const failureRoot = join(dir, "failure-out");
		let calls = 0;
		await expect(compare(config, failureRoot, { PNG: FakePng, pixelmatch: (...args: Parameters<typeof pixelmatch>) => {
			calls++;
			if (calls === 3) throw new Error("third crop failed");
			return pixelmatch(...args);
		} })).rejects.toThrow("third crop failed");
		expect(await Bun.file(join(failureRoot, "0-before.png")).exists()).toBe(false);
		expect(await Bun.file(join(failureRoot, "0-after.png")).exists()).toBe(false);
		expect(await Bun.file(join(failureRoot, "results.json")).exists()).toBe(false);
		await writeFile(config, JSON.stringify({ reference: "ref.png", before: "old.png", after: "next.png", regions: [{ name: "race", reference: [0, 0, 2, 2], before: [1, 1, 2, 2], after: [2, 1, 2, 2] }] }));
		const raceRoot = join(dir, "race-out");
		let raceCalls = 0;
		const competitor = FakePng.sync.write(next);
		await expect(compare(config, raceRoot, { PNG: FakePng, pixelmatch: (...args: Parameters<typeof pixelmatch>) => {
			raceCalls++;
			if (raceCalls === 2) writeFileSync(join(raceRoot, "0-after.png"), competitor);
			return pixelmatch(...args);
		} })).rejects.toThrow();
		expect(await Bun.file(join(raceRoot, "0-before.png")).exists()).toBe(false);
		expect(await readFile(join(raceRoot, "0-after.png"))).toEqual(competitor);
		expect(await Bun.file(join(raceRoot, "results.json")).exists()).toBe(false);
		await writeFile(config, JSON.stringify({ reference: "", regions: [] }));
		await expect(compare(config, invalidOutput, { pixelmatch, PNG: FakePng })).rejects.toThrow("nonempty PNG paths");
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
