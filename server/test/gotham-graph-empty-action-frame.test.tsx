import { expect, test } from "bun:test";
import { Button, NonIdealState } from "@blueprintjs/core";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("keeps the long onboarding action clear of Finder and bottom controls in short frames", async () => {
	const styles = await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/graph.css"].map((path) => Bun.file(new URL(path, root)).text()));
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const markup = renderToStaticMarkup(
			<div className="gg-graph" style={{ height: "calc(100vh - 32px)" }}>
				<div className="gg-stage">
					<div className="gg-empty gg-empty-action"><NonIdealState icon="graph" title="This graph is empty, add objects to get started." action={<Button icon="plus" text="Add objects" />} /></div>
					<div className="gg-top"><div className="gg-toolbar" /><div className="gg-find"><input aria-label="Finder" /></div></div>
					<div className="gg-corner gg-corner-left"><Button text="Table" /><Button text="Fit" /><Button text="Timeline" /></div>
				</div>
				<nav className="gg-strip" /><aside className="gg-panel" />
			</div>,
		);
		await page.setContent(`<html class="bp6-dark"><head><style>${styles.join("\n")}</style></head><body class="bp6-dark"><div style="height:32px"></div>${markup}</body></html>`);
		for (const width of [320, 400, 640, 1157]) {
			await page.setViewportSize({ width, height: 200 });
			const action = page.getByRole("button", { name: "Add objects" });
			const result = await action.evaluate((button) => {
				const b = button.getBoundingClientRect();
				const stage = button.closest(".gg-stage")?.getBoundingClientRect();
				const finder = document.querySelector(".gg-find")?.getBoundingClientRect();
				const target = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
				return { inside: !!stage && b.top >= stage.top && b.bottom <= stage.bottom, clickable: button.contains(target), clearOfFinder: !!finder && b.top >= finder.bottom };
			});
			expect(result).toEqual({ inside: true, clickable: true, clearOfFinder: true });
			await action.click();
		}
	} finally {
		await browser.close();
	}
});
