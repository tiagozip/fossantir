import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareVideoSourceState, regions } from "../../scripts/footage/video-source-state-compare";

const png = await import("pngjs").catch(() => undefined);
const pixel = await import("pixelmatch").catch(() => undefined);
const imageTest = test.skipIf(!png || !pixel);

test("source-state comparator reports usage and optional dependencies", () => {
	const dir = mkdtempSync(join(tmpdir(), "video-source-packages-"));
	try {
		const script = join(dir, "compare.ts");
		writeFileSync(script, readFileSync(join(import.meta.dir, "../../scripts/footage/video-source-state-compare.ts")));
		const blocked = join(dir, "node_modules/pngjs");
		mkdirSync(blocked, { recursive: true });
		writeFileSync(join(blocked, "package.json"), JSON.stringify({ name: "pngjs", main: "index.js" }));
		writeFileSync(join(blocked, "index.js"), 'throw new Error("unavailable optional package")');
		const usage = spawnSync(process.execPath, [script], { encoding: "utf8" });
		expect(usage.status).not.toBe(0);
		expect(usage.stderr).toContain("Usage:");
		const compare = spawnSync(process.execPath, [script, "reference.png", "actual.png"], { encoding: "utf8" });
		expect(compare.status).not.toBe(0);
		expect(compare.stderr).toContain("bun add --no-save pixelmatch pngjs");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

const image = () => {
	if (!png) throw new Error("Optional pngjs package unavailable");
	const card = new png.PNG({ width: 259, height: 42 });
	for (let index = 0; index < card.data.length; index += 4) {
		card.data[index] = 48;
		card.data[index + 1] = 64;
		card.data[index + 2] = 77;
		card.data[index + 3] = 255;
	}
	return card;
};

imageTest("source-state comparator preserves explicit registration and independent strips", () => {
	const reference = image();
	const actual = image();
	for (const [x, y] of [[91, 0], [220, 0], [0, 6], [0, 35], [258, 6], [258, 35], [31, 41], [220, 41], [211, 29], [240, 36], [166, 31], [215, 36]]) {
		const index = (y * actual.width + x) * 4;
		actual.data[index] = 255;
		actual.data[index + 1] = 255;
		actual.data[index + 2] = 255;
	}
	const result = compareVideoSourceState(reference, actual);
	expect(result.map((row) => row.name)).toEqual(regions.map((row) => row.name));
	expect(result.map((row) => row.pixels)).toEqual([12, 2, 2, 2, 2, 3, 3, 2, 2]);
	expect(() => compareVideoSourceState({ ...reference, width: 258 } as typeof reference, actual)).toThrow("259x42");
	const incomplete = image();
	incomplete.data = Buffer.alloc(1);
	expect(() => compareVideoSourceState(incomplete, actual)).toThrow("complete RGBA");
});
