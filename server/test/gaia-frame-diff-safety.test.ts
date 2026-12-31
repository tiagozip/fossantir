import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeFrameDiffs } from "../../scripts/apps/compare-gaia-frame";

test("Gaia diff output rejects collisions before writing", async () => {
	const root = await mkdtemp(join(tmpdir(), "gaia-frame-diffs-"));
	const existing = join(root, "second.png");
	await writeFile(existing, "keep");
	try {
		await expect(writeFrameDiffs(root, [
			{ path: join(root, "first.png"), bytes: new Uint8Array([1]) },
			{ path: existing, bytes: new Uint8Array([2]) },
		])).rejects.toThrow("Refusing to overwrite");
		expect(await Bun.file(join(root, "first.png")).exists()).toBe(false);
		expect(await readFile(existing, "utf8")).toBe("keep");
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test("Gaia diff output rolls back files from a failed run", async () => {
	const root = await mkdtemp(join(tmpdir(), "gaia-frame-diffs-"));
	const outside = join(root, "missing", "second.png");
	try {
		await expect(writeFrameDiffs(root, [
			{ path: join(root, "first.png"), bytes: new Uint8Array([1]) },
			{ path: outside, bytes: new Uint8Array([2]) },
		])).rejects.toThrow();
		expect(await Bun.file(join(root, "first.png")).exists()).toBe(false);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
