import { expect, test } from "bun:test";
import { compareInboxStateChrome, compareInboxStates } from "./inbox-states-diff";

const blank = (fill = 255) => ({ width: 1163, height: 615, data: Buffer.alloc(1163 * 615 * 4, fill) });

const paintRect = (image: { width: number; data: Buffer }, x: number, y: number, width: number, height: number, rgb: [number, number, number]) => {
	for (let row = y; row < y + height; row++) {
		for (let col = x; col < x + width; col++) {
			const offset = (row * image.width + col) * 4;
			image.data[offset] = rgb[0];
			image.data[offset + 1] = rgb[1];
			image.data[offset + 2] = rgb[2];
			image.data[offset + 3] = 255;
		}
	}
};

test("measures fixed Inbox state crops without counting neighboring pixels", async () => {
	const reference = blank();
	const candidate = blank();
	for (const [x, y] of [[189, 65], [190, 65], [191, 68], [501, 133], [500, 134], [199, 161], [207, 169], [208, 169]]) {
		const offset = (y * candidate.width + x) * 4;
		candidate.data.fill(0, offset, offset + 3);
	}
	const rows = await compareInboxStates(reference, candidate);
	expect(rows.map(({ name, total, mismatched }) => [name, total, mismatched])).toEqual([
		["active-sidebar-view", 5700, 1],
		["selected-message-row", 20526, 2],
		["unread-message-row", 20526, 4],
		["unread-marker", 81, 2],
		["whole-inbox", 715245, 8],
	]);
	expect(rows.find(({ name }) => name === "unread-marker")?.percent).toBeCloseTo(2.4691, 4);
});

test("rejects viewport and truncated RGBA inputs", async () => {
	const reference = blank();
	await expect(compareInboxStates({ ...reference, height: 647 }, reference)).rejects.toThrow("1163x615");
	await expect(compareInboxStates(reference, { ...reference, data: Buffer.alloc(4) })).rejects.toThrow("RGBA");
	await expect(compareInboxStateChrome({ ...reference, height: 647 }, reference)).rejects.toThrow("1163x615");
});

test("isolates shared state-band chrome from foreground glyph noise and checks the marker core", async () => {
	const reference = blank(37);
	const candidate = blank(37);
	paintRect(reference, 0, 38, 190, 28, [67, 75, 86]);
	paintRect(candidate, 0, 38, 190, 28, [67, 75, 86]);
	paintRect(reference, 191, 68, 311, 66, [26, 66, 125]);
	paintRect(candidate, 191, 68, 311, 66, [26, 66, 125]);
	paintRect(reference, 200, 162, 6, 6, [99, 145, 255]);
	paintRect(candidate, 200, 162, 6, 6, [99, 145, 255]);
	paintRect(reference, 20, 48, 40, 8, [230, 240, 255]);
	paintRect(candidate, 20, 48, 65, 8, [230, 240, 255]);
	paintRect(reference, 220, 80, 16, 16, [210, 180, 150]);
	paintRect(candidate, 220, 80, 90, 12, [216, 244, 255]);
	paintRect(reference, 220, 150, 120, 12, [246, 247, 249]);
	paintRect(candidate, 220, 150, 70, 12, [246, 247, 249]);
	const chrome = await compareInboxStateChrome(reference, candidate);
	expect(chrome.every((row) => row.mismatched === 0 && row.percent === 0 && row.total > 0)).toBe(true);
	paintRect(candidate, 191, 68, 311, 66, [180, 100, 70]);
	paintRect(candidate, 220, 80, 90, 12, [216, 244, 255]);
	paintRect(candidate, 202, 164, 1, 1, [37, 42, 49]);
	const broken = await compareInboxStateChrome(reference, candidate);
	const byName = Object.fromEntries(broken.map((row) => [row.name, row]));
	expect(byName["selected-message-row"]?.mismatched).toBeGreaterThan(0);
	expect(byName["unread-marker-core"]).toEqual({ name: "unread-marker-core", total: 16, mismatched: 1, percent: 6.25 });
});

test("reports null instead of zero when a state band has no un-inked chrome pixels", async () => {
	const reference = blank(40);
	const candidate = blank(40);
	paintRect(reference, 0, 36, 185, 30, [220, 220, 220]);
	paintRect(candidate, 0, 36, 185, 30, [220, 220, 220]);
	paintRect(reference, 185, 36, 5, 30, [220, 220, 220]);
	paintRect(candidate, 185, 36, 5, 30, [220, 220, 220]);
	paintRect(reference, 187, 44, 1, 1, [10, 10, 10]);
	const chrome = await compareInboxStateChrome(reference, candidate);
	const sidebar = chrome.find((row) => row.name === "active-sidebar-view");
	expect(sidebar).toEqual({ name: "active-sidebar-view", total: 0, mismatched: 0, percent: null });
});
