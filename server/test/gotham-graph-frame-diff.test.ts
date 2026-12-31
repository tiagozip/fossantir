import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const script = new URL("../../scripts/graph-frame-diff.mjs", import.meta.url).pathname;
const run = async (args: string[]) => {
	const proc = Bun.spawn(["bun", script, ...args], { stdout: "pipe", stderr: "pipe" });
	const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
	return { stdout, stderr, code };
};

test("validates frame comparator arguments before loading optional dependencies", async () => {
	const result = await run([]);
	expect(result.code).not.toBe(0);
	expect(result.stderr).toContain("Usage: bun scripts/graph-frame-diff.mjs");
});

const dependencies = await import("pngjs").catch(() => undefined);
(dependencies ? test : test.skip)("compares Graph regions without overwriting existing outputs or inputs", async () => {
	if (!dependencies) return;
	const scratch = await mkdtemp(join(tmpdir(), "graph-frame-diff-"));
	try {
		const { PNG } = dependencies;
		const make = () => {
			const image = new PNG({ width: 1157, height: 648 });
			image.data.fill(255);
			return image;
		};
		const images = [make(), make(), make()];
		for (const [x, y] of [[20, 150], [879, 41], [1141, 100], [815, 565], [10, 92], [204, 110], [855, 159], [8, 620], [31, 635], [10, 5]]) {
			const offset = (y * 1157 + x) * 4;
			images[1].data.fill(0, offset, offset + 3);
		}
		const paths = ["reference", "before", "after"].map((name) => join(scratch, `${name}.png`));
		await Promise.all(images.map((image, i) => writeFile(paths[i], PNG.sync.write(image))));
		const output = join(scratch, "diffs");
		const success = await run([...paths, output]);
		expect(success.code).toBe(0);
		expect(success.stdout).toContain("shared-shell: 0.0027% → 0.0000%");
		expect(success.stdout).toContain("desktop-classification: 0.0062% → 0.0000%");
		expect(success.stdout).toContain("flat-canvas: 0.0059% → 0.0000%");
		expect(success.stdout).toContain("histogram-header: 0.0107% → 0.0000%");
		expect(success.stdout).toContain("histogram-top-rule: 0.0373% → 0.0000%");
		expect(success.stdout).toContain("histogram-right-edge: 0.0105% → 0.0000%");
		expect(success.stdout).toContain("zoom-registration: 0.0185% → 0.0000%");
		expect(success.stdout).toContain("finder-frame: 0.0250% → 0.0000%");
		expect(success.stdout).toContain("finder-divider: 0.7692% → 0.0000%");
		expect(success.stdout).toContain("finder-top-edge: 0.0680% → 0.0000%");
		expect(success.stdout).toContain("rail-bottom-edge: 0.5208% → 0.0000%");
		expect(success.stdout).toContain("bottom-left: 0.0478% → 0.0000%");
		expect(success.stdout).toContain("bottom-left-seams: 0.2564% → 0.0000%");
		const existing = await run([...paths, output]);
		expect(existing.code).not.toBe(0);
		expect(existing.stderr).toContain("Refusing to overwrite existing diff image");
		const sourceBytes = await readFile(paths[0]);
		await rm(output, { recursive: true, force: true });
		await symlink(paths[0], output);
		const collision = await run([...paths, output]);
		expect(collision.code).not.toBe(0);
		expect(await readFile(paths[0])).toEqual(sourceBytes);
	} finally {
		await rm(scratch, { recursive: true, force: true });
	}
});
