import { expect, test } from "bun:test";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertOutputSafe, compareDetailPngs, detailFontFaces, loadDetailTools, writeDetailOutputs } from "../gotham/chat-detail-diff";
import { assertNativeReferenceSize, assertRegionInside, chatDetailRegions } from "../gotham/chat-detail-regions";

test("chat detail fixture declares each production font weight", async () => {
	expect(detailFontFaces.map(([weight]) => weight)).toEqual([400, 600, 700]);
	for (const [, hash] of detailFontFaces) expect(await Bun.file(join(import.meta.dir, `../../bundles/frontend/${hash}.woff2`)).exists()).toBe(true);
});

test("chat detail regions stay inside the native reference dimensions", () => {
	for (const region of chatDetailRegions) expect(() => assertRegionInside(region, { width: 1094, height: 667 })).not.toThrow();
	expect(chatDetailRegions.map((region) => region.name)).toContain("files-header");
	expect(chatDetailRegions.map((region) => region.name)).toContain("files-subtitle");
});

class FakePng {
	width: number;
	height: number;
	data: Buffer;
	constructor({ width, height }: { width: number; height: number }) {
		this.width = width;
		this.height = height;
		this.data = Buffer.alloc(width * height * 4, 255);
	}
	static bitblt(source: FakePng, target: FakePng, sx: number, sy: number, width: number, height: number, tx: number, ty: number) {
		for (let y = 0; y < height; y++) source.data.copy(target.data, ((ty + y) * target.width + tx) * 4, ((sy + y) * source.width + sx) * 4, ((sy + y) * source.width + sx + width) * 4);
	}
	static sync = { read: () => new FakePng({ width: 1, height: 1 }), write: (image: FakePng) => image.data };
}

const fakeTools = {
	PNG: FakePng,
	pixelmatch: (a: Buffer, b: Buffer, diff: Buffer) => {
		let count = 0;
		for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) {
			count += 1;
			diff[i] = 255;
		}
		return count;
	},
};

test("chat detail comparison reports identical and changed pixels", () => {
	const reference = new FakePng({ width: 12, height: 10 });
	const candidate = new FakePng({ width: 12, height: 10 });
	const region = { name: "synthetic", x: 2, y: 2, width: 4, height: 3 };
	const identical = compareDetailPngs(reference, candidate, region, 0.1, fakeTools);
	expect(identical).toMatchObject({ mismatches: 0, total: 12, percent: 0 });
	candidate.data[(3 * candidate.width + 3) * 4] = 0;
	const changed = compareDetailPngs(reference, candidate, region, 0.1, fakeTools);
	expect(changed.mismatches).toBe(1);
	expect(changed.percent).toBeCloseTo(100 / 12, 6);
});

test("chat detail comparison uses real optional image tools when installed", () => {
	let tools: ReturnType<typeof loadDetailTools>;
	try {
		tools = loadDetailTools();
	} catch (error) {
		if (!(error instanceof Error) || !error.message.includes("Install optional Chat detail comparison packages")) throw error;
		return;
	}
	const reference = new tools.PNG({ width: 4, height: 3 });
	const candidate = new tools.PNG({ width: 4, height: 3 });
	reference.data.fill(255);
	candidate.data.fill(255);
	const region = { name: "actual", x: 0, y: 0, width: 4, height: 3 };
	expect(compareDetailPngs(reference, candidate, region, 0.1, tools).mismatches).toBe(0);
	candidate.data[0] = 0;
	expect(compareDetailPngs(reference, candidate, region, 0.1, tools).mismatches).toBe(1);
});

