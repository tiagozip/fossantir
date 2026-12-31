import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("selected Workbench tabs retain the continuous identity canvas without a raised rail", async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-detail-tabs.tsx`], target: "browser" });
	const script = await built.outputs[0].text();
	const css = (await Bun.file(`${root}/web/gotham/gotham.css`).text()) + (await Bun.file(`${root}/web/gotham/workbench-reorder.css`).text());
	const blueprint = await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 466, height: 300 }, deviceScaleFactor: 1.5 });
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${blueprint}${css}</style></head><body class="bp6-dark"><div id="root"></div></body></html>`);
		await page.addScriptTag({ content: script });
		const tabs = page.locator(".gx-wb-tabs");
		await tabs.waitFor();
		expect(await tabs.evaluate((node) => getComputedStyle(node).borderTopWidth)).toBe("0px");
		expect(await page.locator(".gx-wb-tabs-sep").evaluate((node) => getComputedStyle(node).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
		expect(await page.locator(".bp6-tab-indicator").evaluate((node) => getComputedStyle(node).display)).toBe("none");
		const selected = page.getByRole("tab", { name: "Checklist", exact: true });
		expect(await selected.evaluate((node) => getComputedStyle(node).backgroundColor)).toBe("rgb(37, 42, 49)");
		expect(await selected.evaluate((node) => getComputedStyle(node).color)).toBe("rgb(255, 255, 255)");
		expect(await selected.evaluate((node) => getComputedStyle(node).boxShadow)).toContain("rgb(81, 85, 90)");
		const profile = page.getByRole("tab", { name: "Profile", exact: true });
		expect(await profile.evaluate((node) => getComputedStyle(node).color)).toBe("rgb(246, 247, 249)");
		await profile.click();
		expect(await profile.getAttribute("aria-selected")).toBe("true");
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
			const paint = await profile.evaluate((node) => {
				const style = getComputedStyle(node);
				return { outline: style.outlineStyle, edge: style.outlineColor, fill: style.backgroundColor, offset: style.outlineOffset };
			});
			expect(paint.outline).toBe("solid");
			expect(paint.edge).not.toBe(paint.fill);
			expect(paint.offset).toBe("-1px");
			expect(await selected.evaluate((node) => getComputedStyle(node).outlineStyle)).toBe("none");
		}
	} finally {
		await browser.close();
	}
});
