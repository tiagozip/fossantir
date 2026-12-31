import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PNG } from "pngjs";
import { chatFrameRegions } from "./chat-frame-regions";

test("frame region presets cover G-Cloud 14, G-Cloud 15 Multi-view, and Europa fixed crops", () => {
	expect(chatFrameRegions("single", 1, 1094, 667)).toEqual([
		{ name: "side-head", x: 0, y: 52, width: 272, height: 46 },
		{ name: "side-upper-band", x: 0, y: 94, width: 272, height: 52 },
		{ name: "side-search", x: 0, y: 109, width: 272, height: 32 },
		{ name: "side-seam", x: 267, y: 98, width: 12, height: 562 },
		{ name: "panel-seam", x: 829, y: 52, width: 6, height: 615 },
		{ name: "panel-divider", x: 832, y: 98, width: 1, height: 515 },
		{ name: "room-header-divider", x: 272, y: 97, width: 560, height: 1 },
		{ name: "panel-header-divider", x: 833, y: 97, width: 261, height: 1 },
		{ name: "composer-band", x: 272, y: 612, width: 560, height: 55 },
	]);
	expect(chatFrameRegions("multi", 0.75, 1203, 616).slice(-3)).toEqual([
		{ name: "toolbar-bottom-seam", x: 196, y: 61, width: 1007, height: 1 },
		{ name: "right-stack-seam", x: 612, y: 337, width: 591, height: 1 },
		{ name: "sidebar-seam", x: 195, y: 62, width: 1, height: 554 },
	]);
	expect(chatFrameRegions("europa", 1, 1662, 952)).toEqual([
		{ name: "composer-band", x: 274, y: 880, width: 1388, height: 72 },
		{ name: "composer-box", x: 290, y: 888, width: 1356, height: 58 },
		{ name: "sidebar-header", x: 0, y: 55, width: 274, height: 45 },
		{ name: "sidebar-search", x: 0, y: 100, width: 274, height: 45 },
		{ name: "search-enclosure", x: 16, y: 102, width: 244, height: 42 },
	]);
	expect(chatFrameRegions("single", 1, 800, 600)).toEqual([]);
});

test("frame comparator loads production fonts and emits native-sized outputs", async () => {
	const scratch = await mkdtemp(join(tmpdir(), "chat-frame-diff-"));
	try {
		const reference = join(scratch, "reference.png");
		const image = new PNG({ width: 1203, height: 616 });
		image.data.fill(255);
		await Bun.write(reference, PNG.sync.write(image));
		const output = join(scratch, "out");
		const process = Bun.spawn(["bun", join(import.meta.dir, "chat-frame-diff.ts"), reference, output, "multi", "0.75"], { stdout: "pipe", stderr: "pipe" });
		const [exit, stderr] = await Promise.all([process.exited, new Response(process.stderr).text()]);
		expect(stderr).toBe("");
		expect(exit).toBe(0);
		const report = JSON.parse(await readFile(join(output, "result.json"), "utf8"));
		expect(report).toMatchObject({ mode: "multi", scale: 0.75, width: 1203, height: 616, threshold: 0.1, fontsLoaded: true });
		expect(report.regions.map((region: { name: string }) => region.name)).toEqual(["toolbar", "toolbar-leading-controls", "sidebar", "sidebar-top", "search-chat", "search-joined-channels", "multi-view-location", "sidebar-header", "sidebar-list", "columns", "toolbar-bottom-seam", "right-stack-seam", "sidebar-seam"]);
		expect(report.regions[0]).toMatchObject({ x: 196, y: 24, width: 1007, height: 38 });
		expect(report.regions.slice(4, 9)).toMatchObject([
			{ name: "search-chat", x: 0, y: 24, width: 196, height: 40 },
			{ name: "search-joined-channels", x: 0, y: 64, width: 196, height: 32 },
			{ name: "multi-view-location", x: 0, y: 96, width: 196, height: 32 },
			{ name: "sidebar-header", x: 0, y: 24, width: 196, height: 104 },
			{ name: "sidebar-list", x: 0, y: 128, width: 196, height: 488 },
		]);
		expect(report.regions.slice(10)).toMatchObject([
			{ name: "toolbar-bottom-seam", x: 196, y: 61, width: 1007, height: 1 },
			{ name: "right-stack-seam", x: 612, y: 337, width: 591, height: 1 },
			{ name: "sidebar-seam", x: 195, y: 62, width: 1, height: 554 },
		]);
		for (const region of report.regions) {
			expect(region.mismatch).toBeGreaterThanOrEqual(0);
			expect(region.percent).toBeCloseTo(region.mismatch * 100 / (region.width * region.height), 10);
		}
		for (const name of ["render", "diff", "overlay"]) {
			const result = PNG.sync.read(await readFile(join(output, `${name}.png`)));
			expect(result.width).toBe(1203);
			expect(result.height).toBe(616);
		}
		const isolated = join(scratch, "isolated");
		await mkdir(isolated);
		await Promise.all(["node_modules", "web"].map((entry) => symlink(resolve(entry), join(isolated, entry))));
		const missingFonts = Bun.spawn(["bun", join(import.meta.dir, "chat-frame-diff.ts"), reference, join(scratch, "missing-fonts"), "single"], { cwd: isolated, stdout: "pipe", stderr: "pipe" });
		const [missingExit, missingStderr] = await Promise.all([missingFonts.exited, new Response(missingFonts.stderr).text()]);
		expect(missingExit).not.toBe(0);
		expect(missingStderr).toContain("cannot read bundled Source Sans Pro font");
	} finally {
		await rm(scratch, { recursive: true, force: true });
	}
}, 60000);
