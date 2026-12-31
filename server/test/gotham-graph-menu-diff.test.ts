import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
const optional = await import("pngjs").catch(() => undefined);
const PNG = optional?.PNG;

const script = new URL("../../scripts/graph-menu-diff.mjs", import.meta.url).pathname;

const run = async (args: string[]) => {
	const process = Bun.spawn(["bun", ...args], { stdout: "pipe", stderr: "pipe" });
	const [stdout, stderr, code] = await Promise.all([new Response(process.stdout).text(), new Response(process.stderr).text(), process.exited]);
	return { stdout, stderr, code };
};

test.skipIf(!PNG)("menu comparator measures exact synthetic pixels and rejects unequal sizes", async () => {
	if (!PNG) throw new Error("pngjs is required for PNG integration coverage");
	const dir = await mkdtemp(join(tmpdir(), "graph-menu-diff-"));
	try {
		const reference = new PNG({ width: 10, height: 10 });
		reference.data.fill(255);
		const current = new PNG({ width: 10, height: 10 });
		current.data.set(reference.data);
		current.data[0] = 0;
		current.data[1] = 0;
		current.data[2] = 0;
		const a = join(dir, "a.png");
		const b = join(dir, "b.png");
		await Bun.write(a, PNG.sync.write(reference));
		await Bun.write(b, PNG.sync.write(current));
		const measured = await run([script, a, b]);
		expect(measured.code).toBe(0);
		expect(JSON.parse(measured.stdout)).toEqual({ width: 10, height: 10, differing: 1, percent: 1 });
		const original = await Bun.file(a).arrayBuffer();
		const overwritten = await run([script, a, b, a]);
		expect(overwritten.code).toBe(1);
		expect(overwritten.stdout).toBe("");
		expect(overwritten.stderr).toContain("output must not overwrite an input image");
		expect(await Bun.file(a).arrayBuffer()).toEqual(original);
		const diff = join(dir, "diff.png");
		await Bun.write(diff, "existing comparison");
		const collision = await run([script, a, b, diff]);
		expect(collision.code).toBe(1);
		expect(collision.stdout).toBe("");
		expect(await Bun.file(diff).text()).toBe("existing comparison");
		await Bun.write(b, PNG.sync.write(new PNG({ width: 5, height: 5 })));
		const unequal = await run([script, a, b]);
		expect(unequal.code).toBe(1);
		expect(unequal.stderr).toContain("image sizes differ");
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test("menu comparator gives usage and dependency instructions on clean installs", async () => {
	const dir = await mkdtemp(join(tmpdir(), "graph-menu-clean-"));
	try {
		const copied = join(dir, "compare.mjs");
		await Bun.write(copied, await Bun.file(script).text());
		const usage = await run([copied]);
		expect(usage.code).toBe(1);
		expect(usage.stderr).toContain("usage:");
		const missing = await run([copied, "a.png", "b.png"]);
		expect(missing.code).toBe(1);
		expect(missing.stderr).toContain("bun add --no-save pixelmatch pngjs");
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
