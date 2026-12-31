import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { regions, writeFrameOutputs } from "../../scripts/apps/shell-frame-diff";

const hasImageTools = ["pngjs", "pixelmatch"].every((name) => {
	try {
		return Boolean(import.meta.resolve(name));
	} catch {
		return false;
	}
});
const { PNG } = hasImageTools ? await import("pngjs") : { PNG: undefined };

if (!hasImageTools) console.log("shell frame comparator test skipped: install optional pixelmatch and pngjs with bun add --no-save");

const image = (width: number, height: number, paint: (x: number, y: number) => number) => {
	if (!PNG) throw new Error("pngjs is required for comparator fixtures");
	const png = new PNG({ width, height });
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++) {
			const i = (y * width + x) * 4;
			const value = paint(x, y);
			png.data[i] = value;
			png.data[i + 1] = value;
			png.data[i + 2] = value;
			png.data[i + 3] = 255;
		}
	return PNG.sync.write(png);
};

test("shell frame output rollback does not remove a replaced file", async () => {
	const dir = await mkdtemp(join(tmpdir(), "shell-frame-replacement-"));
	try {
		const targets = ["reference", "local", "diff"].map((name) => join(dir, `${name}.png`));
		const swapped = Buffer.from("replacement");
		await expect(writeFrameOutputs(targets, [Buffer.from("fresh-reference"), Buffer.from("fresh-local"), Buffer.from("fresh-diff")], async () => {
			await rm(targets[0]);
			await Bun.write(targets[0], swapped);
			await Bun.write(targets[1], "collision");
		})).rejects.toThrow();
		expect(Buffer.from(await Bun.file(targets[0]).arrayBuffer()).equals(swapped)).toBe(true);
		expect(await Bun.file(targets[1]).text()).toBe("collision");
		expect(await Bun.file(targets[2]).exists()).toBe(false);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test("shell frame output rollback removes only files from the failed invocation", async () => {
	const dir = await mkdtemp(join(tmpdir(), "shell-frame-write-"));
	try {
		const targets = ["reference", "local", "diff"].map((name) => join(dir, `${name}.png`));
		await Bun.write(targets[1], "existing");
		await expect(writeFrameOutputs(targets, [Buffer.from("fresh-reference"), Buffer.from("new-local"), Buffer.from("new-diff")])).rejects.toThrow();
		expect(await Bun.file(targets[0]).exists()).toBe(false);
		expect(await Bun.file(targets[1]).text()).toBe("existing");
		expect(await Bun.file(targets[2]).exists()).toBe(false);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test.skipIf(!hasImageTools)("shell frame comparator registers the native alternate graph strip", async () => {
	const dir = await mkdtemp(join(tmpdir(), "shell-graph-alternate-"));
	try {
		const reference = join(dir, "reference.png");
		const local = join(dir, "local.png");
		await Bun.write(reference, image(1143, 691, () => 0));
		await Bun.write(local, image(1143, 691, (_x, y) => (y === 18 || y === 19 ? 255 : 0)));
		const run = () => Bun.spawnSync(["bun", "scripts/apps/shell-frame-diff.ts", reference, local, join(dir, "out"), "graph-alternate"], { cwd: join(import.meta.dir, "../.."), stdout: "pipe", stderr: "pipe" });
		const result = run();
		expect(result.exitCode).toBe(0);
		expect(JSON.parse(result.stdout.toString())).toMatchObject({ rect: { x: 0, y: 0, width: 1143, height: 19 }, pixels: 1143, percent: 5.2632 });
		await Bun.write(local, image(1143, 19, () => 0));
		const wrong = run();
		expect(wrong.exitCode).not.toBe(0);
		expect(wrong.stderr.toString()).toContain("both 1143x691");
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test.skipIf(!hasImageTools)("shell frame comparator excludes the graph banner in both registrations", async () => {
	const dir = await mkdtemp(join(tmpdir(), "shell-graph-primary-"));
	try {
		const reference = join(dir, "reference.png");
		await Bun.write(reference, image(1157, 648, (_x, y) => (y < 14 || y === 37 || y === 38 ? 255 : 0)));
		for (const [region, height] of [["graph-native", 648], ["graph-scaled", 24]] as const) {
			const local = join(dir, `${region}.png`);
			await Bun.write(local, image(1157, height, (_x, y) => (y >= 24 ? 255 : 0)));
			const run = () => Bun.spawnSync(["bun", "scripts/apps/shell-frame-diff.ts", reference, local, join(dir, region), region], { cwd: join(import.meta.dir, "../.."), stdout: "pipe", stderr: "pipe" });
			const result = run();
			expect(result.exitCode).toBe(0);
			expect(JSON.parse(result.stdout.toString())).toMatchObject({ rect: { x: 0, y: 14, width: 1157, height: 24 }, pixels: 1157, percent: 4.1667 });
			await Bun.write(local, image(1157, height === 24 ? 648 : 24, () => 0));
			const wrong = run();
			expect(wrong.exitCode).not.toBe(0);
			expect(wrong.stderr.toString()).toContain(`local image at 1157x${height}`);
		}
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test.skipIf(!hasImageTools)("shell frame comparator registers native explorer and modern bars", async () => {
	const dir = await mkdtemp(join(tmpdir(), "shell-native-bars-"));
	try {
		for (const [region, width, height, y, cropHeight] of [["explorer-native", 1161, 653, 13, 26], ["bar-native", 1203, 616, 0, 24], ["gaia-video", 1920, 1080, 0, 32]] as const) {
			const reference = join(dir, `${region}-reference.png`);
			const local = join(dir, `${region}-local.png`);
			await Bun.write(reference, image(width, height, (_x, row) => (row < y || row === y + cropHeight - 1 || row === y + cropHeight ? 255 : 0)));
			await Bun.write(local, image(width, height, (_x, row) => (row >= cropHeight ? 255 : 0)));
			const run = () => Bun.spawnSync(["bun", "scripts/apps/shell-frame-diff.ts", reference, local, join(dir, region), region], { cwd: join(import.meta.dir, "../.."), stdout: "pipe", stderr: "pipe" });
			const result = run();
			expect(result.exitCode).toBe(0);
			expect(JSON.parse(result.stdout.toString())).toMatchObject({ rect: { x: 0, y, width, height: cropHeight }, pixels: width });
			await Bun.write(local, image(width, cropHeight, () => 0));
			const wrong = run();
			expect(wrong.exitCode).not.toBe(0);
			expect(wrong.stderr.toString()).toContain("native");
		}
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test.skipIf(!hasImageTools)("shell frame inspection outputs preserve registration and refuse collisions", async () => {
	if (!PNG) throw new Error("Missing PNG fixture tools");
	const dir = await mkdtemp(join(tmpdir(), "shell-inspect-"));
	try {
		const reference = join(dir, "reference.png");
		const local = join(dir, "local.png");
		await Bun.write(reference, image(1203, 616, () => 0));
		await Bun.write(local, image(1203, 24, () => 200));
		const output = join(dir, "output");
		const run = (flag: string) => Bun.spawnSync(["bun", "scripts/apps/shell-frame-diff.ts", reference, local, output, "search", flag], { cwd: join(import.meta.dir, "../.."), stdout: "pipe", stderr: "pipe" });
		const result = run("--inspect");
		expect(result.exitCode).toBe(0);
		const side = PNG.sync.read(Buffer.from(await Bun.file(join(output, "search-side.png")).arrayBuffer()));
		const overlay = PNG.sync.read(Buffer.from(await Bun.file(join(output, "search-overlay.png")).arrayBuffer()));
		expect([side.width, side.height, overlay.width, overlay.height]).toEqual([190, 24, 95, 24]);
		expect([...side.data.subarray(0, 4)]).toEqual([0, 0, 0, 255]);
		expect([...side.data.subarray(95 * 4, 95 * 4 + 4)]).toEqual([200, 200, 200, 255]);
		expect([...overlay.data.subarray(0, 4)]).toEqual([100, 100, 100, 255]);
		await Promise.all(["reference", "local", "diff", "side"].map((name) => rm(join(output, `search-${name}.png`))));
		const collision = run("--inspect");
		expect(collision.exitCode).not.toBe(0);
		expect(await Bun.file(join(output, "search-reference.png")).exists()).toBe(false);
		expect(PNG.sync.read(Buffer.from(await Bun.file(join(output, "search-overlay.png")).arrayBuffer())).data.equals(overlay.data)).toBe(true);
		expect(run("--unknown").exitCode).not.toBe(0);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test.skipIf(!hasImageTools)("shell frame comparator isolates the empty bar fill from controls and title", async () => {
	expect(regions["fill-native"]).toEqual({ x: 768, y: 0, width: 210, height: 24 });
	const dir = await mkdtemp(join(tmpdir(), "shell-fill-native-"));
	try {
		await Bun.write(join(dir, "reference.png"), image(1203, 616, (x) => (x < 768 || x >= 978 ? 255 : 0)));
		await Bun.write(join(dir, "local.png"), image(1203, 24, (x) => (x === 800 ? 255 : 0)));
		const result = Bun.spawnSync(["bun", "scripts/apps/shell-frame-diff.ts", join(dir, "reference.png"), join(dir, "local.png"), join(dir, "out"), "fill-native"], { cwd: join(import.meta.dir, "../.."), stdout: "pipe", stderr: "pipe" });
		expect(result.exitCode).toBe(0);
		expect(JSON.parse(result.stdout.toString())).toMatchObject({ rect: { x: 768, y: 0, width: 210, height: 24 }, pixels: 24, percent: 0.4762 });
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test.skipIf(!hasImageTools)("shell frame comparator measures fixed bar and search regions", async () => {
	expect(regions.search).toEqual({ x: 1108, y: 0, width: 95, height: 24 });
	const dir = await mkdtemp(join(tmpdir(), "shell-frame-diff-"));
	try {
		await Bun.write(join(dir, "reference.png"), image(1203, 616, () => 0));
		await Bun.write(join(dir, "local.png"), image(1203, 24, (x) => (x >= 1108 && x < 1203 ? 255 : 0)));
		const run = (region: string) => Bun.spawnSync(["bun", "scripts/apps/shell-frame-diff.ts", join(dir, "reference.png"), join(dir, "local.png"), join(dir, region), region], { cwd: join(import.meta.dir, "../.."), stdout: "pipe", stderr: "pipe" });
		const bar = run("bar");
		expect(bar.exitCode).toBe(0);
		expect(JSON.parse(bar.stdout.toString())).toMatchObject({ pixels: 2280, percent: 7.8969 });
		const search = run("search");
		expect(search.exitCode).toBe(0);
		expect(JSON.parse(search.stdout.toString())).toMatchObject({ pixels: 2280, percent: 100 });
		expect(await Bun.file(join(dir, "search", "search-diff.png")).exists()).toBe(true);
		await Bun.write(join(dir, "wrong.png"), image(1203, 32, () => 0));
		const wrong = Bun.spawnSync(["bun", "scripts/apps/shell-frame-diff.ts", join(dir, "reference.png"), join(dir, "wrong.png"), join(dir, "wrong"), "bar"], { cwd: join(import.meta.dir, "../.."), stderr: "pipe" });
		expect(wrong.exitCode).not.toBe(0);
		expect(wrong.stderr.toString()).toContain("1604x32 local bar");
		const proto = run("toString");
		expect(proto.exitCode).not.toBe(0);
		const existingDiff = join(dir, "search", "search-diff.png");
		const before = Buffer.from(await Bun.file(existingDiff).arrayBuffer());
		const repeat = run("search");
		expect(repeat.exitCode).not.toBe(0);
		expect(repeat.stderr.toString()).toContain("already exists");
		expect(Buffer.from(await Bun.file(existingDiff).arrayBuffer()).equals(before)).toBe(true);
		const collision = join(dir, "bar-reference.png");
		await Bun.write(collision, image(1203, 616, () => 77));
		const original = Buffer.from(await Bun.file(collision).arrayBuffer());
		const inputCollision = Bun.spawnSync(["bun", "scripts/apps/shell-frame-diff.ts", collision, join(dir, "local.png"), dir, "bar"], { cwd: join(import.meta.dir, "../.."), stderr: "pipe" });
		expect(inputCollision.exitCode).not.toBe(0);
		expect(Buffer.from(await Bun.file(collision).arrayBuffer()).equals(original)).toBe(true);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
