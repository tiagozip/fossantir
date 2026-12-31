import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("Browser comparator excludes the shared shell and compares native regions", async () => {
	const imageModules = await Promise.all([import("pngjs"), import("pixelmatch")]).catch(() => undefined);
	if (!imageModules) return;
	const [{ PNG }] = imageModules;
	const dir = mkdtempSync(join(tmpdir(), "browser-frame-diff-"));
	try {
		const reference = new PNG({ width: 1171, height: 615 });
		const local = new PNG({ width: 1171, height: 647 });
		for (let index = 0; index < reference.data.length; index += 4) {
			reference.data[index] = 238;
			reference.data[index + 1] = 239;
			reference.data[index + 2] = 243;
			reference.data[index + 3] = 255;
		}
		const seamStart = (58 * reference.width) * 4;
		const seamEnd = (61 * reference.width + 194) * 4;
		reference.data.fill(0, seamStart, seamStart + 3);
		reference.data.fill(0, seamEnd, seamEnd + 3);
		for (const [x, y] of [[76, 0], [85, 31], [700, 0], [999, 31], [361, 440], [368, 539], [650, 92], [1129, 103], [1129, 109]]) {
			const index = (y * reference.width + x) * 4;
			reference.data.fill(0, index, index + 3);
		}
		PNG.bitblt(reference, local, 0, 0, 1171, 615, 0, 32);
		writeFileSync(join(dir, "reference.png"), PNG.sync.write(reference));
		writeFileSync(join(dir, "local.png"), PNG.sync.write(local));
		const proc = Bun.spawn(["bun", join(import.meta.dir, "../../scripts/apps/compare-browser-frame.ts"), join(dir, "reference.png"), join(dir, "local.png"), join(dir, "diff")], { stdout: "pipe", stderr: "pipe" });
		const [code, output, error] = await Promise.all([proc.exited, new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
		if (code !== 0) throw new Error(error);
		expect(output.trim().split("\n")).toHaveLength(16);
		for (const [region, width, height] of [["toolbar-separator", 1171, 36], ["toolbar-divider", 10, 32], ["toolbar-fill", 300, 32], ["results-outer-edge", 8, 100], ["reader-top-edge", 805, 14], ["pane-toolbar-seam", 195, 4], ["reader-tab-seam", 480, 12], ["reader-card-inset", 480, 18]] as const) {
			expect(output).toContain(`${region}: 0.00%`);
			const image = PNG.sync.read(readFileSync(join(dir, "diff", `${region}-diff.png`)));
			expect([image.width, image.height]).toEqual([width, height]);
		}
		expect(output).not.toMatch(/[1-9][0-9]*\.[0-9]+%/);
		expect(output).toContain("full: 0.00%");
		expect(existsSync(join(dir, "diff", "full-diff.png"))).toBe(true);
		const saved = readFileSync(join(dir, "diff", "full-diff.png"));
		const repeat = Bun.spawn(["bun", join(import.meta.dir, "../../scripts/apps/compare-browser-frame.ts"), join(dir, "reference.png"), join(dir, "local.png"), join(dir, "diff")], { stdout: "pipe", stderr: "pipe" });
		const [repeatCode, repeatError] = await Promise.all([repeat.exited, new Response(repeat.stderr).text()]);
		expect(repeatCode).not.toBe(0);
		expect(repeatError).toContain("Output paths already exist or overlap input images");
		expect(readFileSync(join(dir, "diff", "full-diff.png"))).toEqual(saved);
		const collision = Bun.spawn(["bun", join(import.meta.dir, "../../scripts/apps/compare-browser-frame.ts"), join(dir, "diff", "full-diff.png"), join(dir, "local.png"), join(dir, "diff")], { stdout: "pipe", stderr: "pipe" });
		const [collisionCode, collisionError] = await Promise.all([collision.exited, new Response(collision.stderr).text()]);
		expect(collisionCode).not.toBe(0);
		expect(collisionError).toContain("Output paths already exist or overlap input images");
		expect(readFileSync(join(dir, "diff", "full-diff.png"))).toEqual(saved);
		const linkedOutput = join(dir, "linked-output");
		mkdirSync(linkedOutput);
		const link = join(linkedOutput, "reader-canvas-diff.png");
		symlinkSync("missing.png", link);
		const linked = Bun.spawn(["bun", join(import.meta.dir, "../../scripts/apps/compare-browser-frame.ts"), join(dir, "reference.png"), join(dir, "local.png"), linkedOutput], { stdout: "pipe", stderr: "pipe" });
		const [linkedCode, linkedError] = await Promise.all([linked.exited, new Response(linked.stderr).text()]);
		expect(linkedCode).not.toBe(0);
		expect(linkedError).toContain("Output paths already exist or overlap input images");
		expect(readlinkSync(link)).toBe("missing.png");
		expect(existsSync(join(linkedOutput, "full-diff.png"))).toBe(false);
		expect(existsSync(join(linkedOutput, "missing.png"))).toBe(false);
		const interrupted = join(dir, "interrupted");
		mkdirSync(interrupted);
		const blocker = join(interrupted, "reader-canvas-diff.png");
		const monkey = join(dir, "create-race.cjs");
		writeFileSync(monkey, `const fs=require('fs');const target=${JSON.stringify(blocker)};const original=fs.openSync;fs.openSync=function(path,flags,...rest){if(path===target&&flags==='wx'){fs.writeFileSync(path,'competitor',{flag:'wx'});}return original.call(this,path,flags,...rest);};`);
		const injected = Bun.spawn(["bun", "--preload", monkey, join(import.meta.dir, "../../scripts/apps/compare-browser-frame.ts"), join(dir, "reference.png"), join(dir, "local.png"), interrupted], { stdout: "pipe", stderr: "pipe" });
		const [injectedCode, injectedError] = await Promise.all([injected.exited, new Response(injected.stderr).text()]);
		expect(injectedCode).not.toBe(0);
		expect(injectedError).toContain("EEXIST");
		expect(existsSync(join(interrupted, "full-diff.png"))).toBe(false);
		expect(readFileSync(blocker, "utf8")).toBe("competitor");
		const replaced = join(dir, "replaced");
		mkdirSync(replaced);
		const replacedFile = join(replaced, "toolbar-diff.png");
		const replacement = join(dir, "replace-created.cjs");
		writeFileSync(replacement, `const fs=require('fs');const originalOpen=fs.openSync;const originalWrite=fs.writeFileSync;const first=${JSON.stringify(join(replaced, "full-diff.png"))};const blocker=${JSON.stringify(replacedFile)};fs.openSync=function(path,flags,...rest){if(path===blocker&&flags==='wx'){fs.unlinkSync(first);fs.writeFileSync(first,'replacement');fs.writeFileSync(path,'competitor',{flag:'wx'});}return originalOpen.call(this,path,flags,...rest);};`);
		const replaceRun = Bun.spawn(["bun", "--preload", replacement, join(import.meta.dir, "../../scripts/apps/compare-browser-frame.ts"), join(dir, "reference.png"), join(dir, "local.png"), replaced], { stdout: "pipe", stderr: "pipe" });
		const [replaceCode, replaceError] = await Promise.all([replaceRun.exited, new Response(replaceRun.stderr).text()]);
		expect(replaceCode).not.toBe(0);
		expect(replaceError).toContain("EEXIST");
		expect(readFileSync(join(replaced, "full-diff.png"), "utf8")).toBe("replacement");
		expect(readFileSync(replacedFile, "utf8")).toBe("competitor");
		const inspect = Bun.spawn(["bun", join(import.meta.dir, "../../scripts/apps/compare-browser-frame.ts"), join(dir, "reference.png"), join(dir, "local.png"), join(dir, "inspect"), "--inspect"], { stdout: "pipe", stderr: "pipe" });
		const [inspectCode, inspectError] = await Promise.all([inspect.exited, new Response(inspect.stderr).text()]);
		if (inspectCode !== 0) throw new Error(inspectError);
		const side = PNG.sync.read(readFileSync(join(dir, "inspect", "full-side.png")));
		expect(side.width).toBe(2342);
		expect(side.height).toBe(615);
		const overlay = PNG.sync.read(readFileSync(join(dir, "inspect", "full-overlay.png")));
		expect(overlay.data.subarray(0, 4)).toEqual(reference.data.subarray(0, 4));
		expect(existsSync(join(dir, "inspect", "reader-canvas-side.png"))).toBe(true);
		const seam = PNG.sync.read(readFileSync(join(dir, "inspect", "pane-toolbar-seam-overlay.png")));
		expect(seam.data.subarray(0, 4)).toEqual(Buffer.from([0, 0, 0, 255]));
		expect(seam.data.subarray(-4)).toEqual(Buffer.from([0, 0, 0, 255]));
		for (const name of ["toolbar-divider", "toolbar-fill", "results-outer-edge", "reader-tab-seam", "reader-card-inset"]) {
			const crop = PNG.sync.read(readFileSync(join(dir, "inspect", `${name}-overlay.png`)));
			expect(crop.data.subarray(0, 4)).toEqual(Buffer.from([0, 0, 0, 255]));
			expect(crop.data.subarray(-4)).toEqual(Buffer.from([0, 0, 0, 255]));
		}
		const inspectRepeat = Bun.spawn(["bun", join(import.meta.dir, "../../scripts/apps/compare-browser-frame.ts"), join(dir, "reference.png"), join(dir, "local.png"), join(dir, "inspect"), "--inspect"], { stdout: "pipe", stderr: "pipe" });
		const [inspectRepeatCode, inspectRepeatError] = await Promise.all([inspectRepeat.exited, new Response(inspectRepeat.stderr).text()]);
		expect(inspectRepeatCode).not.toBe(0);
		expect(inspectRepeatError).toContain("Output paths already exist or overlap input images");
		expect(PNG.sync.read(readFileSync(join(dir, "inspect", "full-side.png"))).width).toBe(2342);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("Browser comparator prints usage without optional image packages", async () => {
	const process = Bun.spawn(["bun", join(import.meta.dir, "../../scripts/apps/compare-browser-frame.ts")], { stdout: "pipe", stderr: "pipe" });
	const [code, error] = await Promise.all([process.exited, new Response(process.stderr).text()]);
	expect(code).not.toBe(0);
	expect(error).toContain("Usage: bun scripts/apps/compare-browser-frame.ts");
});
