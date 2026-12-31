import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("./graph.css", import.meta.url), "utf8");

test("matches the official Graph frame geometry", () => {
	expect(css).toContain("--gg-canvas: #1b2027;");
	expect(css).toContain(".gg-dot {\n\tdisplay: none;");
	expect(css).toContain("top: 15px;\n\tleft: 8px;\n\tright: 38px;");
	expect(css).toContain("min-width: 120px;");
	expect(css).toContain("flex: 0 0 30px;");
	expect(css).toContain("scrollbar-width: none;");
	expect(css).toContain("width: 632px;\n\tmax-width: 100%;\n\theight: 40px;");
	expect(css).toContain(".gg-toolbar-closed {\n\twidth: 30px;");
	expect(css).toContain(".gg-find .gx-object-search {\n\twidth: 100%;");
	expect(css).toContain("flex: 0 1 278px;");
	expect(css).toContain("min-width: min(180px, calc(100% - 150px));");
	expect(css).toContain("min-height: 0;\n\tmargin-top: 15px;\n\tbackground: var(--gg-surface);");
	expect(css).toContain("height: 30px;");
	expect(css).toContain("width: 222px;\n\tmax-width: 100%;\n\theight: 30px;");
	expect(css).toContain(".gg-minimap {\n\tdisplay: none;");
	expect(css).toContain(".gg-corner-left > * + * {\n\tmargin-left: -1px;");
	expect(css).toContain("width: 26px;\n\theight: 26px;");
	expect(css).toContain("left: 30px;\n\tright: 0;\n\tbottom: 30px;\n\theight: 210px;\n\tmax-height: calc(100% - 38px);");
	expect(css).toContain(".gg-label-edit.bp6-dialog,\n.gg-new-search.bp6-dialog,\n.gg-shortcut-sheet.bp6-dialog {\n\tmax-width: calc(100vw - 16px);\n\tmax-height: calc(100vh - 16px);");
	expect(css).toContain(".gg-timeline-drawer {\n\tleft: 5px;\n\tright: 5px;\n\tbottom: 7px;\n\theight: 315px;");
	expect(readFileSync(new URL("./graph.tsx", import.meta.url), "utf8")).toContain('drawer === "timeline" ? "gg-drawer gg-timeline-drawer" : "gg-drawer"');
	expect(css).toContain("width: 250px;\n\tmin-width: min(120px, 40%);\n\tmax-width: 50%;\n\tpadding: 6px 10px;");
	expect(readFileSync(new URL("../../scripts/graph-frame-diff.mjs", import.meta.url), "utf8")).toContain("bun add --no-save pixelmatch pngjs");
});
