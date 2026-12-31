import { expect, test } from "bun:test";
import { HTMLTable, Menu, MenuItem } from "@blueprintjs/core";
import { chromium } from "playwright";
import { renderToStaticMarkup } from "react-dom/server";

const root = new URL("../../", import.meta.url);

test("distinguishes selected table rows and active saved graphs in light and dark forced colors", async () => {
	const styles = await Promise.all(
		["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/graph.css"].map((path) => Bun.file(new URL(path, root)).text()),
	);
	const markup = renderToStaticMarkup(
		<div className="gg-graph" style={{ height: 320 }}>
			<div className="gg-stage">
				<section className="gg-drawer" style={{ position: "static", height: 140 }}>
					<div className="gg-drawer-body">
						<HTMLTable compact interactive className="gg-table">
							<tbody>
								<tr className="gg-row-selected" tabIndex={0} aria-selected={true}>
									<td>Maritime hub</td>
									<td>Site</td>
									<td>2</td>
								</tr>
								<tr tabIndex={0} aria-selected={false}>
									<td>Maritime hub</td>
									<td>Site</td>
									<td>2</td>
								</tr>
							</tbody>
						</HTMLTable>
					</div>
				</section>
			</div>
			<aside className="gg-panel" style={{ width: 220 }}>
				<div className="gg-panel-scroll">
					<Menu className="gg-graphs">
						<MenuItem active={true} text="Untitled graph" label="2" />
						<MenuItem active={false} text="Untitled graph" label="2" />
					</Menu>
				</div>
			</aside>
		</div>,
	);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 640, height: 320 } });
		await page.setContent(`<html class="bp6-dark"><head><style>${styles.join("\n")}</style></head><body class="bp6-dark">${markup}</body></html>`);
		const selectedRow = page.locator(".gg-table tbody tr").nth(0);
		const idleRow = page.locator(".gg-table tbody tr").nth(1);
		await selectedRow.focus();
		expect(await selectedRow.evaluate((el) => Number.parseFloat(getComputedStyle(el).outlineOffset))).toBeLessThan(0);

		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			await page.evaluate(() => {
				document.documentElement.classList.add("bp6-focus-disabled");
				(document.activeElement as HTMLElement | null)?.blur();
			});
			const rowSelectedShot = await selectedRow.screenshot();
			const rowIdleShot = await idleRow.screenshot();
			expect(Buffer.compare(rowSelectedShot, rowIdleShot)).not.toBe(0);

			await selectedRow.focus();
			const focusedSelectedShot = await selectedRow.screenshot();
			expect(Buffer.compare(focusedSelectedShot, rowIdleShot)).not.toBe(0);

			const graphActiveShot = await page.locator(".gg-graphs .bp6-menu-item").nth(0).screenshot();
			const graphIdleShot = await page.locator(".gg-graphs .bp6-menu-item").nth(1).screenshot();
			expect(Buffer.compare(graphActiveShot, graphIdleShot)).not.toBe(0);

			await page.evaluate(() => document.documentElement.classList.remove("bp6-focus-disabled"));
		}
	} finally {
		await browser.close();
	}
});
