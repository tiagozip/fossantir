import { expect, test } from "bun:test";
import { join } from "node:path";

const css = await Bun.file(join(import.meta.dir, "../../web/gotham/maverick.css")).text();

const rule = (selector: string) => css.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([^}]+)\\}`))?.[1] ?? "";

test("Maverick keeps the 40 px bars and a panel that narrows with the window", () => {
	expect(rule("html.bp6-dark body.bp6-dark .gx-mv-panel")).toContain("width: clamp(260px, 28vw, 330px)");
	expect(rule("html.bp6-dark body.bp6-dark .gx-mv-panel-head")).toContain("height: 40px");
	expect(rule("html.bp6-dark body.bp6-dark .gx-mv-panel-bar")).toContain("height: 40px");
	expect(rule("html.bp6-dark body.bp6-dark .gx-mv-transport")).toContain("height: 40px");
	expect(rule("html.bp6-dark body.bp6-dark .gx-mv-strip")).toContain("height: 92px");
});

test("Maverick hides the key hints when the stage is narrow", () => {
	expect(rule("html.bp6-dark body.bp6-dark .gx-mv-stage")).toContain("container-type: inline-size");
	expect(css).toContain("@container (max-width: 640px)");
});

test("Maverick panel bar clips instead of overflowing when the panel narrows", () => {
	expect(rule("html.bp6-dark body.bp6-dark .gx-mv-panel-bar")).toContain("overflow: hidden");
	expect(rule("html.bp6-dark body.bp6-dark .gx-mv-select")).toContain("flex: 1 1 0");
	expect(rule("html.bp6-dark body.bp6-dark .gx-mv-select")).toContain("min-width: 0");
	expect(css).toContain("@media (max-width: 260px)");
});

test("Maverick legend reserves the compass edge in short canvases", () => {
	expect(rule("html.bp6-dark body.bp6-dark .gx-mv-legend")).toContain("max-height: calc(100cqh - 48px)");
});
