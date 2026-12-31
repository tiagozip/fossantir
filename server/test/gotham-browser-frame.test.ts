import { expect, test } from "bun:test";
import { join } from "node:path";

const css = await Bun.file(join(import.meta.dir, "../../web/gotham/browser.css")).text();

const rule = (selector: string) => css.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([^}]+)\\}`))?.[1] ?? "";

test("Browser uses the measured Gotham frame geometry", () => {
	expect(rule("html.bp6-dark body.bp6-dark .gx-br-top")).toContain("height: 32px");
	expect(rule("html.bp6-dark body.bp6-dark .gx-br-filters")).toContain("width: 121px");
	expect(rule("html.bp6-dark body.bp6-dark .gx-br-results")).toContain("width: 245px");
	expect(rule("html.bp6-dark body.bp6-dark .gx-br-results-head")).toContain("height: 29px");
	expect(rule("html.bp6-dark body.bp6-dark .gx-br-results-head")).toContain("border-bottom: 1px solid #e7e7e7;");
	expect(rule("html.bp6-dark body.bp6-dark .gx-br-filters-head")).toContain("box-shadow: 0 1px 0 #e7e7e7;");
	expect(rule("html.bp6-dark body.bp6-dark .gx-br-objhead")).toContain("min-height: 34px");
	expect(rule("html.bp6-dark body.bp6-dark .gx-br-tabs")).toContain("flex: none;");
	expect(rule("html.bp6-dark body.bp6-dark .gx-br .gx-br-tabs")).toContain("border-color: #e3e2e8;");
	expect(rule("html.bp6-dark body.bp6-dark .gx-br-view")).toContain("padding: 10px 6px 0 12px;");
	expect(rule("html.bp6-dark body.bp6-dark .gx-br-frame")).not.toContain("border:");
});

test("Browser uses the light surface tokens from the public frame", () => {
	const browser = css.slice(css.indexOf("--gx-br-bg:"));
	expect(browser).toContain("--gx-br-bg: #ffffff;");
	expect(browser).toContain("--gx-br-bar: #eeeff3;");
	expect(browser).toContain("--gx-br-canvas: #eeeff3;");
	expect(browser).toContain("--gx-br-text: #1c2127;");
});

test("Browser top bar keeps the compact reference typography", () => {
	expect(rule("html.bp6-dark body.bp6-dark .gx-br .gx-br-top")).toContain("gap: 6px;");
	expect(rule("html.bp6-dark body.bp6-dark .gx-br .gx-br-top")).toContain("border-bottom-color: transparent;");
	expect(rule("html.bp6-dark body.bp6-dark .gx-br .gx-br-top::after")).toContain("top: calc(100% + 2px);");
	expect(rule("html.bp6-dark body.bp6-dark .gx-br .gx-br-top::after")).toContain("pointer-events: none;");
	expect(rule("html.bp6-dark body.bp6-dark .gx-br .gx-br-top-title")).toContain("font-size: 12px;");
	expect(rule("html.bp6-dark body.bp6-dark .gx-br .gx-br-top-count")).toContain("font-size: 11px;");
	expect(rule("html.bp6-dark body.bp6-dark .gx-br .gx-br-top .bp6-button:first-child")).toContain("gap: 4px;");
	expect(rule("html.bp6-dark body.bp6-dark .gx-br .gx-br-top .bp6-button:first-child")).toContain("padding: 0 0 0 8px;");
	expect(rule("html.bp6-dark body.bp6-dark .gx-br .gx-br-top .bp6-button:first-child :is(.bp6-icon, .bp6-icon svg)")).toContain("width: 11px;");
});

test("Browser top bar places the divider closer to All results without moving the title", () => {
	const separator = rule("html.bp6-dark body.bp6-dark .gx-br .gx-br-top-sep");
	expect(separator).toContain("margin-inline: -4px 4px;");
	expect(separator).toContain("margin-block-end: 2px;");
});

test("Browser results toolbar uses compact text and spacing", () => {
	expect(rule("html.bp6-dark body.bp6-dark .gx-br .gx-br-results-head")).toContain("padding: 0 6px;");
	expect(css).toContain(".gx-br-results-head .bp6-button {\n\tfont-size: 11px;");
});

test("Browser Overview gives both outer card columns equal space", () => {
	expect(rule("html.bp6-dark body.bp6-dark .gx-br-colL")).toContain("flex: 1;");
	expect(rule("html.bp6-dark body.bp6-dark .gx-br-colR")).toContain("flex: 1;");
	expect(rule("html.bp6-dark body.bp6-dark .gx-br-overview")).toContain("gap: 9px;");
	expect(rule("html.bp6-dark body.bp6-dark .gx-br-pane:has(> .gx-br-overview)")).toContain("padding-inline: 7px 6px;");
	expect(rule("html.bp6-dark body.bp6-dark .gx-br-pane")).toContain("padding: 7px 10px 10px;");
});
