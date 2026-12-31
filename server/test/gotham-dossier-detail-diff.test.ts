import { expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const comparator = new URL("../../scripts/dossier-detail-diff.mjs", import.meta.url).pathname;
const run = (args: string[]) => Bun.spawnSync([process.execPath, comparator, ...args]);
const optionalImages = await Promise.all([import("pngjs"), import("pixelmatch")]).catch(() => undefined);

test("detail comparator rejects crops outside the reference viewport", () => {
	const result = run(["reference.png", "before.png", "after.png", "out", "1048", "0", "0", "0"]);
	expect(result.exitCode).not.toBe(0);
	expect(result.stderr.toString()).toContain("Mention crop must fit");
});

test.skipIf(!optionalImages)("detail comparator measures registered mention crops without moving the heading crop", async () => {
	const [{ PNG }] = optionalImages!;
	const work = await mkdtemp(join(tmpdir(), "dossier-detail-diff-"));
	try {
		const images = [new PNG({ width: 1165, height: 701 }), new PNG({ width: 1165, height: 701 }), new PNG({ width: 1165, height: 701 })];
		for (const image of images) image.data.fill(255);
		for (const [image, x, y] of [[images[0], 582, 141], [images[1], 340, 96], [images[2], 339, 95]] as const) {
			image.data.fill(0, (y * image.width + x) * 4, (y * image.width + x) * 4 + 3);
		}
		images[1].data.fill(0, (100 * 1165 + 335) * 4, (100 * 1165 + 335) * 4 + 3);
		images[1].data.fill(0, (40 * 1165 + 620) * 4, (40 * 1165 + 620) * 4 + 3);
		images[2].data.fill(0, (63 * 1165 + 1164) * 4, (63 * 1165 + 1164) * 4 + 3);
		const names = ["reference.png", "before.png", "after.png"].map((name) => join(work, name));
		await Promise.all(names.map((name, i) => Bun.write(name, PNG.sync.write(images[i]))));
		const out = join(work, "diffs");
		const result = run([...names, out, "339", "95", "339", "95"]);
		expect(result.exitCode).toBe(0);
		expect(result.stdout.toString()).toContain("object-mention: 0.0770% -> 0.0000%");
		expect(result.stdout.toString()).toContain("section-heading: 0.0193% -> 0.0000%");
		expect(result.stdout.toString()).toContain("formatting-controls: 0.0000% -> 0.0000%");
		expect(result.stdout.toString()).toContain("toolbar-through-insert: 0.0042% -> 0.0000%");
		expect(result.stdout.toString()).toContain("formatting-toolbar: 0.0023% -> 0.0023%");
		const diff = PNG.sync.read(Buffer.from(await Bun.file(join(out, "object-mention-before.png")).arrayBuffer()));
		expect([diff.width, diff.height]).toEqual([118, 22]);
		const side = PNG.sync.read(Buffer.from(await Bun.file(join(out, "object-mention-before-side.png")).arrayBuffer()));
		expect([side.width, side.height]).toEqual([236, 22]);
		expect([...side.data.subarray(0, 4)]).toEqual([0, 0, 0, 255]);
		expect([...side.data.subarray(118 * 4, 119 * 4)]).toEqual([255, 255, 255, 255]);
		const overlay = PNG.sync.read(Buffer.from(await Bun.file(join(out, "object-mention-before-overlay.png")).arrayBuffer()));
		expect([overlay.width, overlay.height]).toEqual([118, 22]);
		expect([...overlay.data.subarray(0, 4)]).toEqual([128, 128, 128, 255]);
		const insertDiff = PNG.sync.read(Buffer.from(await Bun.file(join(out, "toolbar-through-insert-before.png")).arrayBuffer()));
		expect([insertDiff.width, insertDiff.height]).toEqual([650, 37]);
		const toolbarDiff = PNG.sync.read(Buffer.from(await Bun.file(join(out, "formatting-toolbar-after.png")).arrayBuffer()));
		expect([toolbarDiff.width, toolbarDiff.height]).toEqual([1165, 37]);
		const sourceBytes = await Bun.file(names[0]).arrayBuffer();
		const overwriteSource = run([...names, work]);
		expect(overwriteSource.exitCode).not.toBe(0);
		expect(overwriteSource.stderr.toString()).toContain("must not contain a source image");
		expect(Buffer.from(await Bun.file(names[0]).arrayBuffer())).toEqual(Buffer.from(sourceBytes));
		const withoutMention = join(work, "without-mention");
		const skipped = run([...names, withoutMention, "--no-mention"]);
		expect(skipped.exitCode).toBe(0);
		expect(skipped.stdout.toString()).toContain("object-mention: N/A (not compared)");
		expect(skipped.stdout.toString()).toContain("formatting-toolbar: 0.0023% -> 0.0023%");
		expect((await readdir(withoutMention)).some((name) => name.startsWith("object-mention"))).toBe(false);
		const repeated = run([...names, out]);
		expect(repeated.exitCode).not.toBe(0);
		expect(repeated.stderr.toString()).toContain("EEXIST");
	} finally {
		await rm(work, { recursive: true, force: true });
	}
});
