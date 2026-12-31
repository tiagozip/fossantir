import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { resolve } from "node:path";
import { tmpdir } from "node:os";

const script = resolve(import.meta.dir, "compare-gaia-track-properties.tsx");
const run = (...args: string[]) => {
	const result = Bun.spawnSync([process.execPath, script, ...args], { cwd: tmpdir() });
	return { code: result.exitCode, error: result.stderr.toString() };
};

test("explains the required local reference before loading comparison packages", () => {
	const result = run();
	expect(result.code).not.toBe(0);
	expect(result.error).toContain("Usage: bun scripts/apps/compare-gaia-track-properties.tsx <local-map-overview.png>");
});

test("rejects a branch or option in place of a reproducible baseline hash", () => {
	for (const baseline of ["HEAD", "--all"]) {
		const result = run("reference.png", baseline);
		expect(result.code).not.toBe(0);
		expect(result.error).toContain("Baseline must be a git commit hash");
	}
});

test("writes inspectable PNG crops without replacing prior files or dangling links", async () => {
	const { PNG } = await import("pngjs");
	const dir = await mkdtemp(resolve(tmpdir(), "track-property-diff-"));
	try {
		const reference = resolve(dir, "input.png");
		const image = new PNG({ width: 3328, height: 1584 });
		image.data.fill(255);
		await Bun.write(reference, PNG.sync.write(image));
		const output = resolve(dir, "output");
		const result = run(reference, "80525a45", output);
		expect(result.code).toBe(0);
		for (const name of ["reference", "baseline", "baseline-diff", "current", "current-diff"]) {
			const png = PNG.sync.read(await readFile(resolve(output, `${name}.png`)));
			expect([png.width, png.height]).toEqual([650, 200]);
		}
		const before = await readFile(resolve(output, "current.png"));
		expect(run(reference, "80525a45", output).error).toContain("Comparison output already exists");
		expect(await readFile(resolve(output, "current.png"))).toEqual(before);
		await rm(resolve(output, "reference.png"));
		await symlink(resolve(dir, "missing.png"), resolve(output, "reference.png"));
		await rm(resolve(output, "baseline.png"));
		const linked = run(reference, "80525a45", output);
		expect(linked.code).not.toBe(0);
		expect(linked.error).toContain(`Comparison output already exists: ${resolve(output, "reference.png")}`);
		expect(await Bun.file(resolve(output, "baseline.png")).exists()).toBe(false);
		expect(await Bun.file(resolve(dir, "missing.png")).exists()).toBe(false);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}, 60000);

test("reports a missing reference path before launching Chromium", () => {
	const path = `/tmp/missing-track-reference-${crypto.randomUUID()}.png`;
	const result = run(path);
	expect(result.code).not.toBe(0);
	expect(result.error).toContain(`Reference PNG does not exist: ${path}`);
});
