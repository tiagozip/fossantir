import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";

test("share comparator registers the footer and ignores the extra capture column", async () => {
	const dir = await mkdtemp(join(tmpdir(), "chat-share-diff-"));
	try {
		const reference = new PNG({ width: 549, height: 394 });
		const render = new PNG({ width: 550, height: 394 });
		reference.data.fill(255);
		render.data.fill(255);
		for (let y = 0; y < 394; y++) render.data.fill(0, 4 * (550 * y + 549), 4 * (550 * y + 549) + 3);
		for (const [x, y] of [[100, 42], [523, 19], [200, 139], [400, 220], [489, 350]]) {
			const offset = 4 * (550 * y + x);
			render.data.fill(0, offset, offset + 3);
		}
		const a = join(dir, "ref.png");
		const b = join(dir, "render.png");
		await Promise.all([Bun.write(a, PNG.sync.write(reference)), Bun.write(b, PNG.sync.write(render))]);
		const run = (first: string, second: string, ...flags: string[]) => Bun.spawn(["bun", join(import.meta.dir, "chat-share-diff.ts"), first, second, ...flags], { stdout: "pipe", stderr: "pipe" });
		const diff = run(a, b);
		expect(await diff.exited).toBe(0);
		const regions = await new Response(diff.stdout).json() as { name: string; changed: number; percent: number }[];
		expect(regions.map(({ name, changed }) => [name, changed])).toEqual([["dialog", 5], ["header", 1], ["field", 0], ["card", 1], ["titleBar", 2], ["titleInk", 1], ["titleBarFlat", 0], ["closeGlyph", 1], ["messageField", 1], ["attachmentCard", 1], ["attachmentPreview", 1], ["footer", 1], ["side", 0]]);
		expect(regions.find(({ name }) => name === "footer")?.percent).toBeCloseTo(100 / (549 * 55), 10);
		const frame = new PNG({ width: 1662, height: 1080 });
		for (let i = 3; i < frame.data.length; i += 4) frame.data[i] = 255;
		PNG.bitblt(reference, frame, 0, 0, 549, 394, 557, 408);
		const native = join(dir, "native.png");
		await Bun.write(native, PNG.sync.write(frame));
		const registered = run(native, b);
		expect(await registered.exited).toBe(0);
		expect(await new Response(registered.stdout).json()).toEqual(regions);
		const label = new PNG({ width: 320, height: 80 });
		label.data.fill(255);
		PNG.bitblt(label, frame, 0, 0, 320, 80, 808, 629);
		await Bun.write(native, PNG.sync.write(frame));
		const labelPath = join(dir, "label.png");
		await Bun.write(labelPath, PNG.sync.write(label));
		const drop = run(native, labelPath, "--drop");
		expect(await drop.exited).toBe(0);
		const dropRegions = await new Response(drop.stdout).json() as typeof regions;
		expect(dropRegions.map(({ name, changed }) => [name, changed])).toEqual([["dropLabel", 0], ["dropLeading", 0], ["dropIcon", 0], ["dropGap", 0], ["dropLettering", 0], ["dropTrailing", 0]]);
		const viewport = new PNG({ width: 1662, height: 952 });
		PNG.bitblt(label, viewport, 0, 0, 320, 80, 808, 501);
		const viewportPath = join(dir, "viewport.png");
		await Bun.write(viewportPath, PNG.sync.write(viewport));
		const registeredDrop = run(native, viewportPath, "--drop");
		expect(await registeredDrop.exited).toBe(0);
		expect(await new Response(registeredDrop.stdout).json()).toEqual(dropRegions);
		const marked = 4 * (320 * 40 + 160);
		label.data.fill(0, marked, marked + 3);
		await Bun.write(labelPath, PNG.sync.write(label));
		const changedDrop = run(native, labelPath, "--drop");
		expect(await changedDrop.exited).toBe(0);
		const changedRegions = await new Response(changedDrop.stdout).json() as typeof regions;
		expect(changedRegions.filter(({ changed }) => changed).map(({ name, percent }) => [name, percent])).toEqual([["dropLabel", 100 / (320 * 80)], ["dropLettering", 100 / (200 * 80)]]);
		const wrongSize = run(native, b, "--drop");
		expect(await wrongSize.exited).not.toBe(0);
		expect(await new Response(wrongSize.stderr).text()).toContain("expected a 320x80 local crop");
		const invalid = run(b, a);
		expect(await invalid.exited).not.toBe(0);
		expect(await new Response(invalid.stderr).text()).toContain("expected a 549x394 native reference crop");
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test("chrome-only share comparison masks unlike ink and keeps the surface paint", async () => {
	const { chromeOnly } = await import("./chat-share-diff");
	const surface = (fill: number) => {
		const png = new PNG({ width: 60, height: 20 });
		for (let i = 0; i < png.data.length; i += 4) {
			png.data[i] = fill;
			png.data[i + 1] = fill;
			png.data[i + 2] = fill + 6;
			png.data[i + 3] = 255;
		}
		return png;
	};
	const paint = (png: PNG, x: number, y: number, value: number) => {
		const offset = (png.width * y + x) << 2;
		png.data[offset] = value;
		png.data[offset + 1] = value;
		png.data[offset + 2] = value;
	};
	const reference = surface(30);
	const candidate = surface(30);
	paint(reference, 10, 10, 250);
	paint(candidate, 30, 10, 250);
	const masked = chromeOnly(reference, candidate, 0, 0, 60, 20);
	expect(masked.kept).toBe(60 * 20 - 2 * 25);
	expect(Buffer.compare(masked.ref.data, masked.cand.data)).toBe(0);
	const shifted = surface(60);
	const flat = chromeOnly(reference, shifted, 0, 0, 60, 20);
	expect(flat.kept).toBe(60 * 20 - 25);
	expect(Buffer.compare(flat.ref.data, flat.cand.data)).not.toBe(0);
});
