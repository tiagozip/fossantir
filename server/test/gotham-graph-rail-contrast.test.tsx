import { expect, test } from "bun:test";
import { Button } from "@blueprintjs/core";
import { chromium } from "playwright";
import { renderToStaticMarkup } from "react-dom/server";

const root = new URL("../../", import.meta.url);

test("distinguishes the active helper after keyboard focus leaves in forced colors", async () => {
	const styles = await Promise.all([
		"node_modules/@blueprintjs/core/lib/css/blueprint.css",
		"web/gotham/gotham.css",
		"web/gotham/graph.css",
	].map((path) => Bun.file(new URL(path, root)).text()));
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 648 }, forcedColors: "active" });
		const markup = renderToStaticMarkup(<div className="gg-graph" style={{ height: 616 }}><div className="gg-stage" /><nav className="gg-strip" aria-label="Helpers"><Button variant="minimal" size="small" active aria-expanded aria-label="Histogram">H</Button><Button variant="minimal" size="small" aria-expanded={false} aria-label="Selection">S</Button></nav><aside className="gg-panel" /></div>);
		await page.setContent(`<html class="bp6-dark"><head><style>${styles.join("\n")}</style></head><body class="bp6-dark">${markup}</body></html>`);
		await page.getByRole("button", { name: "Selection", exact: true }).focus();
		await page.getByRole("button", { name: "Selection", exact: true }).evaluate((button) => button.blur());
		const paint = await page.locator(".gg-strip button").evaluateAll((buttons) => buttons.map((button) => {
			const style = getComputedStyle(button);
			return { background: style.backgroundColor, color: style.color, border: style.borderColor, outline: style.outlineStyle, width: style.outlineWidth };
		}));
		expect(paint[0]).not.toEqual(paint[1]);
	} finally {
		await browser.close();
	}
});
