import { expect, test } from "bun:test";
import { Button } from "@blueprintjs/core";
import { chromium } from "playwright";
import { renderToStaticMarkup } from "react-dom/server";

const root = new URL("../../", import.meta.url);

test("joins the desktop toolbar collapse control to the styling card", async () => {
	const styles = await Promise.all([
		"node_modules/@blueprintjs/core/lib/css/blueprint.css",
		"web/gotham/gotham.css",
		"web/gotham/graph.css",
	].map((path) => Bun.file(new URL(path, root)).text()));
	const markup = renderToStaticMarkup(
		<div className="gg-graph">
			<div className="gg-stage">
				<div className="gg-top">
					<div className="gg-toolbar">
						<div className="gg-group gg-styling" style={{ minWidth: 200 }}>
							<div className="gg-group">
								<span className="gg-group-label">Node styling</span>
								<div className="gg-group-items"><Button size="small" variant="minimal" aria-label="Node size" /></div>
							</div>
						</div>
						<Button variant="minimal" className="gg-collapse" aria-label="Collapse toolbar" />
					</div>
				</div>
				<div className="gg-zoom"><Button variant="minimal" aria-label="Zoom in" /></div>
				<div className="gg-drop-popover"><div className="bp6-popover-content">Layout options</div></div>
				<div className="gg-context-menu"><ul className="bp6-menu"><li>Search around</li></ul></div>
				<section className="gg-import">Object search results</section>
				<div className="gg-new-search bp6-dialog"><input className="bp6-input" aria-label="Matching" /><div className="bp6-html-select"><select aria-label="Related object type"><option>All</option></select></div></div>
				<div className="gg-label-edit bp6-dialog"><input className="bp6-input" aria-label="Object label" /></div>
				<div className="gg-layout-options bp6-dialog"><div className="bp6-html-select"><select aria-label="Order rows and columns by"><option>Title</option></select></div></div>
				<div className="gg-panel"><div className="gg-cap bp6-html-select"><select aria-label="Row cap"><option>10</option></select></div><button type="button" className="bp6-button gx-plain gg-row" aria-label="Person row">Person</button></div>
				<div className="gg-corner gg-corner-left">
					<Button size="small" aria-label="Table" />
					<span className="bp6-popover-target"><Button size="small" aria-label="Fit to screen" /></span>
					<Button size="small" active aria-label="Timeline" />
				</div>
			</div>
		</div>,
	);
	const browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 648 } });
		await page.setContent(`<html class="bp6-dark"><head><style>${styles.join("\n")}</style></head><body class="bp6-dark">${markup}</body></html>`);
		const collapse = page.getByRole("button", { name: "Collapse toolbar" });
		const measure = () => collapse.evaluate((el) => {
			const card = el.previousElementSibling;
			if (!card) throw new Error("Missing styling card");
			const buttonStyle = getComputedStyle(el);
			const cardStyle = getComputedStyle(card);
			const bounds = el.getBoundingClientRect();
			return {
				right: bounds.right,
				width: bounds.width,
				gap: bounds.left - card.getBoundingClientRect().right,
				seamBorders: [cardStyle.borderRightWidth, buttonStyle.borderLeftWidth],
				seamRadii: [cardStyle.borderTopRightRadius, buttonStyle.borderTopLeftRadius],
			};
		});
		expect(await measure()).toEqual({ right: 626, width: 24, gap: 0, seamBorders: ["0px", "1px"], seamRadii: ["0px", "0px"] });
		expect(await page.evaluate(() => {
			const collapseButton = document.querySelector(".gg-collapse");
			const idleCorner = document.querySelector('[aria-label="Table"]');
			const activeCorner = document.querySelector('[aria-label="Timeline"]');
			if (!collapseButton || !idleCorner || !activeCorner) throw new Error("Missing frame controls");
			const collapseStyle = getComputedStyle(collapseButton);
			const idleStyle = getComputedStyle(idleCorner);
			const activeStyle = getComputedStyle(activeCorner);
			const fitCorner = document.querySelector('[aria-label="Fit to screen"]');
			if (!fitCorner) throw new Error("Missing Fit to screen control");
			const tableRect = idleCorner.getBoundingClientRect();
			const fitRect = fitCorner.getBoundingClientRect();
			const timelineRect = activeCorner.getBoundingClientRect();
			return {
				collapseBg: collapseStyle.backgroundColor,
				idleBg: idleStyle.backgroundColor,
				idleShadow: idleStyle.boxShadow,
				activeDiffers: activeStyle.backgroundColor !== idleStyle.backgroundColor,
				cornerSeams: [fitRect.left - tableRect.right, timelineRect.left - fitRect.right],
				cornerSpan: timelineRect.right - tableRect.left,
			};
		})).toEqual({
			collapseBg: "rgb(37, 41, 50)",
			idleBg: "rgb(37, 41, 50)",
			idleShadow: "rgb(58, 63, 70) 0px 0px 0px 1px inset",
			activeDiffers: true,
			cornerSeams: [-1, -1],
			cornerSpan: 70,
		});
		for (const colorScheme of ["light", "dark"] as const) {
			await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			for (const selector of [".gg-zoom", ".gg-corner-left button", ".gg-drop-popover .bp6-popover-content", ".gg-context-menu .bp6-menu", ".gg-import", ".gg-new-search .bp6-input", ".gg-new-search select", ".gg-label-edit .bp6-input", ".gg-layout-options select", ".gg-cap select"]) {
				expect(await page.locator(selector).first().evaluate((el) => {
					const style = getComputedStyle(el);
					return style.outlineStyle === "solid" && style.outlineWidth === "1px" && style.outlineOffset === "-1px";
				})).toBe(true);
			}
			for (const selector of [".gg-new-search .bp6-input", ".gg-new-search select", ".gg-label-edit .bp6-input", ".gg-layout-options select", ".gg-cap select"]) {
				const field = page.locator(selector).first();
				await field.focus();
				expect(await field.evaluate((el) => {
					const style = getComputedStyle(el);
					return style.outlineStyle === "solid" && style.outlineWidth === "2px";
				})).toBe(true);
			}
		}
		await page.emulateMedia({ forcedColors: "none", colorScheme: "light", reducedMotion: "reduce" });
		expect(await page.getByRole("button", { name: "Person row" }).evaluate((el) => getComputedStyle(el).transitionDuration)).toBe("0s");
		await page.emulateMedia({ reducedMotion: "no-preference" });
		await page.setViewportSize({ width: 800, height: 600 });
		expect(await measure()).toMatchObject({ width: 30, gap: 4, seamBorders: ["1px", "1px"] });
		await page.setViewportSize({ width: 400, height: 300 });
		await page.locator(".gg-toolbar").evaluate((toolbar) => { toolbar.style.maxWidth = "104px"; });
		await page.addStyleTag({ content: ".gg-toolbar::-webkit-scrollbar { height: 16px; }" });
		const toolbar = page.locator(".gg-toolbar");
		expect(await toolbar.evaluate((el) => el.offsetHeight - el.clientHeight)).toBe(16);
		for (const name of ["Node size", "Collapse toolbar"]) {
			const button = toolbar.getByRole("button", { name });
			await button.evaluate((el) => {
				const parent = el.closest(".gg-toolbar");
				if (!parent) throw new Error("Missing toolbar");
				parent.scrollLeft += el.getBoundingClientRect().left - parent.getBoundingClientRect().left;
				parent.scrollTop = 0;
			});
			expect(await button.evaluate((el) => {
				const box = el.getBoundingClientRect();
				const parent = el.closest(".gg-toolbar");
				if (!parent) throw new Error("Missing toolbar");
				return box.bottom <= parent.getBoundingClientRect().top + parent.clientHeight && el.contains(document.elementFromPoint(box.left + box.width / 2, box.bottom - 1));
			})).toBe(true);
		}
	} finally {
		await browser.close();
	}
});
