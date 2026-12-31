import { expect, test } from "bun:test";
import { link, lstat, mkdir, mkdtemp, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const visualTest = test.skipIf(process.env.FOSSANTIR_FRAME_DIFF_TEST !== "1");

visualTest("measures the documented Dossier frame regions", async () => {
	const { PNG } = await import("pngjs");
	const directory = await mkdtemp(join(tmpdir(), "dossier-frame-diff-"));
	try {
		const paths = ["reference.png", "before.png", "after.png"].map((name) => join(directory, name));
		for (const path of paths) {
			const image = new PNG({ width: 1165, height: 701 });
			image.data.fill(255);
			await Bun.write(path, PNG.sync.write(image));
		}
		const before = PNG.sync.read(Buffer.from(await Bun.file(paths[1]).arrayBuffer()));
		const searchOffset = (10 * before.width + 1047) * 4;
		before.data.fill(0, searchOffset, searchOffset + 3);
		await Bun.write(paths[1], PNG.sync.write(before));
		const after = PNG.sync.read(Buffer.from(await Bun.file(paths[2]).arrayBuffer()));
		const offset = (10 * after.width + 10) * 4;
		after.data.fill(0, offset, offset + 3);
		await Bun.write(paths[2], PNG.sync.write(after));
		const child = Bun.spawn(["bun", "scripts/dossier-frame-diff.mjs", ...paths, join(directory, "diff")], { stdout: "pipe", stderr: "pipe" });
		expect(await child.exited).toBe(0);
		const output = await new Response(child.stdout).text();
		expect(output).toContain("editor: 0.0001% → 0.0001%");
		expect(output).toContain("app-bar: 0.0032% → 0.0032%");
		expect(output).toContain("search: 0.0241% → 0.0000%");
		expect(output).toContain("formatting-toolbar: 0.0000% → 0.0000%");
		const outputDir = join(directory, "diff");
		expect((await readdir(outputDir)).length).toBe(42);
		const search = PNG.sync.read(Buffer.from(await Bun.file(join(outputDir, "search-before-side.png")).arrayBuffer()));
		expect([search.width, search.height]).toEqual([308, 27]);
		expect(search.data[(10 * search.width + 154 + 36) * 4]).toBe(0);
		expect(search.data[(10 * search.width + 36) * 4]).toBe(255);
		const side = PNG.sync.read(Buffer.from(await Bun.file(join(outputDir, "app-bar-after-side.png")).arrayBuffer()));
		expect([side.width, side.height]).toEqual([2330, 27]);
		expect(side.data[(10 * side.width + 10) * 4]).toBe(255);
		expect(side.data[(10 * side.width + 1165 + 10) * 4]).toBe(0);
		const overlay = PNG.sync.read(Buffer.from(await Bun.file(join(outputDir, "app-bar-after-overlay.png")).arrayBuffer()));
		expect([...overlay.data.subarray(offset, offset + 4)]).toEqual([128, 128, 128, 255]);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("shows usage without optional image packages", async () => {
	const child = Bun.spawn(["bun", "scripts/dossier-frame-diff.mjs"], { stdout: "pipe", stderr: "pipe" });
	expect(await child.exited).not.toBe(0);
	expect(await new Response(child.stderr).text()).toContain("Usage: bun scripts/dossier-frame-diff.mjs");
});

visualTest("refuses to overwrite a source image", async () => {
	const { PNG } = await import("pngjs");
	const directory = await mkdtemp(join(tmpdir(), "dossier-frame-diff-"));
	try {
		const reference = join(directory, "editor-after-overlay.png");
		const before = join(directory, "before.png");
		const after = join(directory, "after.png");
		for (const path of [reference, before, after]) {
			await Bun.write(path, PNG.sync.write(new PNG({ width: 1165, height: 701 })));
		}
		const child = Bun.spawn(["bun", "scripts/dossier-frame-diff.mjs", reference, before, after, directory], { stdout: "pipe", stderr: "pipe" });
		expect(await child.exited).not.toBe(0);
		expect(await new Response(child.stderr).text()).toContain("must not contain a source image");
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

visualTest("refuses an output directory containing a source image", async () => {
	const { PNG } = await import("pngjs");
	const directory = await mkdtemp(join(tmpdir(), "dossier-frame-diff-"));
	try {
		const sourceDirectory = join(directory, "source");
		await Bun.write(join(sourceDirectory, ".keep"), "");
		const paths = ["reference.png", "before.png", "after.png"].map((name) => join(sourceDirectory, name));
		for (const path of paths) await Bun.write(path, PNG.sync.write(new PNG({ width: 1165, height: 701 })));
		const child = Bun.spawn(["bun", "scripts/dossier-frame-diff.mjs", ...paths, sourceDirectory], { stdout: "pipe", stderr: "pipe" });
		expect(await child.exited).not.toBe(0);
		expect(await new Response(child.stderr).text()).toContain("must not contain a source image");
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

visualTest("refuses output hardlinks to a source image", async () => {
	const { PNG } = await import("pngjs");
	const directory = await mkdtemp(join(tmpdir(), "dossier-frame-diff-"));
	try {
		const paths = ["reference.png", "before.png", "after.png"].map((name) => join(directory, name));
		for (const path of paths) await Bun.write(path, PNG.sync.write(new PNG({ width: 1165, height: 701 })));
		const output = join(directory, "diff");
		await mkdir(output);
		await link(paths[0], join(output, "editor-before-diff.png"));
		const child = Bun.spawn(["bun", "scripts/dossier-frame-diff.mjs", ...paths, output], { stdout: "pipe", stderr: "pipe" });
		expect(await child.exited).not.toBe(0);
		expect(await new Response(child.stderr).text()).toContain("contains an existing generated image");
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

visualTest("refuses dangling output symlinks without creating targets", async () => {
	const { PNG } = await import("pngjs");
	const directory = await mkdtemp(join(tmpdir(), "dossier-frame-diff-"));
	try {
		const paths = ["reference.png", "before.png", "after.png"].map((name) => join(directory, name));
		for (const path of paths) await Bun.write(path, PNG.sync.write(new PNG({ width: 1165, height: 701 })));
		const output = join(directory, "diff");
		const target = join(directory, "must-not-exist.png");
		await mkdir(output);
		await symlink(target, join(output, "editor-before-diff.png"));
		const child = Bun.spawn(["bun", "scripts/dossier-frame-diff.mjs", ...paths, output], { stdout: "pipe", stderr: "pipe" });
		expect(await child.exited).not.toBe(0);
		expect(await new Response(child.stderr).text()).toContain("contains an existing generated image");
		expect(await lstat(target).then(() => true, () => false)).toBe(false);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

visualTest("refuses to overwrite generated comparison images", async () => {
	const { PNG } = await import("pngjs");
	const directory = await mkdtemp(join(tmpdir(), "dossier-frame-diff-"));
	try {
		const paths = ["reference.png", "before.png", "after.png"].map((name) => join(directory, name));
		for (const path of paths) await Bun.write(path, PNG.sync.write(new PNG({ width: 1165, height: 701 })));
		const output = join(directory, "diff");
		await Bun.write(join(output, "editor-after-diff.png"), "do not replace");
		const child = Bun.spawn(["bun", "scripts/dossier-frame-diff.mjs", ...paths, output], { stdout: "pipe", stderr: "pipe" });
		expect(await child.exited).not.toBe(0);
		expect(await new Response(child.stderr).text()).toContain("contains an existing generated image");
		expect(await Bun.file(join(output, "editor-after-diff.png")).text()).toBe("do not replace");
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

visualTest("removes fresh outputs when a later comparison write fails", async () => {
	const { PNG } = await import("pngjs");
	const directory = await mkdtemp(join(tmpdir(), "dossier-frame-diff-"));
	try {
		const paths = ["reference.png", "before.png", "after.png"].map((name) => join(directory, name));
		for (const path of paths) await Bun.write(path, PNG.sync.write(new PNG({ width: 1165, height: 701 })));
		const output = join(directory, "diff");
		await mkdir(output);
		const child = Bun.spawn(["bun", "-e", `const fs = require("node:fs/promises"); const write = fs.writeFile; let count = 0; fs.writeFile = async (...args) => { count += 1; if (count === 2) throw new Error("simulated write failure"); return write(...args); }; process.argv.splice(1, 0, "scripts/dossier-frame-diff.mjs", ${JSON.stringify(paths[0])}, ${JSON.stringify(paths[1])}, ${JSON.stringify(paths[2])}, ${JSON.stringify(output)}); await import("./scripts/dossier-frame-diff.mjs");`], { stdout: "pipe", stderr: "pipe" });
		expect(await child.exited).not.toBe(0);
		expect(await new Response(child.stderr).text()).toContain("simulated write failure");
		expect(await readdir(output)).toEqual([]);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

visualTest("preserves a competitor file when a later write fails", async () => {
	const { PNG } = await import("pngjs");
	const directory = await mkdtemp(join(tmpdir(), "dossier-frame-diff-"));
	try {
		const paths = ["reference.png", "before.png", "after.png"].map((name) => join(directory, name));
		for (const path of paths) await Bun.write(path, PNG.sync.write(new PNG({ width: 1165, height: 701 })));
		const output = join(directory, "diff");
		await mkdir(output);
		const competing = join(output, "editor-before-diff.png");
		const code = `const fs = require("node:fs/promises"); const write = fs.writeFile; let count = 0; fs.writeFile = async (...args) => { count += 1; if (count === 2) { await fs.unlink(${JSON.stringify(competing)}); await write(${JSON.stringify(competing)}, "competitor"); throw new Error("simulated competitor failure"); } return write(...args); }; process.argv.splice(1, 0, "scripts/dossier-frame-diff.mjs", ${JSON.stringify(paths[0])}, ${JSON.stringify(paths[1])}, ${JSON.stringify(paths[2])}, ${JSON.stringify(output)}); await import("./scripts/dossier-frame-diff.mjs");`;
		const child = Bun.spawn(["bun", "-e", code], { stdout: "pipe", stderr: "pipe" });
		expect(await child.exited).not.toBe(0);
		expect(await new Response(child.stderr).text()).toContain("simulated competitor failure");
		expect(await Bun.file(competing).text()).toBe("competitor");
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

visualTest("rejects images at a different viewport", async () => {
	const { PNG } = await import("pngjs");
	const directory = await mkdtemp(join(tmpdir(), "dossier-frame-diff-"));
	try {
		const path = join(directory, "small.png");
		await Bun.write(path, PNG.sync.write(new PNG({ width: 320, height: 200 })));
		const child = Bun.spawn(["bun", "scripts/dossier-frame-diff.mjs", path, path, path, join(directory, "diff")], { stdout: "pipe", stderr: "pipe" });
		expect(await child.exited).not.toBe(0);
		expect(await new Response(child.stderr).text()).toContain("must all be 1165 × 701 PNGs");
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
