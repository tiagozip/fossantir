import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { frameOutputs } from "../../scripts/slides-frame-output";

test("Slides frame output rollback removes only files still owned by this run", () => {
	const directory = mkdtempSync(join(tmpdir(), "slides-output-"));
	try {
		const outputs = frameOutputs();
		const owned = join(directory, "owned.png");
		const replaced = join(directory, "replaced.png");
		const moved = join(directory, "moved.png");
		outputs.write(owned, Buffer.from("owned"));
		outputs.write(replaced, Buffer.from("original"));
		renameSync(replaced, moved);
		writeFileSync(replaced, "another writer");
		outputs.rollback();
		expect(existsSync(owned)).toBe(false);
		expect(readFileSync(replaced, "utf8")).toBe("another writer");
		expect(readFileSync(moved, "utf8")).toBe("original");
		outputs.rollback();
		expect(readFileSync(replaced, "utf8")).toBe("another writer");
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

test("Slides frame output writer refuses existing files and dangling symlinks", () => {
	const directory = mkdtempSync(join(tmpdir(), "slides-output-"));
	try {
		const outputs = frameOutputs();
		const existing = join(directory, "existing.png");
		const dangling = join(directory, "dangling.png");
		const missing = join(directory, "missing.png");
		writeFileSync(existing, "previous result");
		symlinkSync(missing, dangling);
		expect(() => outputs.write(existing, Buffer.from("replacement"))).toThrow();
		expect(() => outputs.write(dangling, Buffer.from("replacement"))).toThrow();
		outputs.rollback();
		expect(readFileSync(existing, "utf8")).toBe("previous result");
		expect(existsSync(missing)).toBe(false);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});
