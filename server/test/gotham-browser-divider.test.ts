import { expect, test } from "bun:test";
import { join } from "node:path";
import { existsSync } from "node:fs";

const playwright = await import("playwright").catch(() => undefined);
const hasChromium = playwright && existsSync(playwright.chromium.executablePath());

const source = await Bun.file(join(import.meta.dir, "../../web/gotham/browser-filter-divider.tsx")).text();
const browser = await Bun.file(join(import.meta.dir, "../../web/gotham/browser.tsx")).text();
const css = await Bun.file(join(import.meta.dir, "../../web/gotham/browser.css")).text();

test("Browser exposes the reference filter divider as an accessible resize control", () => {
	expect(source).toContain('role="separator"');
	expect(source).toContain('aria-controls="browser-filters"');
	expect(source).toContain('aria-orientation="vertical"');
	expect(source).toContain('aria-valuemin={MIN}');
	expect(source).toContain('aria-valuemax={MAX}');
	expect(source).toContain('e.key === "Home"');
	expect(source).toContain('e.key === "End"');
	expect(source).toContain("setPointerCapture");
	expect(source).toContain("onPointerCancel");
	expect(source).toContain("onLostPointerCapture");
	expect(browser).toContain('id="browser-filters"');
	expect(browser).toContain("<BrowserFilterDivider");
	expect(css).toContain(".gx-br-resizer::after");
	expect(css).toContain("cursor: col-resize");
	expect(css).toContain(".gx-br-resizer::before");
	expect(css).toContain("inset: 0 -4px;");
});

(hasChromium ? test : test.skip)("Browser filter divider resizes by keyboard and pointer in Chromium", async () => {
	const proc = Bun.spawn(["bun", join(import.meta.dir, "gotham-browser-divider.pw.mjs")], { stdout: "pipe", stderr: "pipe" });
	const [exit, err] = await Promise.all([proc.exited, new Response(proc.stderr).text()]);
	if (exit !== 0) throw new Error(err);
	expect(exit).toBe(0);
}, 240000);

(hasChromium ? test : test.skip)("Browser narrow top toolbar keeps its creation control reachable", async () => {
	const proc = Bun.spawn(["bun", join(import.meta.dir, "gotham-browser-frame-narrow.pw.mjs")], { stdout: "pipe", stderr: "pipe" });
	const [exit, err] = await Promise.all([proc.exited, new Response(proc.stderr).text()]);
	if (exit !== 0) throw new Error(err);
	expect(exit).toBe(0);
}, 240000);
