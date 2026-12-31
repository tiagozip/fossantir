import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("states comparator shows usage without loading image packages", () => {
	const run = Bun.spawnSync(["bun", "scripts/dossier-states-diff.mjs"], { cwd: join(import.meta.dir, "../..") });
	expect(run.exitCode).toBe(1);
	expect(run.stderr.toString()).toContain("selected-dot");
});

test("states comparator rejects inherited region names before opening inputs", () => {
	const run = Bun.spawnSync(["bun", "scripts/dossier-states-diff.mjs", "ref.png", "before.png", "after.png", "constructor"], { cwd: join(import.meta.dir, "../..") });
	expect(run.exitCode).toBe(1);
	expect(run.stderr.toString()).toContain("Usage:");
});

test.skipIf(process.env.FOSSANTIR_STATES_DIFF_TEST !== "1")("states comparator measures fixed-coordinate selected-dot differences", async () => {
	const { PNG } = await import("pngjs");
	const dir = mkdtempSync(join(tmpdir(), "dossier-states-diff-"));
	const outputDirectories: string[] = [];
	try {
		const make = (dot: number, labelPixels = 0) => {
			const png = new PNG({ width: 1165, height: 701 });
			png.data.fill(255);
			const i = (127 * 1165 + 16) * 4;
			png.data[i] = dot;
			png.data[i + 1] = dot;
			png.data[i + 2] = dot;
			for (const [x, y] of [[30, 117], [129, 138], [130, 138], [129, 139], [20, 72], [159, 98], [160, 98], [159, 99]]) {
				const offset = (y * 1165 + x) * 4;
				png.data.fill(dot, offset, offset + 3);
			}
			for (let x = 0; x < labelPixels; x++) png.data.fill(0, (125 * 1165 + 35 + x) * 4, (125 * 1165 + 35 + x) * 4 + 3);
			return PNG.sync.write(png);
		};
		const ref = join(dir, "ref.png");
		const before = join(dir, "before.png");
		const after = join(dir, "after.png");
		writeFileSync(ref, make(0));
		writeFileSync(before, make(255));
		writeFileSync(after, make(0));
		const run = Bun.spawnSync(["bun", "scripts/dossier-states-diff.mjs", ref, before, after, "selected-dot"], { cwd: join(import.meta.dir, "../..") });
		expect(run.exitCode).toBe(0);
		const parsed = JSON.parse(run.stdout.toString());
		outputDirectories.push(parsed.outputDirectory);
		expect(parsed.outputDirectory).not.toBe(dir);
		expect(parsed.before).toEqual({ pixels: 1, percent: 0.6944 });
		expect(parsed.after.pixels).toBe(0);
		const sentinel = join(parsed.outputDirectory, "selected-dot-before-diff.png");
		const bytes = await Bun.file(sentinel).bytes();
		const repeat = Bun.spawnSync(["bun", "scripts/dossier-states-diff.mjs", ref, before, after, "selected-dot"], { cwd: join(import.meta.dir, "../..") });
		expect(repeat.exitCode).toBe(0);
		const next = JSON.parse(repeat.stdout.toString());
		outputDirectories.push(next.outputDirectory);
		expect(next.outputDirectory).not.toBe(parsed.outputDirectory);
		expect(await Bun.file(sentinel).bytes()).toEqual(bytes);
		const label = Bun.spawnSync(["bun", "scripts/dossier-states-diff.mjs", ref, before, after, "selected-label"], { cwd: join(import.meta.dir, "../..") });
		expect(label.exitCode).toBe(0);
		const selected = JSON.parse(label.stdout.toString());
		outputDirectories.push(selected.outputDirectory);
		expect(selected.bounds).toEqual({ x: 30, y: 117, width: 100, height: 22 });
		expect(selected.before).toEqual({ pixels: 2, percent: 0.0909 });
		expect(selected.after).toEqual({ pixels: 0, percent: 0 });
		const title = Bun.spawnSync(["bun", "scripts/dossier-states-diff.mjs", ref, before, after, "outline-title"], { cwd: join(import.meta.dir, "../..") });
		expect(title.exitCode).toBe(0);
		const titleResult = JSON.parse(title.stdout.toString());
		outputDirectories.push(titleResult.outputDirectory);
		expect(titleResult.bounds).toEqual({ x: 20, y: 72, width: 140, height: 27 });
		expect(titleResult.before).toEqual({ pixels: 2, percent: 0.0529 });
		expect(titleResult.after).toEqual({ pixels: 0, percent: 0 });
		for (const [pixels, exitCode] of [[43, 0], [44, 2], [45, 2]]) {
			writeFileSync(after, make(0, pixels));
			const checked = Bun.spawnSync(["bun", "scripts/dossier-states-diff.mjs", ref, before, after, "selected-label", "--require-match"], { cwd: join(import.meta.dir, "../..") });
			const result = JSON.parse(checked.stdout.toString());
			outputDirectories.push(result.outputDirectory);
			expect(result.after.pixels).toBe(pixels);
			expect(checked.exitCode).toBe(exitCode);
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
		for (const output of outputDirectories) rmSync(output, { recursive: true, force: true });
	}
});
