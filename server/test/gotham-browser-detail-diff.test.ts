import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PNG = await import("pngjs").then((module) => module.PNG, () => undefined);

test.skipIf(!PNG)("compares native Browser detail crops and handles the shell offset", async () => {
	if (!PNG) return;
	const dir = mkdtempSync(join(tmpdir(), "browser-detail-diff-"));
	try {
		const reference = new PNG({ width: 1171, height: 615, fill: true });
		const local = new PNG({ width: 1171, height: 647, fill: true });
		const x = 10, y = 40;
		local.data.set([0, 0, 0, 255], ((y + 32) * local.width + x) * 4);
		reference.data.set([255, 0, 0, 255], (90 * reference.width + 7) * 4);
		local.data.set([255, 0, 0, 255], ((150 + 32) * local.width + 50) * 4);
		reference.data.set([255, 255, 255, 255], (46 * reference.width + 1084) * 4);
		local.data.set([0, 0, 0, 255], ((46 + 32) * local.width + 1084) * 4);
		reference.data.set([255, 0, 0, 255], (77 * reference.width + 378) * 4);
		local.data.set([255, 0, 0, 255], ((150 + 32) * local.width + 378) * 4);
		reference.data.set([0, 0, 0, 255], (78 * reference.width + 386) * 4);
		local.data.set([0, 0, 0, 255], ((151 + 32) * local.width + 386) * 4);
		local.data.set([0, 0, 0, 255], ((78 + 32) * local.width + 386) * 4);
		local.data.set([0, 0, 0, 255], ((78 + 32) * local.width + 387) * 4);
		local.data.set([0, 0, 0, 255], ((106 + 32) * local.width + 777) * 4);
		local.data.set([0, 0, 0, 255], ((104 + 32) * local.width + 1159) * 4);
		reference.data.set([255, 0, 0, 255], (421 * reference.width + 1082) * 4);
		local.data.set([255, 0, 0, 255], ((450 + 32) * local.width + 1000) * 4);
		reference.data.set([0, 0, 0, 255], (130 * reference.width + 985) * 4);
		local.data.set([0, 0, 0, 255], ((141 + 32) * local.width + 985) * 4);
		reference.data.set([0, 0, 0, 255], (140 * reference.width + 391) * 4);
		local.data.set([0, 0, 0, 255], ((140 + 32) * local.width + 391) * 4);
		const refPath = join(dir, "ref.png");
		const localPath = join(dir, "local.png");
		await Bun.write(refPath, PNG.sync.write(reference));
		await Bun.write(localPath, PNG.sync.write(local));
		const registration = join(dir, "registration.json");
		await Bun.write(registration, JSON.stringify({ "keyword-input": [50, 150], "reader-tabs": [378, 150], "links-divider": [985, 139], "links-footer": [1000, 450] }));
		const result = Bun.spawnSync(["bun", "scripts/apps/compare-browser-detail.ts", refPath, localPath, join(dir, "out"), registration], { cwd: new URL("../..", import.meta.url).pathname, stdout: "pipe", stderr: "pipe" });
		expect(result.exitCode).toBe(0);
		const { scores, localOrigins, localOffsetY } = JSON.parse(readFileSync(join(dir, "out", "scores.json"), "utf8"));
		expect(localOffsetY).toBe(32);
		expect(localOrigins["keyword-input"]).toEqual([50, 150]);
		expect(scores["filters-heading"]).toBeCloseTo(100 / (110 * 27), 8);
		expect(scores["keyword-input"]).toBe(0);
		expect(scores["reader-actions"]).toBeCloseTo(100 / (84 * 32), 8);
		expect(scores["reader-tabs"]).toBe(0);
		expect(localOrigins["reader-tabs"]).toEqual([378, 150]);
		expect(scores["reader-tab-selected"]).toBeCloseTo(100 / (58 * 18), 8);
		expect(scores["properties-card"]).toBeCloseTo(100 / (382 * 215), 8);
		expect(scores["properties-body"]).toBeCloseTo(100 / (380 * 185), 8);
		expect(scores["links-divider"]).toBe(0);
		expect(localOrigins["links-divider"]).toEqual([985, 139]);
		expect(scores["links-header"]).toBeCloseTo(300 / (384 * 29), 8);
		expect(scores["links-title"]).toBeCloseTo(100 / (64 * 22), 8);
		expect(scores["links-footer"]).toBe(0);
		expect(localOrigins["links-footer"]).toEqual([1000, 450]);
		expect(PNG.sync.read(readFileSync(join(dir, "out", "properties-card-diff.png"))).width).toBe(382);
		expect(PNG.sync.read(readFileSync(join(dir, "out", "properties-body-diff.png"))).height).toBe(185);
		expect(PNG.sync.read(readFileSync(join(dir, "out", "links-header-diff.png"))).width).toBe(384);
		expect(PNG.sync.read(readFileSync(join(dir, "out", "links-header-diff.png"))).height).toBe(29);
		expect(PNG.sync.read(readFileSync(join(dir, "out", "links-title-diff.png"))).width).toBe(64);
		expect(PNG.sync.read(readFileSync(join(dir, "out", "links-footer-diff.png"))).height).toBe(18);
		expect(PNG.sync.read(readFileSync(join(dir, "out", "reader-actions-diff.png"))).width).toBe(84);
		expect(PNG.sync.read(readFileSync(join(dir, "out", "reader-tabs-diff.png"))).width).toBe(320);
		expect(PNG.sync.read(readFileSync(join(dir, "out", "reader-tab-selected-diff.png"))).height).toBe(18);
		expect(PNG.sync.read(readFileSync(join(dir, "out", "filters-heading-diff.png"))).width).toBe(110);
		const inspect = Bun.spawnSync(["bun", "scripts/apps/compare-browser-detail.ts", refPath, localPath, join(dir, "inspect"), registration, "--inspect"], { cwd: new URL("../..", import.meta.url).pathname, stdout: "pipe", stderr: "pipe" });
		expect(inspect.exitCode).toBe(0);
		const side = PNG.sync.read(readFileSync(join(dir, "inspect", "keyword-input-side.png")));
		expect([side.width, side.height]).toEqual([214, 23]);
		expect(side.data.subarray(0, 4)).toEqual(Buffer.from([255, 0, 0, 255]));
		expect(side.data.subarray(107 * 4, 108 * 4)).toEqual(Buffer.from([255, 0, 0, 255]));
		const overlay = PNG.sync.read(readFileSync(join(dir, "inspect", "keyword-input-overlay.png")));
		expect(overlay.data.subarray(0, 4)).toEqual(Buffer.from([255, 0, 0, 255]));
		const actionsOverlay = PNG.sync.read(readFileSync(join(dir, "inspect", "reader-actions-overlay.png")));
		expect(actionsOverlay.data.subarray(0, 4)).toEqual(Buffer.from([128, 128, 128, 255]));
		expect(Bun.spawnSync(["bun", "scripts/apps/compare-browser-detail.ts", refPath, localPath, join(dir, "inspect"), registration, "--inspect"], { cwd: new URL("../..", import.meta.url).pathname, stdout: "pipe", stderr: "pipe" }).exitCode).not.toBe(0);
		const sideCollision = join(dir, "side-collision");
		await Bun.write(join(sideCollision, "links-title-side.png"), "preserved");
		const collision = Bun.spawnSync(["bun", "scripts/apps/compare-browser-detail.ts", refPath, localPath, sideCollision, "--inspect"], { cwd: new URL("../..", import.meta.url).pathname, stdout: "pipe", stderr: "pipe" });
		expect(collision.exitCode).not.toBe(0);
		expect(readFileSync(join(sideCollision, "links-title-side.png"), "utf8")).toBe("preserved");
		expect(await Bun.file(join(sideCollision, "filters-heading-diff.png")).exists()).toBe(false);
		const preserved = readFileSync(join(dir, "out", "scores.json"));
		const second = Bun.spawnSync(["bun", "scripts/apps/compare-browser-detail.ts", refPath, localPath, join(dir, "out"), registration], { cwd: new URL("../..", import.meta.url).pathname, stdout: "pipe", stderr: "pipe" });
		expect(second.exitCode).not.toBe(0);
		expect(second.stderr.toString()).toContain("Comparison outputs already exist");
		expect(readFileSync(join(dir, "out", "scores.json"))).toEqual(preserved);
		const racedDir = join(dir, "raced");
		const preload = join(dir, "fail-write.ts");
		await Bun.write(preload, `import { mock } from "bun:test"; import * as fs from "node:fs"; let writes = 0; const write = fs.writeFileSync; mock.module("node:fs", () => ({ ...fs, writeFileSync: (...args) => { if (++writes === 2) throw new Error("injected write failure"); return write(...args); } }));`);
		const raced = Bun.spawnSync(["bun", "--preload", preload, "scripts/apps/compare-browser-detail.ts", refPath, localPath, racedDir, registration, "--inspect"], { cwd: new URL("../..", import.meta.url).pathname, stdout: "pipe", stderr: "pipe" });
		expect(raced.exitCode).not.toBe(0);
		expect(await Bun.file(join(racedDir, "filters-heading-diff.png")).exists()).toBe(false);
		expect(await Bun.file(join(racedDir, "scores.json")).exists()).toBe(false);
		expect(raced.stderr.toString()).toContain("injected write failure");
		expect(await Bun.file(join(racedDir, "keyword-operator-diff.png")).exists()).toBe(false);
		expect(await Bun.file(join(racedDir, "filters-heading-side.png")).exists()).toBe(false);
		expect(await Bun.file(join(racedDir, "filters-heading-overlay.png")).exists()).toBe(false);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test.skipIf(!PNG)("compares the dark object-view component crops without rescaling", async () => {
	if (!PNG) return;
	const dir = mkdtempSync(join(tmpdir(), "browser-object-detail-"));
	try {
		const image = join(dir, "object.png");
		await Bun.write(image, PNG.sync.write(new PNG({ width: 1000, height: 702, fill: true })));
		const result = Bun.spawnSync(["bun", "scripts/apps/compare-browser-detail.ts", image, image, join(dir, "out")], { cwd: new URL("../..", import.meta.url).pathname, stdout: "pipe", stderr: "pipe" });
		expect(result.exitCode).toBe(0);
		const { scores, regions } = JSON.parse(readFileSync(join(dir, "out", "scores.json"), "utf8"));
		expect(scores).toEqual({ "links-surface": 0, "links-footer": 0, "links-group": 0, "links-object": 0, "links-row-pitch": 0 });
		expect(regions[0]).toEqual(["links-surface", 920, 76, 48, 16, 0.005]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test.skipIf(!PNG)("rejects invalid explicit registration before creating output", async () => {
	if (!PNG) return;
	const dir = mkdtempSync(join(tmpdir(), "browser-detail-registration-"));
	try {
		const image = join(dir, "native.png");
		await Bun.write(image, PNG.sync.write(new PNG({ width: 1171, height: 615, fill: true })));
		const registration = join(dir, "registration.json");
		for (const [value, error] of [
			[{ missing: [1, 2] }, "Unknown registration crop"],
			[{ "keyword-input": [0.5, 1] }, "Invalid registration coordinates"],
			[{ "keyword-input": [1160, 600] }, "outside the local viewport"],
			[[], "Registration must map crop names"],
		] as const) {
			await Bun.write(registration, JSON.stringify(value));
			const result = Bun.spawnSync(["bun", "scripts/apps/compare-browser-detail.ts", image, image, join(dir, "out"), registration], { cwd: new URL("../..", import.meta.url).pathname, stdout: "pipe", stderr: "pipe" });
			expect(result.exitCode).not.toBe(0);
			expect(result.stderr.toString()).toContain(error);
			expect(await Bun.file(join(dir, "out", "scores.json")).exists()).toBe(false);
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test.skipIf(!PNG)("rejects non-native dimensions", async () => {
	if (!PNG) return;
	const dir = mkdtempSync(join(tmpdir(), "browser-detail-size-"));
	try {
		const image = join(dir, "small.png");
		await Bun.write(image, PNG.sync.write(new PNG({ width: 1, height: 1 })));
		const result = Bun.spawnSync(["bun", "scripts/apps/compare-browser-detail.ts", image, image, join(dir, "out")], { cwd: new URL("../..", import.meta.url).pathname, stdout: "pipe", stderr: "pipe" });
		expect(result.exitCode).not.toBe(0);
		expect(result.stderr.toString()).toContain("Expected a native 1171×615 reference");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
