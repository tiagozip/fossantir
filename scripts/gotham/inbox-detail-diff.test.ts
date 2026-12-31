import { expect, test } from "bun:test";
import { compareInboxDetail } from "./inbox-detail-diff";

const blank = () => ({ width: 1163, height: 615, data: Buffer.alloc(1163 * 615 * 4, 255) });

test("counts detail differences only inside their registered native crops", async () => {
	const reference = blank();
	const candidate = blank();
	for (const [x, y] of [[207, 75], [349, 123], [350, 123], [191, 132], [0, 0], [4, 40], [437, 62], [510, 119], [510, 120], [554, 120], [511, 172], [940, 363], [941, 363], [940, 364]]) {
		const offset = (y * candidate.width + x) * 4;
		candidate.data.fill(0, offset, offset + 3);
	}
	expect(await compareInboxDetail(reference, candidate)).toEqual([
		{ name: "badge-and-sender", total: 2574, mismatched: 1 },
		{ name: "subject-and-date", total: 4147, mismatched: 1 },
		{ name: "selected-row", total: 19968, mismatched: 3 },
		{ name: "message-rows", total: 43680, mismatched: 4 },
		{ name: "preset-label", total: 2688, mismatched: 1 },
		{ name: "group-by-glyph", total: 460, mismatched: 1 },
		{ name: "from-label", total: 1496, mismatched: 2 },
		{ name: "feed-label", total: 1408, mismatched: 1 },
		{ name: "watch-card-area", total: 82560, mismatched: 2 },
		{ name: "history-filter", total: 5520, mismatched: 0 },
		{ name: "detail-body", total: 380820, mismatched: 7 },
		{ name: "full-inbox", total: 715245, mismatched: 14 },
	]);
});

test("registers History filter edges without counting neighboring pixels", async () => {
	const reference = blank();
	const candidate = blank();
	for (const [x, y] of [[511, 251], [740, 274], [510, 251], [741, 251], [511, 250], [511, 275]]) {
		const offset = (y * candidate.width + x) * 4;
		candidate.data.fill(0, offset, offset + 3);
	}
	const results = await compareInboxDetail(reference, candidate);
	expect(results.find(({ name }) => name === "history-filter")).toEqual({ name: "history-filter", total: 5520, mismatched: 2 });
	expect(results.find(({ name }) => name === "detail-body")?.mismatched).toBe(6);
});

test("rejects scaled and incomplete inputs", async () => {
	const reference = blank();
	await expect(compareInboxDetail(reference, { ...reference, height: 647 })).rejects.toThrow("1163x615");
	await expect(compareInboxDetail(reference, { ...reference, data: Buffer.alloc(4) })).rejects.toThrow("RGBA");
});
