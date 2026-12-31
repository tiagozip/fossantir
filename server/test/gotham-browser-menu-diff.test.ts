import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tool = join(import.meta.dir, "../../scripts/gotham-browser-menu-diff.ts");
const pngjs = await import("pngjs").catch(() => undefined);
const pixelmatch = await import("pixelmatch").catch(() => undefined);
const run = async (...args: string[]) => {
	const process = Bun.spawn(["bun", tool, ...args], { stdout: "pipe", stderr: "pipe" });
	return { code: await process.exited, out: await new Response(process.stdout).text(), err: await new Response(process.stderr).text() };
};

test("comparator explains its input requirements", async () => {
	const result = await run();
	expect(result.code).not.toBe(0);
	expect(result.err).toContain("Usage:");
});

test.skipIf(!pngjs || !pixelmatch)("comparator measures native images and refuses overwritten outputs", async () => {
	if (!pngjs) throw new Error("pngjs unavailable");
	const dir = await mkdtemp(join(tmpdir(), "browser-menu-diff-"));
	try {
		const image = new pngjs.PNG({ width: 159, height: 116 });
		image.data.fill(255);
		const bytes = pngjs.PNG.sync.write(image);
		const paths = ["ref", "before", "after", "diff"].map((name) => join(dir, `${name}.png`));
		for (const path of paths.slice(0, 3)) await Bun.write(path, bytes);
		const result = await run(...paths);
		expect(result.code).toBe(0);
		expect(JSON.parse(result.out).map((row: { percent: number }) => row.percent)).toEqual([0, 0]);
		const full = new pngjs.PNG({ width: 1171, height: 615 });
		for (let alpha = 3; alpha < full.data.length; alpha += 4) full.data[alpha] = 255;
		pngjs.PNG.bitblt(image, full, 0, 0, 159, 116, 199, 285);
		const fullPath = join(dir, "full.png");
		await Bun.write(fullPath, pngjs.PNG.sync.write(full));
		const native = await run(fullPath, paths[1], paths[2], join(dir, "native-diff.png"));
		expect(native.code).toBe(0);
		expect(JSON.parse(native.out).map((row: { referenceCrop: { x: number; y: number }; mismatched: number }) => [row.referenceCrop, row.mismatched])).toEqual([[{ x: 199, y: 285 }, 0], [{ x: 199, y: 285 }, 0]]);
		const taller = new pngjs.PNG({ width: 159, height: 136 });
		taller.data.fill(255);
		pngjs.PNG.bitblt(image, taller, 0, 0, 159, 116, 0, 0);
		const tallerPaths = ["taller-before", "taller-after"].map((name) => join(dir, `${name}.png`));
		for (const path of tallerPaths) await Bun.write(path, pngjs.PNG.sync.write(taller));
		const footprint = await run("--footprint", fullPath, ...tallerPaths, join(dir, "footprint-diff.png"));
		expect(footprint.code).toBe(0);
		expect(JSON.parse(footprint.out).map((row: { height: number; mismatched: number }) => [row.height, row.mismatched])).toEqual([[136, 3180], [136, 3180]]);
		const output = await readFile(paths[3]);
		const repeated = await run(...paths);
		expect(repeated.code).not.toBe(0);
		expect(repeated.err).toContain("Refusing to overwrite");
		expect(await readFile(paths[3])).toEqual(output);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
