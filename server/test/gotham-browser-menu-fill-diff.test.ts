import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tool = join(import.meta.dir, "../../scripts/gotham/browser-menu-fill-diff.ts");
const pngjs = await import("pngjs").catch(() => undefined);
const run = async (...args: string[]) => {
	const process = Bun.spawn(["bun", tool, ...args], { stdout: "pipe", stderr: "pipe" });
	return { code: await process.exited, out: await new Response(process.stdout).text(), err: await new Response(process.stderr).text() };
};

test("fill comparator reports usage without arguments", async () => {
	const result = await run();
	expect(result.code).not.toBe(0);
	expect(result.err).toContain("Usage:");
});

test.skipIf(!pngjs)("fill comparator scores only the like-for-like menu fill regions", async () => {
	if (!pngjs) throw new Error("pngjs unavailable");
	const dir = await mkdtemp(join(tmpdir(), "browser-menu-fill-"));
	try {
		const full = new pngjs.PNG({ width: 1171, height: 615 });
		for (let i = 0; i < full.data.length; i += 4) {
			full.data[i] = 56;
			full.data[i + 1] = 60;
			full.data[i + 2] = 71;
			full.data[i + 3] = 255;
		}
		const menu = new pngjs.PNG({ width: 159, height: 136 });
		for (let i = 0; i < menu.data.length; i += 4) {
			menu.data[i] = 56;
			menu.data[i + 1] = 60;
			menu.data[i + 2] = 71;
			menu.data[i + 3] = 255;
		}
		const refPath = join(dir, "ref.png");
		const menuPath = join(dir, "menu.png");
		await Bun.write(refPath, pngjs.PNG.sync.write(full));
		await Bun.write(menuPath, pngjs.PNG.sync.write(menu));
		const result = await run(refPath, menuPath);
		expect(result.code).toBe(0);
		const rows = JSON.parse(result.out) as { name: string; percent: number }[];
		expect(rows.length).toBe(5);
		for (const row of rows) expect(row.percent).toBeLessThan(2);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test.skipIf(!pngjs)("fill comparator rejects a wrongly sized capture", async () => {
	if (!pngjs) throw new Error("pngjs unavailable");
	const dir = await mkdtemp(join(tmpdir(), "browser-menu-fill-bad-"));
	try {
		const full = new pngjs.PNG({ width: 1171, height: 615 });
		const small = new pngjs.PNG({ width: 100, height: 100 });
		const refPath = join(dir, "ref.png");
		const capPath = join(dir, "cap.png");
		await Bun.write(refPath, pngjs.PNG.sync.write(full));
		await Bun.write(capPath, pngjs.PNG.sync.write(small));
		const result = await run(refPath, capPath);
		expect(result.code).not.toBe(0);
		expect(result.err).toContain("159 × 136");
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
