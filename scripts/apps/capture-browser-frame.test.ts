import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";

const script = join(import.meta.dir, "capture-browser-frame.ts");

test("captures the registered Browser frame with deterministic local data", async () => {
	const dir = mkdtempSync(join(tmpdir(), "browser-frame-capture-"));
	const target = join(dir, "capture");
	try {
		const run = Bun.spawn(["bun", script, target], { stdout: "pipe", stderr: "pipe" });
		const [code, error] = await Promise.all([run.exited, new Response(run.stderr).text()]);
		if (code !== 0) throw new Error(error);
		const closed = PNG.sync.read(readFileSync(join(target, "closed.png")));
		const open = PNG.sync.read(readFileSync(join(target, "open.png")));
		expect([closed.width, closed.height]).toEqual([1171, 647]);
		expect([open.width, open.height]).toEqual([1171, 647]);
		let changed = 0;
		for (let y = 99; y < 283; y++) for (let x = 198; x < 358; x++) {
			const i = (y * closed.width + x) * 4;
			if (closed.data[i] !== open.data[i] || closed.data[i + 1] !== open.data[i + 1] || closed.data[i + 2] !== open.data[i + 2]) changed++;
		}
		expect(changed).toBeGreaterThan(10000);
		const saved = readFileSync(join(target, "closed.png"));
		const repeat = Bun.spawn(["bun", script, target], { stdout: "pipe", stderr: "pipe" });
		expect(await repeat.exited).not.toBe(0);
		expect(readFileSync(join(target, "closed.png"))).toEqual(saved);
		expect(existsSync(join(target, "open.png"))).toBe(true);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}, 60000);
