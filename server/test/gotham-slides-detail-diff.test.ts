import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const optionalTools = await Promise.all([import("pixelmatch"), import("pngjs")]).catch(() => undefined);

test.skipIf(!optionalTools)("slides detail comparator independently registers equal-size crops", () => {
	const { PNG } = optionalTools![1];
	const directory = mkdtempSync(join(tmpdir(), "slides-detail-diff-"));
	try {
		const source = new PNG({ width: 8, height: 8 });
		source.data.fill(255);
		const before = new PNG({ width: 10, height: 10 });
		before.data.fill(255);
		const after = new PNG({ width: 6, height: 6 });
		after.data.fill(255);
		before.data.set([0, 0, 0, 255], (2 * 10 + 2) * 4);
		for (const [name, png] of [["reference", source], ["before", before], ["after", after]] as const) writeFileSync(join(directory, `${name}.png`), PNG.sync.write(png));
		const run = (...specs: string[]) => Bun.spawnSync([process.execPath, "scripts/compare-gotham-slides-detail.ts", ...specs], { cwd: `${import.meta.dir}/../..` });
		const output = join(directory, "output");
		const result = run(`${directory}/reference.png:1,1,4,4`, `${directory}/before.png:2,2,4,4`, `${directory}/after.png:0,0,4,4`, output);
		expect(result.exitCode).toBe(0);
		expect(result.stdout.toString()).toContain("before\t1/16\t6.2500%");
		expect(result.stdout.toString()).toContain("after\t0/16\t0.0000%");
		expect(PNG.sync.read(readFileSync(join(output, "before-diff.png"))).width).toBe(4);
		expect(PNG.sync.read(readFileSync(join(output, "after-overlay.png"))).height).toBe(4);
		const invalid = run(`${directory}/reference.png:1,1,4,4`, `${directory}/before.png:8,8,4,4`, `${directory}/after.png:0,0,4,4`);
		expect(invalid.exitCode).not.toBe(0);
		expect(invalid.stderr.toString()).toContain("crop lies outside");
		const unsupported = run(`${directory}/reference.jpg:1,1,4,4`, `${directory}/before.png:2,2,4,4`, `${directory}/after.png:0,0,4,4`);
		expect(unsupported.exitCode).not.toBe(0);
		expect(unsupported.stderr.toString()).toContain("only PNG input is supported");
		writeFileSync(join(directory, "invalid.png"), "not a png");
		const malformed = run(`${directory}/invalid.png:0,0,4,4`, `${directory}/before.png:2,2,4,4`, `${directory}/after.png:0,0,4,4`);
		expect(malformed.exitCode).not.toBe(0);
		expect(malformed.stderr.toString()).toContain("invalid PNG input");
		const oversized = run(`${directory}/reference.png:999999999999999999999,0,4,4`, `${directory}/before.png:2,2,4,4`, `${directory}/after.png:0,0,4,4`);
		expect(oversized.exitCode).not.toBe(0);
		expect(oversized.stderr.toString()).toContain("safe integers");
		const original = readFileSync(join(directory, "reference.png"));
		rmSync(join(output, "after-overlay.png"));
		symlinkSync(join(directory, "reference.png"), join(output, "after-overlay.png"));
		const collision = run(`${directory}/reference.png:1,1,4,4`, `${directory}/before.png:2,2,4,4`, `${directory}/after.png:0,0,4,4`, output);
		expect(collision.exitCode).not.toBe(0);
		expect(collision.stderr.toString()).toContain("output would overwrite an input image");
		expect(readFileSync(join(directory, "reference.png"))).toEqual(original);
		rmSync(join(output, "after-overlay.png"));
		const competitor = Buffer.from("competitor");
		writeFileSync(join(output, "after-diff.png"), competitor);
		const rerun = run(`${directory}/reference.png:1,1,4,4`, `${directory}/before.png:2,2,4,4`, `${directory}/after.png:0,0,4,4`, output);
		expect(rerun.exitCode).not.toBe(0);
		expect(rerun.stderr.toString()).toContain("output already exists");
		expect(readFileSync(join(output, "after-diff.png"))).toEqual(competitor);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});
