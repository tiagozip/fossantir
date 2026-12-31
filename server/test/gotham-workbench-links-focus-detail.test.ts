import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = `${import.meta.dir}/../..`;
const css = (await Promise.all([
	Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text(),
	Bun.file(`${root}/web/gotham/gotham.css`).text(),
	Bun.file(`${root}/web/gotham/workbench-reorder.css`).text(),
])).join("\n");

test("Workbench Links row actions keep keyboard focus outlines inside the pane scrollport", async () => {
	const browser = await chromium.launch();
	try {
		for (const forcedColors of ["none", "active"] as const) {
			const page = await browser.newPage({ viewport: { width: 320, height: 240 }, forcedColors });
			await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark"><aside class="gx-wb-panel"><div class="gx-wb-panel-scroll"><div class="gx-wb-links"><div class="gx-wb-link-row"><button class="bp6-button bp6-minimal gx-wb-req">Permit review</button><button class="bp6-button bp6-minimal gx-wb-icon" aria-label="Add as card">+</button></div></div></div></aside></body></html>`);
			for (const name of ["Permit review", "Add as card"]) {
				await page.keyboard.press("Tab");
				const outline = await page.getByRole("button", { name, exact: true }).evaluate((el) => {
					const style = getComputedStyle(el);
					return { visible: el.matches(":focus-visible"), style: style.outlineStyle, edge: Number.parseFloat(style.outlineWidth) + Number.parseFloat(style.outlineOffset) };
				});
				expect(outline.visible).toBe(true);
				expect(outline.style).toBe("solid");
				expect(outline.edge).toBeLessThanOrEqual(0);
			}
			await page.close();
		}
	} finally {
		await browser.close();
	}
});
