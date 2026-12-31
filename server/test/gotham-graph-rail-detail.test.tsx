import { expect, test } from "bun:test";
import { Button } from "@blueprintjs/core";
import { chromium } from "playwright";
import { renderToStaticMarkup } from "react-dom/server";

const root = new URL("../../", import.meta.url);

test("renders compact helper icons without muting the active helper or shrinking its button", async () => {
	const styles = await Promise.all(
		["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/graph.css"].map((path) => Bun.file(new URL(path, root)).text()),
	);
	const icon = <span className="bp6-icon"><svg width="16" height="16" aria-hidden="true" /></span>;
	const markup = renderToStaticMarkup(
		<div className="gg-graph">
			<div className="gg-stage" />
			<nav className="gg-strip" aria-label="Helpers">
				<Button variant="minimal" size="small" active aria-label="Histogram" icon={icon} />
				<Button variant="minimal" size="small" aria-label="Selection" icon={icon} />
			</nav>
		</div>,
	);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 648 } });
		await page.setContent(`<html class="bp6-dark"><head><style>${styles.join("\n")}</style></head><body class="bp6-dark">${markup}</body></html>`);
		const paint = await page.locator(".gg-strip button").evaluateAll((buttons) => buttons.map((button) => {
			const svg = button.querySelector("svg");
			if (!svg) throw new Error("Missing helper icon");
			const target = button.getBoundingClientRect();
			const glyph = svg.getBoundingClientRect();
			return { target: [target.width, target.height], glyph: [glyph.width, glyph.height], color: getComputedStyle(svg).color };
		}));
		expect(paint).toEqual([
			{ target: [24, 23], glyph: [12, 12], color: "rgb(246, 247, 249)" },
			{ target: [24, 23], glyph: [12, 12], color: "rgb(143, 153, 168)" },
		]);
	} finally {
		await browser.close();
	}
});
