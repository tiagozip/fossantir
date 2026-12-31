import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";

const run = (reference: string, output: string) => Bun.spawn(["bun", join(import.meta.dir, "chat-favorites-diff.ts"), reference, output], { stdout: "pipe", stderr: "pipe" });

test("favorites comparator captures the registered three-room heading", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "chat-favorites-diff-"));
	try {
		const valid = new PNG({ width: 200, height: 20 });
		for (let i = 0; i < valid.data.length; i += 4) {
			valid.data[i] = 34;
			valid.data[i + 1] = 38;
			valid.data[i + 2] = 46;
			valid.data[i + 3] = 255;
		}
		const reference = join(scratch, "reference.png");
		const frame = new PNG({ width: 1203, height: 616 });
		PNG.bitblt(valid, frame, 0, 0, 200, 20, 0, 141);
		await Bun.write(reference, PNG.sync.write(frame));
		const output = join(scratch, "out");
		const good = run(reference, output);
		expect(await good.exited).toBe(0);
		const result = JSON.parse(readFileSync(join(output, "result.json"), "utf8"));
		expect(result).toMatchObject({ width: 200, height: 20, segments: [{ name: "sidebar", x: 0, width: 196, height: 20 }, { name: "seamAndRoom", x: 196, width: 4, height: 20 }] });
		expect(result.percent).toBeGreaterThanOrEqual(0);
		expect(PNG.sync.read(readFileSync(join(output, "render.png")))).toMatchObject({ width: 200, height: 20 });
		expect(PNG.sync.read(readFileSync(join(output, "diff.png")))).toMatchObject({ width: 200, height: 20 });
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
}, 60_000);

test("favorites comparator protects outputs and rejects the wrong dimensions", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "chat-favorites-diff-"));
	try {
		const reference = join(scratch, "reference.png");
		await Bun.write(reference, PNG.sync.write(new PNG({ width: 200, height: 20 })));
		const output = join(scratch, "out");
		mkdirSync(output);
		const original = Buffer.from("existing render");
		await Bun.write(join(output, "render.png"), original);
		const collision = run(reference, output);
		expect(await collision.exited).not.toBe(0);
		expect(readFileSync(join(output, "render.png"))).toEqual(original);
		const linked = join(scratch, "linked");
		mkdirSync(linked);
		symlinkSync(join(scratch, "does-not-exist"), join(linked, "diff.png"));
		const dangling = run(reference, linked);
		expect(await dangling.exited).not.toBe(0);
		expect(await new Response(dangling.stderr).text()).toContain("refusing to overwrite");
		const bad = new PNG({ width: 2, height: 2 });
		const invalid = join(scratch, "invalid.png");
		await Bun.write(invalid, PNG.sync.write(bad));
		mkdirSync(join(scratch, "bad"));
		const failed = run(invalid, join(scratch, "bad"));
		expect(await failed.exited).not.toBe(0);
		expect(await new Response(failed.stderr).text()).toContain("reference must be the native 200x20 Favorites heading crop");
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
}, 60_000);
