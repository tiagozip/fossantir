import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const available = await import("pngjs").then(() => import("pixelmatch")).then(() => true).catch(() => false);
const scratch = mkdtempSync(join(tmpdir(), "browser-actions-diff-"));
const program = join(import.meta.dir, "compare-browser-actions.ts");
const reference = join(scratch, "reference.png");
const before = join(scratch, "before.png");
const after = join(scratch, "after.png");

beforeAll(async () => {
	if (!available) return;
	const { PNG } = await import("pngjs");
	const make = async (path: string, width: number, height: number, shade: number) => {
		const image = new PNG({ width, height });
		for (let i = 0; i < image.data.length; i += 4) {
			image.data[i] = shade;
			image.data[i + 1] = shade;
			image.data[i + 2] = shade;
			image.data[i + 3] = 255;
		}
		await Bun.write(path, PNG.sync.write(image));
	};
	await make(reference, 1171, 615, 255);
	await make(before, 160, 184, 0);
	await make(after, 160, 184, 255);
});

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const run = async (...args: string[]) => {
	const proc = Bun.spawn(["bun", program, ...args], { stdout: "pipe", stderr: "pipe" });
	return { status: await proc.exited, out: await new Response(proc.stdout).text(), err: await new Response(proc.stderr).text() };
};

describe.skipIf(!available)("Browser actions comparator", () => {
	test("compares independent native input images and emits diffs", async () => {
		const out = join(scratch, "out");
		const result = await run(reference, before, after, out);
		expect(result.status).toBe(0);
		const data = JSON.parse(result.out);
		expect(data.reference.crop).toEqual({ x: 198, y: 67, width: 160, height: 184 });
		expect(data.before.percent).toBe(100);
		expect(data.after.percent).toBe(0);
		expect(data.before.fullBounds.percent).toBe(100);
		expect(data.after.fullBounds.percent).toBe(0);
		expect(await Bun.file(join(out, "before-before-diff.png")).exists()).toBe(true);
		expect(await Bun.file(join(out, "after-after-diff.png")).exists()).toBe(true);
		const duplicate = await run(reference, before, after, out);
		expect(duplicate.status).not.toBe(0);
		expect(duplicate.err).toContain("already exist");
	});

	test("compares a fixed screen crop without masking placement", async () => {
		const { PNG } = await import("pngjs");
		const shifted = join(scratch, "shifted-screen.png");
		const aligned = join(scratch, "aligned-screen.png");
		const native = join(scratch, "native-screen.png");
		const draw = async (path: string, x: number) => {
			const image = new PNG({ width: 1171, height: 615 });
			image.data.fill(255);
			for (let y = 67; y < 251; y++) for (let column = x; column < x + 160; column++) {
				const index = (y * image.width + column) * 4;
				image.data[index] = 0;
				image.data[index + 1] = 0;
				image.data[index + 2] = 0;
			}
			await Bun.write(path, PNG.sync.write(image));
		};
		await draw(shifted, 199);
		await draw(aligned, 198);
		await draw(native, 198);
		const source = await run("--screen", native, shifted, aligned);
		expect(source.status).toBe(0);
		const data = JSON.parse(source.out);
		expect(data.mode).toBe("screen");
		expect(data.before.mismatches).toBe(184);
		expect(data.after.mismatches).toBe(0);
		const invalid = await run("--screen", reference, before, after);
		expect(invalid.status).not.toBe(0);
		expect(invalid.err).toContain("screen inputs must be native");
	});

	test("reports a named fixed screen region independently of the menu", async () => {
		const { PNG } = await import("pngjs");
		const changed = join(scratch, "changed-trigger.png");
		const same = join(scratch, "same-screen.png");
		const image = PNG.sync.read(Buffer.from(await Bun.file(reference).arrayBuffer()));
		await Bun.write(same, PNG.sync.write(image));
		const index = (38 * image.width + 342) * 4;
		image.data.fill(0, index, index + 3);
		await Bun.write(changed, PNG.sync.write(image));
		const result = await run("--screen", "--region", "interior", reference, changed, same);
		expect(result.status).toBe(0);
		const data = JSON.parse(result.out);
		expect(data.reference.crop).toEqual({ x: 342, y: 38, width: 8, height: 2 });
		expect(data.before.mismatches).toBe(1);
		expect(data.before.percent).toBe(6.25);
		expect(data.after.percent).toBe(0);
	});

	test("counts pixels of a menu wider than the reference", async () => {
		const { PNG } = await import("pngjs");
		const oversized = join(scratch, "wide.png");
		const image = new PNG({ width: 180, height: 184 });
		image.data.fill(255);
		for (let row = 0; row < image.height; row++) {
			for (let column = 160; column < image.width; column++) {
				const index = (row * image.width + column) * 4;
				image.data[index] = 0;
				image.data[index + 1] = 0;
				image.data[index + 2] = 0;
			}
		}
		await Bun.write(oversized, PNG.sync.write(image));
		const result = await run(reference, oversized, after);
		expect(result.status).toBe(0);
		const data = JSON.parse(result.out);
		expect(data.before.percent).toBe(0);
		expect(data.before.fullBounds.width).toBe(180);
		expect(data.before.fullBounds.percent).toBeGreaterThan(0);
	});

	test("preserves an existing after diff without writing partial outputs", async () => {
		const { writeFileSync, readFileSync } = await import("node:fs");
		const output = join(scratch, "collision");
		const { mkdirSync } = await import("node:fs");
		mkdirSync(output);
		const existing = join(output, "after-after-diff.png");
		writeFileSync(existing, "other agent output");
		const result = await run(reference, before, after, output);
		expect(result.status).not.toBe(0);
		expect(readFileSync(existing, "utf8")).toBe("other agent output");
		expect(await Bun.file(join(output, "before-before-diff.png")).exists()).toBe(false);
	});

	test("rejects a duplicated baseline and wrong reference size before writing", async () => {
		const repeated = await run(reference, before, before);
		expect(repeated.status).not.toBe(0);
		expect(repeated.err).toContain("different input paths");
		const output = join(scratch, "invalid");
		const invalid = await run(before, reference, after, output);
		expect(invalid.status).not.toBe(0);
		expect(invalid.err).toContain("native 1171×615");
		expect(await Bun.file(join(output, "before-reference-diff.png")).exists()).toBe(false);
		const collide = await run(reference, before, after, scratch);
		expect(collide.status).toBe(0);
		const overwrite = await run(reference, before, after, scratch);
		expect(overwrite.status).not.toBe(0);
	});
});
