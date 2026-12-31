import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const script = new URL("../../scripts/graph-timeline-diff.mjs", import.meta.url).pathname;
const run = async (args: string[]) => {
	const proc = Bun.spawn(["bun", script, ...args], { stdout: "pipe", stderr: "pipe" });
	const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
	return { stdout, stderr, code };
};

test("validates timeline comparator arguments before loading optional dependencies", async () => {
	const result = await run([]);
	expect(result.code).not.toBe(0);
	expect(result.stderr).toContain("Usage: bun scripts/graph-timeline-diff.mjs");
});

const dependencies = await import("pngjs").catch(() => undefined);
(dependencies ? test : test.skip)("registers timeline pane offset and detects one changed pixel", async () => {
	if (!dependencies) return;
	const scratch = await mkdtemp(join(tmpdir(), "graph-timeline-diff-"));
	try {
		const { PNG } = dependencies;
		const make = () => {
			const image = new PNG({ width: 1139, height: 358 });
			image.data.fill(255);
			return image;
		};
		const reference = make();
		const before = make();
		const after = make();
		for (let y = 36; y < 351; y++) {
			for (let x = 8; x < 1131; x++) {
				const offset = (y * 1139 + x) * 4;
				reference.data[offset] = 50;
				before.data[((y - 1) * 1139 + x) * 4] = 50;
				after.data[((y - 1) * 1139 + x) * 4] = 50;
			}
		}
		before.data.fill(0, (40 * 1139 + 30) * 4, (40 * 1139 + 30) * 4 + 3);
		const paths = ["reference", "before", "after"].map((name) => join(scratch, `${name}.png`));
		await Promise.all([reference, before, after].map((image, i) => writeFile(paths[i], PNG.sync.write(image))));
		const result = await run([...paths, join(scratch, "diffs")]);
		expect(result.code).toBe(0);
		expect(result.stdout).toContain("before: 0.0003%");
		expect(result.stdout).toContain("after: 0.0000%");
		after.data.set(reference.data);
		after.data.fill(0, (35 * 1139 + 4) * 4, (35 * 1139 + 4) * 4 + 3);
		await writeFile(paths[2], PNG.sync.write(after));
		const fixed = await run([...paths, join(scratch, "fixed"), "--fixed"]);
		expect(fixed.code).toBe(0);
		expect(fixed.stdout).toContain("after: 0.0003%");
		const fixedImage = PNG.sync.read(await readFile(join(scratch, "fixed", "timeline-after-diff.png")));
		expect([fixedImage.width, fixedImage.height]).toEqual([1131, 317]);
		for (const [mode, x, y, width, height] of [["--top-edge", 112, 34, 836, 6], ["--legend-divider", 867, 96, 7, 222]] as const) {
			after.data.set(reference.data);
			const offset = (y * 1139 + x) * 4;
			after.data.fill(0, offset, offset + 3);
			await writeFile(paths[2], PNG.sync.write(after));
			const directory = join(scratch, mode);
			const region = await run([...paths, directory, mode]);
			expect(region.code).toBe(0);
			expect(region.stdout).toContain(`after: ${(100 / (width * height)).toFixed(4)}%`);
			const image = PNG.sync.read(await readFile(join(directory, "timeline-after-diff.png")));
			expect([image.width, image.height]).toEqual([width, height]);
			expect([...image.data.subarray(0, 4)]).toEqual([255, 0, 0, 255]);
		}
		const existing = await run([...paths, join(scratch, "diffs")]);
		expect(existing.code).not.toBe(0);
		expect(existing.stderr).toContain("Refusing to overwrite existing diff image");
		expect(existing.stdout).toBe("");
		const source = await readFile(paths[0]);
		await rm(join(scratch, "diffs"), { recursive: true, force: true });
		await symlink(paths[0], join(scratch, "diffs"));
		const collision = await run([...paths, join(scratch, "diffs")]);
		expect(collision.code).not.toBe(0);
		expect(await readFile(paths[0])).toEqual(source);
	} finally {
		await rm(scratch, { recursive: true, force: true });
	}
});
