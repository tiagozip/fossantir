import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("keeps the full helper rail targets accessible with classic scrollbars", async () => {
	const styles = await Promise.all([
		"node_modules/@blueprintjs/core/lib/css/blueprint.css",
		"web/gotham/gotham.css",
		"web/gotham/graph.css",
	].map((path) => Bun.file(new URL(path, root)).text()));
	const browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 648 } });
		const buttons = ["Histogram", "Selection", "History", "Layers", "Graphs"].map((name) => `<button class="bp6-button bp6-small bp6-minimal" aria-label="${name}">·</button>`);
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${styles.join("\n")} .gg-graph {height: calc(100vh - 32px)} .gg-strip::-webkit-scrollbar {width: 15px; height: 15px}</style></head><body class="bp6-dark"><div style="height:32px"></div><div class="gg-graph"><div class="gg-stage"></div><nav class="gg-strip" aria-label="Helpers">${buttons.join("")}</nav><aside class="gg-panel"></aside></div></body></html>`);
		const rail = page.getByRole("navigation", { name: "Helpers" });
		expect(await rail.boundingBox()).toEqual({ x: 849, y: 32, width: 30, height: 131 });
		for (const width of [1157, 400]) {
			await page.setViewportSize({ width, height: 180 });
			expect(await rail.evaluate((el) => ({ width: el.clientWidth, scrollWidth: el.scrollWidth }))).toEqual({ width: 30, scrollWidth: 30 });
			const graphs = rail.getByRole("button", { name: "Graphs" });
			await graphs.focus();
			expect(await rail.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
			expect(await graphs.evaluate((button) => {
				const box = button.getBoundingClientRect();
				const y = box.top + box.height / 2;
				return [box.left + 1, box.right - 1].every((x) => button.contains(document.elementFromPoint(x, y)));
			})).toBe(true);
		}
	} finally {
		await browser.close();
	}
});
