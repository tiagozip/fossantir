import { expect, test } from "bun:test";
import { compareInboxFrame, loadPixelTools } from "./inbox-frame-diff";

const blank = (width = 1163, height = 615) => {
	const data = Buffer.alloc(width * height * 4, 255);
	return { width, height, data };
};

const mark = (png: { width: number; data: Buffer }, x: number, y: number) => {
	const start = (y * png.width + x) * 4;
	png.data.fill(0, start, start + 3);
};

test("reports registered crop and separator differences separately", async () => {
	const reference = blank();
	const candidate = blank();
	mark(candidate, 190, 200);
	mark(candidate, 210, 50);
	mark(candidate, 700, 200);
	const result = await compareInboxFrame(reference, candidate);
	expect(result.regions.map(({ mismatched }) => mismatched)).toEqual([3, 1, 0, 1, 1, 0, 1, 0, 1, 0, 0, 1]);
	expect(result.frameEdges).toEqual({ mismatched: 1, total: 2702, percent: 0.04 });
	expect((await compareInboxFrame(reference, reference)).regions.every(({ mismatched }) => mismatched === 0)).toBe(true);
});

test("includes the complete divider columns in the frame-edge mask", async () => {
	const reference = blank();
	const candidate = blank();
	mark(candidate, 190, 20);
	mark(candidate, 502, 100);
	const result = await compareInboxFrame(reference, candidate);
	expect(result.frameEdges).toEqual({ mismatched: 2, total: 2702, percent: 0.07 });
});

test("detects a faint divider shifting or disappearing below the pixelmatch threshold", async () => {
	const reference = blank();
	const candidate = blank();
	for (const image of [reference, candidate]) {
		for (let i = 0; i < image.data.length; i += 4) image.data.fill(42, i, i + 3);
	}
	const paint = (image: typeof reference, x: number, y: number) => {
		const offset = (y * image.width + x) * 4;
		image.data.fill(60, offset, offset + 3);
	};
	for (let y = 500; y < 615; y++) {
		for (const x of [190, 502]) paint(reference, x, y);
		if (y !== 500) paint(candidate, 190, y);
		paint(candidate, y === 614 ? 503 : 502, y);
	}
	const { frameEdges, lowerDividers } = await compareInboxFrame(reference, candidate);
	expect(frameEdges.mismatched).toBe(0);
	expect(lowerDividers).toEqual([{ x: 190, registered: 114, compared: 115 }, { x: 502, registered: 114, compared: 115 }]);
});

test("counts changed divider pixels even when the white mask resembles antialiasing", async () => {
	const reference = blank();
	for (let y = 0; y < 615; y++) mark(reference, 190, y);
	const candidate = { ...reference, data: Buffer.from(reference.data) };
	const offset = (200 * candidate.width + 190) * 4;
	candidate.data.fill(128, offset, offset + 3);
	const result = await compareInboxFrame(reference, candidate);
	expect(result.frameEdges).toEqual({ mismatched: 1, total: 2702, percent: 0.04 });
});

test("registers sidebar, message and metadata detail regions", async () => {
	const reference = blank();
	const candidate = blank();
	mark(candidate, 20, 40);
	mark(candidate, 210, 100);
	mark(candidate, 700, 100);
	const result = await compareInboxFrame(reference, candidate);
	const mismatches = Object.fromEntries(result.regions.map(({ name, mismatched }) => [name, mismatched]));
	expect(mismatches["preset-sidebar"]).toBe(1);
	expect(mismatches["message-rows"]).toBe(1);
	expect(mismatches["detail-metadata"]).toBe(1);
});

test("reports bounded flat-paint samples without substituting them for whole panes", async () => {
	const reference = blank();
	const candidate = blank();
	mark(candidate, 189, 614);
	mark(candidate, 501, 614);
	mark(candidate, 1162, 614);
	mark(candidate, 190, 614);
	mark(candidate, 502, 614);
	mark(candidate, 1144, 614);
	mark(candidate, 1145, 549);
	const result = await compareInboxFrame(reference, candidate);
	expect(result.paintSamples).toEqual([
		{ name: "lower-feed-background", mismatched: 1, total: 21850, percent: 0 },
		{ name: "lower-list-background", mismatched: 1, total: 35765, percent: 0 },
		{ name: "detail-edge-background", mismatched: 1, total: 1170, percent: 0.09 },
		{ name: "list-header-empty-fill", mismatched: 0, total: 6336, percent: 0 },
		{ name: "list-toolbar-empty-fill", mismatched: 0, total: 3888, percent: 0 },
		{ name: "detail-header-empty-fill", mismatched: 0, total: 14652, percent: 0 },
	]);
	expect(result.regions[0].mismatched).toBe(7);
	expect(result.frameEdges.mismatched).toBe(2);
});

test("registers header and toolbar empty fills inside their bars, clear of the controls", async () => {
	const reference = blank();
	const candidate = blank();
	mark(candidate, 280, 2);
	mark(candidate, 415, 65);
	mark(candidate, 1027, 34);
	mark(candidate, 279, 2);
	mark(candidate, 271, 39);
	mark(candidate, 1028, 2);
	mark(candidate, 584, 35);
	const result = await compareInboxFrame(reference, candidate);
	const fills = Object.fromEntries(result.paintSamples.map(({ name, mismatched }) => [name, mismatched]));
	expect(fills["list-header-empty-fill"]).toBe(1);
	expect(fills["list-toolbar-empty-fill"]).toBe(1);
	expect(fills["detail-header-empty-fill"]).toBe(1);
	expect(result.regions[0].mismatched).toBe(7);
});

test("compares only the shared chrome paint of each pictured surface", async () => {
	const fill = (png: { width: number; data: Buffer }, value: number) => png.data.fill(value);
	const reference = blank();
	const candidate = blank();
	fill(reference, 40);
	fill(candidate, 40);
	mark(reference, 60, 90);
	mark(candidate, 900, 90);
	const result = await compareInboxFrame(reference, candidate);
	const chrome = Object.fromEntries(result.chrome.map(({ name, mismatched }) => [name, mismatched]));
	expect(chrome["preset-sidebar"]).toBe(0);
	expect(chrome["detail-metadata"]).toBe(0);
	expect(result.chrome.every(({ mismatched }) => mismatched === 0)).toBe(true);
	expect(result.chrome.every(({ total }) => total > 0)).toBe(true);
});

test("reports unmeasurable chrome instead of a perfect match when the mask keeps no pixels", async () => {
	const candidate = blank();
	for (let y = 0; y < 38; y++) {
		for (let x = 190; x < 503; x++) {
			if ((x + y) % 2 === 0) mark(candidate, x, y);
		}
	}
	const { chrome } = await compareInboxFrame(blank(), candidate);
	expect(chrome.find(({ name }) => name === "list-header")).toEqual({ name: "list-header", mismatched: 0, total: 0, percent: null });
	expect(chrome.find(({ name }) => name === "detail-body")?.percent).toBe(0);
});

test("rejects unregistered captures instead of resizing them", async () => {
	await expect(compareInboxFrame(blank(), blank(1163, 647))).rejects.toThrow("1163x615");
});

test("rejects incomplete RGBA buffers before loading optional tools", async () => {
	const candidate = blank();
	candidate.data = Buffer.alloc(0);
	await expect(compareInboxFrame(blank(), candidate)).rejects.toThrow("RGBA bytes");
});

test("explains how to install optional tools when they are missing", async () => {
	await expect(loadPixelTools(async () => { throw new Error("module not found"); })).rejects.toThrow("bun add --no-save pixelmatch pngjs");
});
