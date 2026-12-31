import { expect, test } from "bun:test";
import { FormGroup } from "@blueprintjs/core";
import { chromium } from "playwright";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const root = `${import.meta.dir}/../..`;
const css = (await Promise.all([
	"node_modules/@blueprintjs/core/lib/css/blueprint.css",
	"web/gotham/gotham.css",
	"web/gotham/slides.css",
	"web/gotham/slides-conditional.css",
].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");

test("Slides required label information uses readable ink on the light template form", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const field = renderToStaticMarkup(createElement(FormGroup, { label: "Summary", labelInfo: "(required)", labelFor: "summary" }, createElement("textarea", { id: "summary" })));
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><div class="gx-sl"><div class="gx-sl-form"><div class="gx-sl-conditional-editor">${field}</div></div></div></body></html>`);
		await page.addStyleTag({ content: css });
		const label = page.locator(".gx-sl-conditional-editor .bp6-label .bp6-text-muted");
		expect(await label.innerText()).toBe("(required)");
		expect(await label.evaluate((node) => getComputedStyle(node).color)).toBe("rgb(95, 107, 124)");
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			expect(await label.evaluate((node) => {
				const probe = document.createElement("span");
				probe.style.color = "CanvasText";
				document.body.append(probe);
				const matches = getComputedStyle(node).color === getComputedStyle(probe).color;
				probe.remove();
				return matches;
			})).toBe(true);
		}
	} finally {
		await browser.close();
	}
});
