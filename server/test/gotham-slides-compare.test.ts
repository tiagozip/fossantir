import { expect, test } from "bun:test";
import { link, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const script = join(import.meta.dir, "../../scripts/compare-gotham-slides-frame.ts");

const available = async () => {
	try {
		await import("pixelmatch");
		const png = await import("pngjs");
		return png.PNG;
	} catch {
		return undefined;
	}
};

const PNG = await available();

test("Slides comparator prints usage without image libraries", () => {
	const result = Bun.spawnSync([process.execPath, script]);
	expect(result.exitCode).not.toBe(0);
	expect(result.stderr.toString()).toContain("usage: bun scripts/compare-gotham-slides-frame.ts");
});

test.skipIf(!PNG)("Slides comparator reports the changed native region and validates dimensions", async () => {
	if (!PNG) throw new Error("install optional pixelmatch and pngjs dependencies");
	const directory = await mkdtemp(join(tmpdir(), "slides-compare-"));
	try {
		const original = new PNG({ width: 1157, height: 636 });
		original.data.fill(255);
		const changed = PNG.sync.read(PNG.sync.write(original));
		for (let x = 0; x < changed.width; x++) {
			const offset = x * 4;
			changed.data[offset] = 0;
			changed.data[offset + 1] = 0;
			changed.data[offset + 2] = 0;
		}
		const reference = join(directory, "reference.png");
		const current = join(directory, "current.png");
		await Bun.write(reference, PNG.sync.write(original));
		await Bun.write(current, PNG.sync.write(changed));
		const run = (mode = "gcloud14") => Bun.spawnSync([process.execPath, script, `--reference=${reference}`, `--current=${current}`, `--mode=${mode}`]);
		const compared = run();
		expect(compared.exitCode).toBe(0);
		const lines = compared.stdout.toString().trim().split("\n");
		expect(lines).toContain("topSeparator\t1157\t100.0000%");
		expect(lines).toHaveLength(11);
		for (const name of ["outlineSeam", "formSeam", "toolbarLowerSeam", "previewPaperEdge", "outlineScrollbar"]) {
			expect(lines).toContain(`${name}\t0\t0.0000%`);
		}
		expect(lines.find((line) => line.startsWith("preview\t"))).toBe("preview\t0\t0.0000%");
		expect(lines.find((line) => line.startsWith("whole\t"))).toBe("whole\t1157\t0.1572%");
		const prefix = join(directory, "diffs", "slides");
		const withDiff = Bun.spawnSync([process.execPath, script, `--reference=${reference}`, `--current=${current}`, `--output-prefix=${prefix}`]);
		expect(withDiff.exitCode).toBe(0);
		const topDiff = PNG.sync.read(await readFile(`${prefix}-topSeparator.png`));
		expect(topDiff.width).toBe(1157);
		expect(topDiff.height).toBe(1);
		for (const [name, width, height] of [["outlineSeam", 8, 635], ["formSeam", 27, 635], ["toolbarLowerSeam", 637, 8], ["previewPaperEdge", 5, 352], ["outlineScrollbar", 14, 500]] as const) {
			const diff = PNG.sync.read(await readFile(`${prefix}-${name}.png`));
			expect([diff.width, diff.height]).toEqual([width, height]);
		}
		const seamMarkers = PNG.sync.read(PNG.sync.write(original));
		for (const [x, y] of [[174, 1], [497, 1], [520, 38], [531, 55], [159, 60]]) {
			const offset = (y * seamMarkers.width + x) * 4;
			seamMarkers.data[offset] = 0;
			seamMarkers.data[offset + 1] = 0;
			seamMarkers.data[offset + 2] = 0;
		}
		const markersPath = join(directory, "markers.png");
		await Bun.write(markersPath, PNG.sync.write(seamMarkers));
		const marked = Bun.spawnSync([process.execPath, script, `--reference=${reference}`, `--current=${markersPath}`]);
		expect(marked.exitCode).toBe(0);
		const markedLines = marked.stdout.toString().trim().split("\n");
		for (const [name, count] of [["outlineSeam", 1], ["formSeam", 2], ["toolbarLowerSeam", 1], ["previewPaperEdge", 1], ["outlineScrollbar", 1]] as const) {
			expect(markedLines.find((line) => line.startsWith(`${name}\t`))?.split("\t")[1]).toBe(String(count));
		}
		const previousDiffBytes = await readFile(`${prefix}-whole.png`);
		const repeated = Bun.spawnSync([process.execPath, script, `--reference=${reference}`, `--current=${current}`, `--output-prefix=${prefix}`]);
		expect(repeated.exitCode).not.toBe(0);
		expect(repeated.stderr.toString()).toContain("output already exists");
		expect(await readFile(`${prefix}-whole.png`)).toEqual(previousDiffBytes);
		const collisionInput = join(directory, "unsafe-whole.png");
		const originalBytes = PNG.sync.write(original);
		await Bun.write(collisionInput, originalBytes);
		const collision = Bun.spawnSync([process.execPath, script, `--reference=${collisionInput}`, `--current=${current}`, `--output-prefix=${join(directory, "unsafe")}`]);
		expect(collision.exitCode).not.toBe(0);
		expect(collision.stderr.toString()).toContain("output would overwrite input");
		expect(await readFile(collisionInput)).toEqual(originalBytes);
		const hardlinkOutput = join(directory, "linked-whole.png");
		await link(collisionInput, hardlinkOutput);
		const hardlinked = Bun.spawnSync([process.execPath, script, `--reference=${collisionInput}`, `--current=${current}`, `--output-prefix=${join(directory, "linked")}`]);
		expect(hardlinked.exitCode).not.toBe(0);
		expect(hardlinked.stderr.toString()).toContain("output would overwrite input");
		expect(await readFile(collisionInput)).toEqual(originalBytes);
		const invalid = run("operation2022");
		expect(invalid.exitCode).not.toBe(0);
		expect(invalid.stderr.toString()).toContain("expected operation2022 image 1432x726");
		const operation = new PNG({ width: 1432, height: 726 });
		operation.data.fill(255);
		const operationReference = join(directory, "operation.png");
		await Bun.write(operationReference, PNG.sync.write(operation));
		const operationResult = Bun.spawnSync([process.execPath, script, `--reference=${operationReference}`, `--current=${operationReference}`, "--mode=operation2022"]);
		expect(operationResult.exitCode).toBe(0);
		const operationLines = operationResult.stdout.toString().trim().split("\n");
		expect(operationLines).toHaveLength(5);
		expect(operationLines.every((line) => line.endsWith("\t0\t0.0000%"))).toBe(true);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
