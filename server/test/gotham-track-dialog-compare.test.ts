import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const script = resolve(import.meta.dir, "../../scripts/apps/compare-gaia-track-task-dialog.ts");
const run = async (...args: string[]) => {
	const child = Bun.spawn(["bun", script, ...args], { cwd: tmpdir(), stdout: "pipe", stderr: "pipe" });
	const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
	return { stdout, stderr, code };
};

test("dialog comparison validates args and missing inputs before loading optional packages", async () => {
	const noArgs = await run();
	expect(noArgs.code).toBe(1);
	expect(noArgs.stderr).toContain("usage:");
	const missing = await run("/no/reference.png", "/no/before.png", "/no/after.png");
	expect(missing.code).toBe(1);
	expect(missing.stderr).toContain("missing input:");
});

const tools = await Promise.all([import("pngjs"), import("pixelmatch")]).catch(() => undefined);

test.skipIf(!tools)("dialog comparison scales captures and reports thresholded before and after differences", async () => {
	if (!tools) return;
	const { PNG } = tools[0];
	const scratch = mkdtempSync(join(tmpdir(), "track-dialog-compare-"));
	try {
		const reference = new PNG({ width: 812, height: 588 });
		reference.data.fill(255);
		const before = new PNG({ width: 1, height: 1 });
		before.data.set([0, 0, 0, 255]);
		const after = new PNG({ width: 1, height: 1 });
		after.data.set([255, 255, 255, 255]);
		for (const [name, image] of [["reference", reference], ["before", before], ["after", after]] as const) await Bun.write(join(scratch, `${name}.png`), PNG.sync.write(image));
		const result = await run(join(scratch, "reference.png"), join(scratch, "before.png"), join(scratch, "after.png"), join(scratch, "output"));
		expect(result.code).toBe(0);
		const report = JSON.parse(result.stdout);
		expect(report.before.percent).toBe(100);
		expect(report.after.percent).toBe(0);
		expect(report.registration).toBe("nearest-neighbor-full-image");
		expect(report.warning).toContain("not a Gaia");
		expect(await Bun.file(join(scratch, "output", "before-diff.png")).exists()).toBe(true);
		const bad = await run(join(scratch, "before.png"), join(scratch, "before.png"), join(scratch, "after.png"));
		expect(bad.code).toBe(1);
		expect(bad.stderr).toContain("reference must be 812x588");
		const corrupt = join(scratch, "corrupt.png");
		await Bun.write(corrupt, "not an image");
		const invalidOutput = join(scratch, "invalid-output");
		const invalid = await run(join(scratch, "reference.png"), join(scratch, "before.png"), corrupt, invalidOutput);
		expect(invalid.code).toBe(1);
		expect(invalid.stderr).toContain(`cannot read PNG: ${corrupt}`);
		expect(existsSync(invalidOutput)).toBe(false);
		const inputCollision = join(scratch, "after-diff.png");
		const original = PNG.sync.write(reference);
		await Bun.write(inputCollision, original);
		const collision = await run(inputCollision, join(scratch, "before.png"), join(scratch, "after.png"), scratch);
		expect(collision.code).toBe(1);
		expect(collision.stderr).toContain("output would overwrite");
		expect(Buffer.from(await Bun.file(inputCollision).arrayBuffer())).toEqual(original);
		expect(existsSync(join(scratch, "before-scaled.png"))).toBe(false);
		const rerun = await run(join(scratch, "reference.png"), join(scratch, "before.png"), join(scratch, "after.png"), join(scratch, "output"));
		expect(rerun.code).toBe(1);
		expect(rerun.stderr).toContain("output would overwrite");
		const symlinkOutput = join(scratch, "symlink-output");
		mkdirSync(symlinkOutput);
		symlinkSync(join(scratch, "missing-target.png"), join(symlinkOutput, "before-diff.png"));
		const dangling = await run(join(scratch, "reference.png"), join(scratch, "before.png"), join(scratch, "after.png"), symlinkOutput);
		expect(dangling.code).toBe(1);
		expect(dangling.stderr).toContain("output would overwrite");
		const raceOutput = join(scratch, "race-output");
		const fixture = join(scratch, "race-comparator.ts");
		const source = await Bun.file(script).text();
		const writePoint = `writeOutput(resolve(outputDirectory, \`\${label}-diff.png\`), PNG.sync.write(diff));`;
		expect(source.split(writePoint)).toHaveLength(2);
		await Bun.write(fixture, source.replace(writePoint, `writeFileSync(resolve(outputDirectory, \`\${label}-diff.png\`), "competitor", { flag: "wx" });\n${writePoint}`));
		symlinkSync(resolve(import.meta.dir, "../../node_modules"), join(scratch, "node_modules"));
		const child = Bun.spawn(["bun", fixture, join(scratch, "reference.png"), join(scratch, "before.png"), join(scratch, "after.png"), raceOutput], { stdout: "pipe", stderr: "pipe" });
		const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
		expect(code).toBe(1);
		expect(stderr).toContain("cannot write comparison output without overwriting");
		expect(await Bun.file(join(raceOutput, "before-diff.png")).text()).toBe("competitor");
		expect(existsSync(join(raceOutput, "before-scaled.png"))).toBe(false);
		expect(existsSync(join(raceOutput, "after-scaled.png"))).toBe(false);
		const replacedOutput = join(scratch, "replaced-output");
		const firstOutput = `writeOutput(resolve(outputDirectory, \`\${label}-scaled.png\`), PNG.sync.write(scaled));`;
		expect(source.split(firstOutput)).toHaveLength(2);
		const competitor = `writeOutput(resolve(outputDirectory, \`\${label}-scaled.png\`), PNG.sync.write(scaled));\nif (label === "before") { rmSync(resolve(outputDirectory, "before-scaled.png")); writeFileSync(resolve(outputDirectory, "before-scaled.png"), "replacement", { flag: "wx" }); }`;
		await Bun.write(fixture, source.replace(firstOutput, competitor).replace(writePoint, `writeFileSync(resolve(outputDirectory, \`\${label}-diff.png\`), "competitor", { flag: "wx" });\n${writePoint}`));
		const replacement = Bun.spawn(["bun", fixture, join(scratch, "reference.png"), join(scratch, "before.png"), join(scratch, "after.png"), replacedOutput], { stdout: "pipe", stderr: "pipe" });
		expect(await replacement.exited).toBe(1);
		expect(await Bun.file(join(replacedOutput, "before-scaled.png")).text()).toBe("replacement");
		expect(await Bun.file(join(replacedOutput, "before-diff.png")).text()).toBe("competitor");
		expect(existsSync(join(symlinkOutput, "before-scaled.png"))).toBe(false);
		expect(existsSync(join(scratch, "missing-target.png"))).toBe(false);
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
});
