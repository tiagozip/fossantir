import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";

const directory = mkdtempSync(join(tmpdir(), "dossier-chrome-"));
const script = join(import.meta.dir, "..", "..", "scripts", "dossier-chrome-only.ts");

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const frame = (paint: (x: number, y: number) => [number, number, number] | undefined) => {
	const image = new PNG({ width: 1165, height: 701 });
	for (let y = 0; y < 701; y++) {
		for (let x = 0; x < 1165; x++) {
			const base: [number, number, number] = y < 27 ? [17, 20, 24] : y < 64 ? [246, 247, 249] : [250, 250, 250];
			const [r, g, b] = paint(x, y) ?? base;
			const index = (y * 1165 + x) * 4;
			image.data[index] = r;
			image.data[index + 1] = g;
			image.data[index + 2] = b;
			image.data[index + 3] = 255;
		}
	}
	return image;
};

const save = (name: string, image: PNG) => {
	const path = join(directory, name);
	writeFileSync(path, PNG.sync.write(image));
	return path;
};

const run = async (reference: string, capture: string) => {
	const process = Bun.spawn(["bun", script, reference, capture], { stdout: "pipe", stderr: "pipe" });
	const output = await new Response(process.stdout).text();
	expect(await process.exited).toBe(0);
	return Object.fromEntries(
		output
			.trim()
			.split("\n")
			.map((line) => {
				const [name, rest] = line.split(": ");
				return [name, Number(rest.match(/([\d.]+)%$/)?.[1])];
			}),
	);
};

test("masks unlike glyphs but reports a changed band fill", async () => {
	const reference = save(
		"reference.png",
		frame((x, y) => (y > 8 && y < 18 && x > 40 && x < 90 ? [220, 220, 220] : undefined)),
	);
	const glyphs = save(
		"glyphs.png",
		frame((x, y) => (y > 8 && y < 18 && x > 300 && x < 420 ? [200, 200, 200] : undefined)),
	);
	const masked = await run(reference, glyphs);
	expect(masked["app-bar"]).toBe(0);
	expect(masked["formatting-toolbar"]).toBe(0);
	const fill = save(
		"fill.png",
		frame((x, y) => (y >= 27 && y < 64 ? [150, 160, 180] : undefined)),
	);
	const changed = await run(reference, fill);
	expect(changed["app-bar"]).toBe(0);
	expect(changed["formatting-toolbar"]).toBeGreaterThan(2);
	expect(changed.outline).toBe(0);
}, 400_000);

test("rejects images at another viewport", async () => {
	const small = new PNG({ width: 10, height: 10 });
	const path = save("small.png", small);
	const process = Bun.spawn(["bun", script, path, path], { stdout: "pipe", stderr: "pipe" });
	expect(await process.exited).not.toBe(0);
	expect(await new Response(process.stderr).text()).toContain("1165 × 701");
});
