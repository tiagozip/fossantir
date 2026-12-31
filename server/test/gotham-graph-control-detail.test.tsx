import { expect, test } from "bun:test";
import { Button } from "@blueprintjs/core";
import { chromium } from "playwright";
import { renderToStaticMarkup } from "react-dom/server";

const root = new URL("../../", import.meta.url);

test("renders 12px muted glyphs on toolbar and idle bottom-left controls", async () => {
	const styles = await Promise.all(
		["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/graph.css"].map((path) => Bun.file(new URL(path, root)).text()),
	);
	const icon = (
		<span className="bp6-icon">
			<svg width="16" height="16" aria-hidden="true" />
		</span>
	);
	const markup = renderToStaticMarkup(
		<div className="gg-graph">
			<div className="gg-stage">
				<div className="gg-top">
					<div className="gg-toolbar">
						<div className="gg-group">
							<span className="gg-group-label">Annotations</span>
							<div className="gg-group-items">
								<Button variant="minimal" size="small" aria-label="Add text" icon={icon} />
							</div>
						</div>
						<Button variant="minimal" className="gg-collapse" aria-label="Collapse toolbar" icon={icon} />
					</div>
				</div>
				<div className="gg-corner gg-corner-left">
					<Button size="small" aria-label="Table" icon={icon} />
					<Button size="small" active aria-label="Timeline" icon={icon} />
				</div>
			</div>
		</div>,
	);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 648 } });
		await page.setContent(`<html class="bp6-dark"><head><style>${styles.join("\n")}</style></head><body class="bp6-dark">${markup}</body></html>`);
		const readGlyph = (label: string) =>
			page.getByRole("button", { name: label, exact: true }).evaluate((button) => {
				const svg = button.querySelector("svg");
				if (!svg) throw new Error(`Missing icon for ${button.getAttribute("aria-label")}`);
				const glyph = svg.getBoundingClientRect();
				return { glyph: [glyph.width, glyph.height], color: getComputedStyle(svg).color };
			});
		expect(await readGlyph("Add text")).toEqual({ glyph: [12, 12], color: "rgb(143, 153, 168)" });
		expect(await readGlyph("Collapse toolbar")).toEqual({ glyph: [12, 12], color: "rgb(143, 153, 168)" });
		expect(await readGlyph("Table")).toEqual({ glyph: [12, 12], color: "rgb(143, 153, 168)" });
		expect(await readGlyph("Timeline")).toEqual({ glyph: [12, 12], color: "rgb(246, 247, 249)" });
	} finally {
		await browser.close();
	}
});