test("chat detail output checks preserve sources and existing artifacts", () => {
	const root = mkdtempSync(join(tmpdir(), "chat-detail-output-"));
	try {
		const reference = join(root, "reference.png");
		const out = join(root, "out");
		const region = { name: "synthetic", x: 0, y: 0, width: 1, height: 1 };
		writeFileSync(reference, "source");
		expect(() => assertOutputSafe(reference, out, [region])).not.toThrow();
		expect(() => assertOutputSafe(reference, root, [region])).toThrow("must not contain reference");
		mkdirSync(out);
		const target = join(out, "synthetic-diff.png");
		writeFileSync(target, "existing diff");
		expect(() => assertOutputSafe(reference, out, [region])).toThrow("existing output");
		expect(readFileSync(target, "utf8")).toBe("existing diff");
		rmSync(target);
		symlinkSync(reference, target);
		expect(() => assertOutputSafe(reference, out, [region])).toThrow("reference image");
		rmSync(target);
		symlinkSync(join(root, "missing"), target);
		expect(() => assertOutputSafe(reference, out, [region])).toThrow("existing output");
		rmSync(target);
		linkSync(reference, target);
		expect(() => assertOutputSafe(reference, out, [region])).toThrow("reference image");
		expect(readFileSync(reference, "utf8")).toBe("source");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("chat detail output batch rolls back only fresh partials", () => {
	const root = mkdtempSync(join(tmpdir(), "chat-detail-batch-"));
	try {
		const first = join(root, "first.png");
		const second = join(root, "second.png");
		const third = join(root, "third.png");
		writeFileSync(third, "competitor");
		const replacement = join(root, "replacement.png");
		writeFileSync(replacement, "replaced");
		let swapped = false;
		expect(() =>
			writeDetailOutputs([
				{ path: first, data: "fresh" },
				{ get path() { if (!swapped) { renameSync(replacement, first); swapped = true; } return second; }, data: "second" },
				{ path: third, data: "ours" },
			]),
		).toThrow();
		expect(readFileSync(first, "utf8")).toBe("replaced");
		expect(() => readFileSync(second)).toThrow();
		expect(readFileSync(third, "utf8")).toBe("competitor");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("chat detail comparator explains missing optional packages", async () => {
	const root = mkdtempSync(join(tmpdir(), "chat-detail-optional-"));
	try {
		writeFileSync(join(root, "chat-detail-regions.ts"), "export const assertNativeReferenceSize = () => {}; export const assertRegionInside = () => {}; export const chatDetailRegions = []; export type DetailRegion = {name: string; x: number; y: number; width: number; height: number}");
		const module = Bun.file(join(import.meta.dir, "../gotham/chat-detail-diff.ts"));
		const source = await module.text();
		writeFileSync(join(root, "chat-detail-diff.ts"), source);
		const fromOutside = await import(`${root}/chat-detail-diff.ts`);
		expect(() => fromOutside.loadDetailTools()).toThrow("bun add --no-save pixelmatch pngjs");
		expect(typeof loadDetailTools).toBe("function");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("chat detail cli rejects a non-native reference before creating output", () => {
	expect(() => assertNativeReferenceSize({ width: 1094, height: 667 })).not.toThrow();
	expect(() => assertNativeReferenceSize({ width: 1095, height: 667 })).toThrow("Expected a 1094×667 native Chat reference, got 1095×667");
	let tools: ReturnType<typeof loadDetailTools>;
	try {
		tools = loadDetailTools();
	} catch {
		return;
	}
	const root = mkdtempSync(join(tmpdir(), "chat-detail-viewport-"));
	try {
		const reference = join(root, "large.png");
		const output = join(root, "output");
		writeFileSync(reference, tools.PNG.sync.write(new tools.PNG({ width: 1095, height: 667 })));
		const result = Bun.spawnSync([process.execPath, join(import.meta.dir, "../gotham/chat-detail-diff.ts"), "--reference", reference, "--out", output, "--region", "files-header"], { timeout: 15000 });
		expect(result.exitCode).not.toBe(0);
		expect(result.stderr.toString()).toContain("Expected a 1094×667 native Chat reference, got 1095×667");
		expect(existsSync(output)).toBe(false);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("chat detail regions reject out of bounds crops", () => {
	expect(() => assertRegionInside({ name: "bad", x: 8, y: 8, width: 5, height: 5 }, { width: 10, height: 10 })).toThrow("extends beyond");
});
