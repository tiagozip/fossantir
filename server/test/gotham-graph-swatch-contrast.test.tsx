import { expect, test } from "bun:test";
import { Button } from "@blueprintjs/core";
import { chromium } from "playwright";
import { renderToStaticMarkup } from "react-dom/server";

const root = new URL("../../", import.meta.url);

test("preserves color swatches, chips and histogram frequency bar contrast in forced colors", async () => {
	const styles = await Promise.all(
		["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/graph.css"].map((path) => Bun.file(new URL(path, root)).text()),
	);
	const markup = renderToStaticMarkup(
		<div className="gg-graph">
			<span className="gg-chip" style={{ background: "#2d72d2" }} />
			<div className="gg-stack" style={{ height: 80 }}>
				<span style={{ background: "#2d72d2", height: "50%" }} />
				<span style={{ background: "#cd4246", height: "50%" }} />
			</div>
			<div className="gg-swatches">
				<Button variant="minimal" className="gx-plain" aria-label="#2D72D2" style={{ background: "#2D72D2" }} />
				<Button variant="minimal" className="gx-plain" aria-label="#CD4246" style={{ background: "#CD4246" }} />
			</div>
			<span className="gg-bar" style={{ width: 80 }}>
				<span className="gg-bar-total" style={{ width: "60%" }} />
				<span className="gg-bar-picked" style={{ width: "25%" }} />
			</span>
		</div>,
	);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 400, height: 200 }, forcedColors: "active" });
		await page.setContent(`<html class="bp6-dark"><head><style>${styles.join("\n")}</style></head><body class="bp6-dark">${markup}</body></html>`);
		const forced = await page.evaluate(() => {
			const chip = getComputedStyle(document.querySelector(".gg-chip") as HTMLElement);
			const swatches = [...document.querySelectorAll(".gg-swatches button")].map((button) => getComputedStyle(button).backgroundColor);
			const bar = document.querySelector(".gg-bar") as HTMLElement;
			const barStyle = getComputedStyle(bar);
			const total = getComputedStyle(document.querySelector(".gg-bar-total") as HTMLElement);
			const picked = getComputedStyle(document.querySelector(".gg-bar-picked") as HTMLElement);
			return {
				chipColor: chip.backgroundColor,
				swatches,
				barHeight: bar.getBoundingClientRect().height,
				barOutline: [barStyle.outlineStyle, barStyle.outlineWidth, barStyle.outlineOffset],
				totalBg: total.backgroundColor,
				pickedBg: picked.backgroundColor,
			};
		});
		expect(forced.chipColor).toBe("rgb(45, 114, 210)");
		expect(forced.swatches).toEqual(["rgb(45, 114, 210)", "rgb(205, 66, 70)"]);
		expect(forced.barHeight).toBe(10);
		expect(forced.barOutline).toEqual(["solid", "1px", "-1px"]);
		expect(forced.totalBg).not.toBe(forced.pickedBg);
		expect(await page.locator(".gg-stack > span").evaluateAll((series) => series.map((item) => getComputedStyle(item).backgroundColor))).toEqual(forced.swatches);
	} finally {
		await browser.close();
	}
});
