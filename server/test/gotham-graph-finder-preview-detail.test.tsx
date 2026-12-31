import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { renderToStaticMarkup } from "react-dom/server";

const root = new URL("../../", import.meta.url);

test("wraps long artifact and link titles inside the Finder preview without horizontal overflow", async () => {
	const styles = await Promise.all(
		["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/graph.css", "web/gotham/graph-import.css"].map((path) =>
			Bun.file(new URL(path, root)).text(),
		),
	);
	const longName = "ContinentalFreightInvestigationDossier".repeat(12);
	const longRelation = "EnvironmentalMonitoringStationIdentifier".repeat(8);
	const markup = renderToStaticMarkup(
		<div className="gg-graph">
			<section className="gg-import" style={{ width: 306 }}>
				<section className="gg-import-preview" aria-label="Finder preview">
					<strong>{longName}</strong>
					<p>{longRelation}</p>
					<p>3 linked objects · 2 links</p>
				</section>
			</section>
		</div>,
	);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 360, height: 480 } });
		await page.setContent(`<html class="bp6-dark"><head><style>${styles.join("\n")}</style></head><body class="bp6-dark">${markup}</body></html>`);
		const preview = await page.locator(".gg-import-preview").evaluate((el) => {
			const title = el.querySelector("strong") as HTMLElement;
			const kind = el.querySelector("p") as HTMLElement;
			const bounds = el.getBoundingClientRect();
			return {
				scrollOverflow: el.scrollWidth - el.clientWidth,
				titleContained: title.getBoundingClientRect().right <= bounds.right,
				titleFontSize: getComputedStyle(title).fontSize,
				kindContained: kind.getBoundingClientRect().right <= bounds.right,
				kindFontSize: getComputedStyle(kind).fontSize,
				kindColor: getComputedStyle(kind).color,
				kindMarginBottom: getComputedStyle(kind).marginBottom,
			};
		});
		expect(preview).toEqual({
			scrollOverflow: 0,
			titleContained: true,
			titleFontSize: "12px",
			kindContained: true,
			kindFontSize: "12px",
			kindColor: "rgb(171, 179, 191)",
			kindMarginBottom: "0px",
		});
	} finally {
		await browser.close();
	}
});
