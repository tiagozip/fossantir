import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";
import { compareRegion, writeDiffs } from "./logx-frame-diff";

test("logx comparison output cannot overwrite input files", async () => {
	const directory = await mkdtemp(join(tmpdir(), "logx-output-"));
	try {
		const paths = ["ref.png", "before.png", "after.png", "regions.json"].map((name) => join(directory, name));
		await Promise.all(paths.map((path) => writeFile(path, "input")));
		const process = Bun.spawn(["bun", new URL("./logx-frame-diff.ts", import.meta.url).pathname, ...paths, directory], { stdout: "pipe", stderr: "pipe" });
		const error = await new Response(process.stderr).text();
		expect(await process.exited).not.toBe(0);
		expect(error).toContain("must not contain input files");
		expect(await Bun.file(paths[0]).text()).toBe("input");
		const output = join(directory, "output");
		await mkdir(output);
		for (const name of ["ref.png", "before.png", "after.png"]) await writeFile(join(directory, name), PNG.sync.write(image(2, 2, [0, 0, 0, 255])));
		await writeFile(join(directory, "regions.json"), JSON.stringify([{ name: "whole", x: 0, y: 0, width: 2, height: 2 }]));
		await symlink(paths[0], join(output, "whole-before-diff.png"));
		const collision = Bun.spawn(["bun", new URL("./logx-frame-diff.ts", import.meta.url).pathname, ...paths, output], { stdout: "pipe", stderr: "pipe" });
		expect(await collision.exited).not.toBe(0);
		expect(await new Response(collision.stderr).text()).toContain("Refusing to overwrite existing output");
		expect(await Bun.file(paths[0]).arrayBuffer()).toEqual(new Uint8Array(PNG.sync.write(image(2, 2, [0, 0, 0, 255]))).buffer);
		const otherOutput = join(directory, "other-output");
		const duplicate = { name: "whole", x: 0, y: 0, width: 2, height: 2 };
		await writeFile(paths[3], JSON.stringify([duplicate, duplicate]));
		const duplicateProcess = Bun.spawn(["bun", new URL("./logx-frame-diff.ts", import.meta.url).pathname, ...paths, otherOutput], { stdout: "pipe", stderr: "pipe" });
		expect(await duplicateProcess.exited).not.toBe(0);
		expect(await new Response(duplicateProcess.stderr).text()).toContain("Region names must be unique");
		expect(await Bun.file(join(otherOutput, "whole-before-diff.png")).exists()).toBe(false);
		await writeFile(paths[3], JSON.stringify([{ name: "alpha", x: 0, y: 0, width: 2, height: 2 }, { name: "beta", x: 0, y: 0, width: 2, height: 2 }]));
		const rollback = join(directory, "rollback");
		await mkdir(rollback);
		await mkdir(join(rollback, "beta-before-diff.png"));
		const failed = Bun.spawn(["bun", new URL("./logx-frame-diff.ts", import.meta.url).pathname, ...paths, rollback], { stdout: "pipe", stderr: "pipe" });
		expect(await failed.exited).not.toBe(0);
		expect(await Bun.file(join(rollback, "alpha-before-diff.png")).exists()).toBe(false);
		expect(await Bun.file(join(rollback, "alpha-after-diff.png")).exists()).toBe(false);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

const image = (width: number, height: number, color: [number, number, number, number]) => {
	const result = new PNG({ width, height });
	for (let offset = 0; offset < result.data.length; offset += 4) result.data.set(color, offset);
	return result;
};

test("logx comparison rollback removes a created file when a later exclusive write fails", async () => {
	const directory = await mkdtemp(join(tmpdir(), "logx-rollback-"));
	try {
		const first = join(directory, "first.png");
		const second = join(directory, "second.png");
		await writeFile(second, "keep me");
		await expect(writeDiffs([{ path: first, data: Buffer.from("new") }, { path: second, data: Buffer.from("replace") }])).rejects.toThrow();
		expect(await Bun.file(first).exists()).toBe(false);
		expect(await Bun.file(second).text()).toBe("keep me");
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("logx frame comparator measures only explicit regions", () => {
	const reference = image(4, 4, [0, 0, 0, 255]);
	const capture = image(4, 4, [0, 0, 0, 255]);
	capture.data.set([255, 255, 255, 255], 0);
	const excluded = compareRegion(reference, capture, { name: "lower-right", x: 2, y: 2, width: 2, height: 2 });
	const whole = compareRegion(reference, capture, { name: "whole", x: 0, y: 0, width: 4, height: 4 });
	expect(excluded.percent).toBe(0);
	expect(whole.pixels).toBe(1);
	expect(whole.percent).toBe(6.25);
	expect(whole.diff.width).toBe(4);
});

test("logx frame comparator rejects invalid comparisons", () => {
	const reference = image(4, 4, [0, 0, 0, 255]);
	expect(() => compareRegion(reference, image(5, 4, [0, 0, 0, 255]), { name: "whole", x: 0, y: 0, width: 4, height: 4 })).toThrow("dimensions");
	expect(() => compareRegion(reference, reference, { name: "Outside", x: 3, y: 3, width: 2, height: 2 })).toThrow("Region name");
	expect(() => compareRegion(reference, reference, { name: "outside", x: 3, y: 3, width: 2, height: 2 })).toThrow("inside");
	expect(() => compareRegion(reference, reference, { name: "../unsafe", x: 0, y: 0, width: 1, height: 1 })).toThrow("Region name");
	expect(() => compareRegion(reference, reference, { name: "fractional", x: 0.5, y: 0, width: 1, height: 1 })).toThrow("inside");
});
