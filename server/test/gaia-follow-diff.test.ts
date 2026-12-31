import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareFollowerCues } from "../../scripts/apps/compare-gaia-follow";

const pngPackage = "pngjs";
const matchPackage = "pixelmatch";
const deps = await Promise.all([import(pngPackage), import(matchPackage)]).catch(() => undefined);

test.skipIf(!deps)("follower cue comparator preserves each registration and rejects resized inputs", async () => {
	if (!deps) throw new Error("missing comparison dependencies");
	const [{ PNG }] = deps;
	const dir = await mkdtemp(join(tmpdir(), "gaia-follow-diff-"));
	const paths = [join(dir, "reference.png"), join(dir, "before.png"), join(dir, "after.png")] as const;
	try {
		const frame = () => {
			const image = new PNG({ width: 854, height: 480 });
			for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255;
			return image;
		};
		const reference = frame();
		const before = frame();
		const after = frame();
		const paint = (image: typeof reference, x: number, y: number, width: number, height: number) => {
			for (let row = y; row < y + height; row++) image.data.fill(255, (row * 854 + x) * 4, (row * 854 + x + width) * 4);
		};
		paint(reference, 1, 70, 2, 360);
		paint(after, 0, 70, 2, 360);
		paint(reference, 355, 30, 146, 19);
		paint(after, 295, 0, 146, 19);
		paint(after, 355, 32, 146, 3);
		await Promise.all(paths.map((path, index) => Bun.write(path, PNG.sync.write([reference, before, after][index]))));
		expect(await compareFollowerCues(paths)).toEqual([
			{ surface: "leftFill", before: 100, after: 0 },
			{ surface: "bannerFill", before: 100, after: 0 },
			{ surface: "bannerDiagnostic", before: 100, after: 0 },
		]);
		await Bun.write(paths[2], PNG.sync.write(new PNG({ width: 853, height: 480 })));
		await expect(compareFollowerCues(paths)).rejects.toThrow("expected an 854 × 480 PNG");
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
